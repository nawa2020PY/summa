import { money } from "@/lib/money";
import {
  PURCHASE_CREDIT_NOTE_TYPES,
  creditNoteExceedsInvoice,
  creditNoteExchangeDifference,
  type SourceJournalLine,
} from "@/lib/purchase-credit-notes";
import {
  ANNUL_ONLY_APPROVED_MSG,
  FORM_145_OPTIONS,
  SALE_STAMP_TYPES,
  normalizeCdc,
  normalizeInvoiceNumber,
  requiresCdc,
  saleTotal,
  validateCdc,
  type SaleAmounts,
} from "@/lib/sales";
import type { PurchaseJournalLine } from "@/lib/purchases";

export {
  ANNUL_ONLY_APPROVED_MSG,
  creditNoteExceedsInvoice,
  creditNoteExchangeDifference,
};

export type SaleCreditNoteJournalLine = PurchaseJournalLine;

export const SALE_HAS_CREDIT_NOTES_MSG =
  "No se puede modificar esta venta porque tiene notas de crédito vigentes. Anulá o eliminá esas notas primero.";

export const SALE_CREDIT_NOTE_TYPES = PURCHASE_CREDIT_NOTE_TYPES;

/** La nota de crédito de venta se emite con timbrado propio: manual o electrónico. */
export const SALE_CREDIT_NOTE_STAMP_TYPES = SALE_STAMP_TYPES.filter(
  (t) => t.code === "ELECTRONICO" || t.code === "MANUAL",
);

export type SaleCreditNoteInput = {
  date: string;
  partyId: string;
  relatedVoucherId: string;
  creditNoteType?: string | null;
  stampType: string;
  timbrado: string;
  number: string;
  series?: string | null;
  cdc?: string | null;
  currency: string;
  exchangeRate: number;
  form145: string;
  observation?: string | null;
} & SaleAmounts;

const ROLE_MEMOS = new Set([
  "GRAVADAS_10",
  "IVA_10",
  "GRAVADAS_5",
  "IVA_5",
  "EXENTAS",
  "REDONDEO",
  "CONTRAPARTIDA",
]);

function roleAmount(memo: string, amounts: SaleAmounts): number {
  if (memo === "GRAVADAS_10") return money(amounts.base10);
  if (memo === "IVA_10") return money(amounts.vat10);
  if (memo === "GRAVADAS_5") return money(amounts.base5);
  if (memo === "IVA_5") return money(amounts.vat5);
  if (memo === "EXENTAS") return money(amounts.exempt);
  if (memo === "REDONDEO") {
    const rounding = money(amounts.rounding ?? 0);
    return rounding > 0 ? rounding : 0;
  }
  if (memo === "CONTRAPARTIDA") return money(saleTotal(amounts));
  return 0;
}

function balanced(
  lines: SaleCreditNoteJournalLine[],
): { lines: SaleCreditNoteJournalLine[] } | { error: string } {
  const debit = lines.reduce((s, l) => s + l.debit, 0);
  const credit = lines.reduce((s, l) => s + l.credit, 0);
  if (lines.length < 2) {
    return { error: "El asiento de la nota de crédito necesita al menos dos líneas." };
  }
  if (Math.abs(debit - credit) > 0.02) {
    return { error: `Asiento descuadrado. Debe ${debit} ≠ Haber ${credit}` };
  }
  return { lines };
}

function incomeBaseLine(invoiceLines: SourceJournalLine[]) {
  return (
    invoiceLines.find((l) => l.memo === "GRAVADAS_10") ||
    invoiceLines.find((l) => l.memo === "GRAVADAS_5") ||
    invoiceLines.find((l) => l.memo === "EXENTAS") ||
    invoiceLines.find((l) => money(l.credit) > 0)
  );
}

/**
 * Devolución: revierte el asiento de la factura de venta por el importe de la nota.
 * Con roles de venta usa las mismas cuentas con los importes de la N.C.;
 * sin roles, escala cada línea por el total de la nota sobre el haber original.
 */
export function buildSaleReturnCreditNoteJournalLines(args: {
  invoiceLines: SourceJournalLine[];
  amounts: SaleAmounts;
  partyId: string;
}): { lines: SaleCreditNoteJournalLine[] } | { error: string } {
  if (!args.invoiceLines.length) {
    return { error: "La factura de venta no tiene asiento contabilizado para revertir." };
  }
  const total = money(saleTotal(args.amounts));
  if (total <= 0) {
    return { error: "El total de la nota de crédito debe ser mayor a cero." };
  }
  const hasRoles = args.invoiceLines.some((l) => ROLE_MEMOS.has(String(l.memo || "")));
  const lines: SaleCreditNoteJournalLine[] = [];

  if (hasRoles) {
    for (const src of args.invoiceLines) {
      const memo = String(src.memo || "");
      if (!ROLE_MEMOS.has(memo)) continue;
      const amount = roleAmount(memo, args.amounts);
      if (amount <= 0) continue;
      const wasDebit = money(src.debit) > 0;
      lines.push({
        accountId: src.accountId,
        partyId: src.partyId || (src.requiresAuxiliary ? args.partyId : src.partyId),
        debit: wasDebit ? 0 : amount,
        credit: wasDebit ? amount : 0,
        memo,
      });
    }
    const rounding = money(args.amounts.rounding ?? 0);
    const base = incomeBaseLine(args.invoiceLines);
    if (rounding > 0 && !lines.some((l) => l.memo === "REDONDEO") && base) {
      lines.push({
        accountId: base.accountId,
        partyId: base.partyId || (base.requiresAuxiliary ? args.partyId : base.partyId),
        debit: rounding,
        credit: 0,
        memo: "REDONDEO",
      });
    }
    if (rounding < 0 && base) {
      lines.push({
        accountId: base.accountId,
        partyId: base.partyId || (base.requiresAuxiliary ? args.partyId : base.partyId),
        debit: 0,
        credit: money(-rounding),
        memo: "REDONDEO",
      });
    }
    return balanced(lines);
  }

  const creditTotal = args.invoiceLines.reduce((s, l) => s + money(l.credit), 0);
  if (creditTotal <= 0) {
    return { error: "La factura de venta no tiene asiento contabilizado para revertir." };
  }
  const factor = total / creditTotal;
  for (const src of args.invoiceLines) {
    const debit = money(money(src.credit) * factor);
    const credit = money(money(src.debit) * factor);
    if (debit <= 0 && credit <= 0) continue;
    lines.push({
      accountId: src.accountId,
      partyId: src.partyId,
      debit,
      credit,
      memo: src.memo || "",
    });
  }
  const debitSum = lines.reduce((s, l) => s + l.debit, 0);
  const debitGap = money(total - debitSum);
  const debitLine = lines.find((l) => l.debit > 0);
  if (debitLine && Math.abs(debitGap) > 0.009) {
    debitLine.debit = money(debitLine.debit + debitGap);
  }
  const creditSum = lines.reduce((s, l) => s + l.credit, 0);
  const creditGap = money(total - creditSum);
  const creditLine = lines.find((l) => l.credit > 0);
  if (creditLine && Math.abs(creditGap) > 0.009) {
    creditLine.credit = money(creditLine.credit + creditGap);
  }
  return balanced(lines);
}

/**
 * Descuento: acredita la contrapartida de la factura (deudores/caja) y debita
 * la cuenta de descuento configurada en Empresa. El IVA de la nota vuelve por
 * las mismas cuentas de IVA de la factura cuando se pueden reconocer.
 */
export function buildSaleDiscountCreditNoteJournalLines(args: {
  invoiceLines: SourceJournalLine[];
  amounts: SaleAmounts;
  partyId: string;
  discountAccountId: string | null;
  discountRequiresAuxiliary?: boolean;
}): { lines: SaleCreditNoteJournalLine[] } | { error: string } {
  if (!args.discountAccountId) {
    return {
      error:
        "Configurá en Empresa la cuenta de descuento de las notas de crédito de ventas.",
    };
  }
  if (!args.invoiceLines.length) {
    return { error: "La factura de venta no tiene asiento contabilizado." };
  }
  const total = money(saleTotal(args.amounts));
  if (total <= 0) {
    return { error: "El total de la nota de crédito debe ser mayor a cero." };
  }
  const counter =
    args.invoiceLines.find((l) => l.memo === "CONTRAPARTIDA") ||
    [...args.invoiceLines].sort((a, b) => money(b.debit) - money(a.debit))[0];
  if (!counter?.accountId) {
    return { error: "No se encontró la contrapartida de la factura de venta." };
  }

  const vat10Line =
    args.invoiceLines.find((l) => l.memo === "IVA_10") ||
    args.invoiceLines.find(
      (l) =>
        money(l.credit) > 0 &&
        /IVA/.test(l.accountName || "") &&
        /10/.test(l.accountName || ""),
    );
  const vat5Line =
    args.invoiceLines.find((l) => l.memo === "IVA_5") ||
    args.invoiceLines.find(
      (l) =>
        money(l.credit) > 0 &&
        /IVA/.test(l.accountName || "") &&
        /5/.test(l.accountName || ""),
    );

  const vat10 = vat10Line ? money(args.amounts.vat10) : 0;
  const vat5 = vat5Line ? money(args.amounts.vat5) : 0;
  const discount = money(total - vat10 - vat5);
  if (discount < -0.009) {
    return { error: "El importe de descuento de la nota de crédito no es válido." };
  }

  const lines: SaleCreditNoteJournalLine[] = [
    {
      accountId: counter.accountId,
      partyId: counter.partyId || args.partyId,
      debit: 0,
      credit: total,
      memo: "CONTRAPARTIDA",
    },
  ];
  if (discount > 0) {
    lines.push({
      accountId: args.discountAccountId,
      partyId: args.discountRequiresAuxiliary ? args.partyId : null,
      debit: discount,
      credit: 0,
      memo: "DESCUENTO",
    });
  }
  if (vat10 > 0 && vat10Line) {
    lines.push({
      accountId: vat10Line.accountId,
      partyId: vat10Line.partyId,
      debit: vat10,
      credit: 0,
      memo: "IVA_10",
    });
  }
  if (vat5 > 0 && vat5Line) {
    lines.push({
      accountId: vat5Line.accountId,
      partyId: vat5Line.partyId,
      debit: vat5,
      credit: 0,
      memo: "IVA_5",
    });
  }
  return balanced(lines);
}

/**
 * La contrapartida (deudores) queda a la tasa de la factura para cancelar
 * exactamente lo facturado. Si la nota vale más en guaraníes, la diferencia
 * se acredita como ganancia; si vale menos, se debita como pérdida.
 */
export function applySaleCreditNoteExchangeDifference(args: {
  lines: SaleCreditNoteJournalLine[];
  invoiceTotalGs: number;
  gainAccountId: string | null;
  lossAccountId: string | null;
  partyId: string;
  gainRequiresAuxiliary?: boolean;
  lossRequiresAuxiliary?: boolean;
}): { lines: SaleCreditNoteJournalLine[] } | { error: string } {
  const lines = args.lines.map((line) => ({ ...line }));
  const counter =
    lines.find((line) => line.memo === "CONTRAPARTIDA" && line.credit > 0) ||
    lines.find((line) => line.credit > 0);
  if (!counter) {
    return { error: "No se encontró la contrapartida de la nota de crédito." };
  }
  const difference = money(counter.credit - args.invoiceTotalGs);
  if (Math.abs(difference) < 0.009) return balanced(lines);
  counter.credit = money(args.invoiceTotalGs);
  if (counter.credit < 0) {
    return { error: "La diferencia de cambio deja la contrapartida en negativo." };
  }
  if (difference > 0) {
    if (!args.gainAccountId) {
      return {
        error: "Falta la cuenta 08.05 GANANCIAS POR DIFERENCIA DE CAMBIO.",
      };
    }
    lines.push({
      accountId: args.gainAccountId,
      partyId: args.gainRequiresAuxiliary ? args.partyId : null,
      debit: 0,
      credit: difference,
      memo: "DIFERENCIA_CAMBIO",
    });
  } else {
    if (!args.lossAccountId) {
      return {
        error: "Falta la cuenta 13.04 PÉRDIDAS POR DIFERENCIA DE CAMBIO.",
      };
    }
    lines.push({
      accountId: args.lossAccountId,
      partyId: args.lossRequiresAuxiliary ? args.partyId : null,
      debit: money(-difference),
      credit: 0,
      memo: "DIFERENCIA_CAMBIO",
    });
  }
  return balanced(lines);
}

export function validateSaleCreditNoteInput(
  data: SaleCreditNoteInput,
): string | null {
  if (!data.date || Number.isNaN(Date.parse(data.date))) {
    return "Indicá la fecha de la nota de crédito (AAAA-MM-DD).";
  }
  if (!data.partyId?.trim()) return "Seleccioná el cliente.";
  if (!data.relatedVoucherId?.trim()) {
    return "Seleccioná la factura de venta que corrige la nota de crédito.";
  }
  const creditNoteType = (data.creditNoteType || "DEVOLUCION").trim();
  if (!SALE_CREDIT_NOTE_TYPES.some((t) => t.code === creditNoteType)) {
    return "Seleccioná la causa de la nota de crédito.";
  }
  if (!SALE_CREDIT_NOTE_STAMP_TYPES.some((t) => t.code === data.stampType)) {
    return "Seleccioná el tipo de timbrado.";
  }
  if (!FORM_145_OPTIONS.some((t) => t.code === data.form145)) {
    return "Seleccioná el Formulario 145.";
  }
  const timbrado = data.timbrado?.trim() || "";
  if (!timbrado) return "Seleccioná el timbrado de la nota de crédito.";
  if (!/^\d{8}$/.test(timbrado)) return "El timbrado debe tener 8 dígitos.";
  if (!normalizeInvoiceNumber(data.number)) {
    return "El número de la nota de crédito debe ser EEE-PPP-NNNNNNN (ej. 001-001-0000123).";
  }
  if (requiresCdc(data.stampType)) {
    const cdcErr = validateCdc(data.cdc || "");
    if (cdcErr) return cdcErr;
  } else if (data.cdc && normalizeCdc(data.cdc)) {
    const cdcErr = validateCdc(data.cdc);
    if (cdcErr) return cdcErr;
  }
  if (!data.currency?.trim()) return "Indicá la moneda.";
  if (!(data.exchangeRate > 0)) return "El tipo de cambio debe ser mayor a cero.";
  for (const key of ["base10", "vat10", "base5", "vat5", "exempt"] as const) {
    if (data[key] < 0 || Number.isNaN(data[key])) {
      return "Los importes no pueden ser negativos.";
    }
  }
  if (Number.isNaN(data.rounding ?? 0)) {
    return "El redondeo no es válido.";
  }
  if (saleTotal(data) <= 0) {
    return "El total de la nota de crédito debe ser mayor a cero.";
  }
  return null;
}
