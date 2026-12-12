import { money, roundPyg } from "@/lib/money";
import {
  ANNUL_ONLY_APPROVED_MSG,
  FORM_120_OPTIONS,
  FORM_145_OPTIONS,
  PURCHASE_STAMP_TYPES,
  buildPurchaseJournalLines,
  normalizeCdc,
  normalizeInvoiceNumber,
  purchaseTotal,
  splitInclusiveVat,
  requiresCdc,
  validateCdc,
  validateTimbrado,
  type AnnexF120Line,
  type PurchaseAmounts,
  type PurchaseInput,
  type PurchaseJournalLine,
} from "@/lib/purchases";

export { ANNUL_ONLY_APPROVED_MSG };

export const PURCHASE_HAS_CREDIT_NOTES_MSG =
  "No se puede modificar esta compra porque tiene notas de crédito vigentes. Anulá o eliminá esas notas primero.";

export const PURCHASE_CREDIT_NOTE_TYPES = [
  { code: "DEVOLUCION", label: "Devolución" },
  { code: "DESCUENTO", label: "Descuento" },
] as const;

export type PurchaseCreditNoteInput = PurchaseInput & {
  relatedVoucherId: string;
  creditNoteType?: string | null;
};

/** El vencimiento del timbrado aplica a Manual y Virtual. */
export function stampRequiresDueDate(stampType: string | null | undefined) {
  return stampType === "MANUAL" || stampType === "VIRTUAL";
}

/** Diferencia entre valorar el total de la nota a su tasa y a la tasa de la factura. */
export function creditNoteExchangeDifference(args: {
  total: number;
  noteRate: number;
  invoiceRate: number;
  currency: string;
}): number {
  if ((args.currency || "PYG").toUpperCase() === "PYG") return 0;
  return (
    roundPyg(args.total * args.noteRate) - roundPyg(args.total * args.invoiceRate)
  );
}

/**
 * En moneda extranjera la nota valúa gravadas e IVA en guaraníes
 * y recién después desglosa el IVA, como el asiento de la factura.
 */
export function purchaseCreditNoteAmountsInGuaranies(
  amounts: PurchaseAmounts,
  rate: number,
): PurchaseAmounts {
  const factor = money(rate || 0);
  const grav10 = roundPyg((money(amounts.base10) + money(amounts.vat10)) * factor);
  const grav5 = roundPyg((money(amounts.base5) + money(amounts.vat5)) * factor);
  const split10 = splitInclusiveVat(grav10, 10);
  const split5 = splitInclusiveVat(grav5, 5);
  return {
    base10: split10.base,
    vat10: split10.vat,
    base5: split5.base,
    vat5: split5.vat,
    exempt: roundPyg(money(amounts.exempt) * factor),
    rounding: roundPyg(money(amounts.rounding ?? 0) * factor),
  };
}

export function purchaseCreditNoteTotalInGuaranies(
  amounts: PurchaseAmounts,
  rate: number,
): number {
  const foreign =
    money(amounts.base10) +
    money(amounts.vat10) +
    money(amounts.base5) +
    money(amounts.vat5) +
    money(amounts.exempt) +
    money(amounts.rounding ?? 0);
  return roundPyg(foreign * money(rate || 0));
}

/**
 * La contrapartida queda a la tasa de la factura.
 * Si la nota vale más en guaraníes, la diferencia es pérdida al debe.
 * Si vale menos, la diferencia es ganancia al haber.
 */
export function applyCreditNoteExchangeDifference(args: {
  lines: PurchaseJournalLine[];
  invoiceTotalGs: number;
  gainAccountId: string | null;
  lossAccountId: string | null;
  partyId: string;
  gainRequiresAuxiliary?: boolean;
  lossRequiresAuxiliary?: boolean;
}): { lines: PurchaseJournalLine[] } | { error: string } {
  const lines = args.lines.map((line) => ({ ...line }));
  const counter =
    lines.find((line) => line.memo === "CONTRAPARTIDA" && line.debit > 0) ||
    lines.find((line) => line.debit > 0);
  if (!counter) {
    return { error: "No se encontró la contrapartida de la nota de crédito." };
  }
  const difference = money(counter.debit - args.invoiceTotalGs);
  if (Math.abs(difference) < 0.009) return balanced(lines);
  counter.debit = money(args.invoiceTotalGs);
  if (counter.debit < 0) {
    return { error: "La diferencia de cambio deja la contrapartida en negativo." };
  }
  if (difference < 0) {
    if (!args.gainAccountId) {
      return {
        error: "Falta la cuenta 08.05 GANANCIAS POR DIFERENCIA DE CAMBIO.",
      };
    }
    lines.push({
      accountId: args.gainAccountId,
      partyId: args.gainRequiresAuxiliary ? args.partyId : null,
      debit: 0,
      credit: money(-difference),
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
      debit: difference,
      credit: 0,
      memo: "DIFERENCIA_CAMBIO",
    });
  }
  return balanced(lines);
}

export type SourceJournalLine = {
  accountId: string;
  partyId: string | null;
  debit: number;
  credit: number;
  memo: string | null;
  accountName?: string | null;
  requiresAuxiliary?: boolean;
};

const ROLE_MEMOS = new Set([
  "GRAVADAS_10",
  "IVA_10",
  "GRAVADAS_5",
  "IVA_5",
  "EXENTAS",
  "REDONDEO",
  "CONTRAPARTIDA",
]);

function roleAmount(memo: string, amounts: PurchaseAmounts): number {
  if (memo === "GRAVADAS_10") return money(amounts.base10);
  if (memo === "IVA_10") return money(amounts.vat10);
  if (memo === "GRAVADAS_5") return money(amounts.base5);
  if (memo === "IVA_5") return money(amounts.vat5);
  if (memo === "EXENTAS") return money(amounts.exempt);
  if (memo === "REDONDEO") {
    const rounding = money(amounts.rounding ?? 0);
    return rounding > 0 ? rounding : 0;
  }
  if (memo === "CONTRAPARTIDA") return money(purchaseTotal(amounts));
  return 0;
}

function balanced(
  lines: PurchaseJournalLine[],
): { lines: PurchaseJournalLine[] } | { error: string } {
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

/**
 * Devolución: revierte el asiento de la factura por el importe de la nota.
 * Con roles de compra, usa las mismas cuentas y los importes de la N.C.
 * Sin roles, escala cada línea por el total de la nota sobre el debe original.
 */
export function buildReturnCreditNoteJournalLines(args: {
  invoiceLines: SourceJournalLine[];
  amounts: PurchaseAmounts;
  partyId: string;
}): { lines: PurchaseJournalLine[] } | { error: string } {
  if (!args.invoiceLines.length) {
    return { error: "La factura de compra no tiene asiento contabilizado para revertir." };
  }
  const total = money(purchaseTotal(args.amounts));
  if (total <= 0) {
    return { error: "El total de la nota de crédito debe ser mayor a cero." };
  }
  const hasRoles = args.invoiceLines.some((l) => ROLE_MEMOS.has(String(l.memo || "")));
  const lines: PurchaseJournalLine[] = [];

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
    if (rounding < 0) {
      const base =
        args.invoiceLines.find((l) => l.memo === "GRAVADAS_10") ||
        args.invoiceLines.find((l) => l.memo === "EXENTAS") ||
        args.invoiceLines.find((l) => money(l.debit) > 0);
      if (base) {
        lines.push({
          accountId: base.accountId,
          partyId: base.partyId,
          debit: money(-rounding),
          credit: 0,
          memo: "REDONDEO",
        });
      }
    }
    return balanced(lines);
  }

  const debitTotal = args.invoiceLines.reduce((s, l) => s + money(l.debit), 0);
  if (debitTotal <= 0) {
    return { error: "La factura de compra no tiene asiento contabilizado para revertir." };
  }
  const factor = total / debitTotal;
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
  const debit = lines.reduce((s, l) => s + l.debit, 0);
  const gap = money(total - debit);
  const counter = lines.find((l) => l.debit > 0);
  if (counter && Math.abs(gap) > 0.009) counter.debit = money(counter.debit + gap);
  const creditSum = lines.reduce((s, l) => s + l.credit, 0);
  const creditGap = money(total - creditSum);
  const creditLine = lines.find((l) => l.credit > 0);
  if (creditLine && Math.abs(creditGap) > 0.009) {
    creditLine.credit = money(creditLine.credit + creditGap);
  }
  return balanced(lines);
}

/**
 * Descuento: debita la contrapartida de la factura y acredita la cuenta
 * de descuento configurada en Empresa. El IVA de la nota vuelve por las
 * mismas cuentas de IVA de la factura cuando se pueden reconocer.
 */
export function buildDiscountCreditNoteJournalLines(args: {
  invoiceLines: SourceJournalLine[];
  amounts: PurchaseAmounts;
  partyId: string;
  discountAccountId: string | null;
  discountRequiresAuxiliary?: boolean;
}): { lines: PurchaseJournalLine[] } | { error: string } {
  if (!args.discountAccountId) {
    return {
      error:
        "Configurá en Empresa la cuenta de descuento de las notas de crédito de compras.",
    };
  }
  if (!args.invoiceLines.length) {
    return { error: "La factura de compra no tiene asiento contabilizado." };
  }
  const total = money(purchaseTotal(args.amounts));
  if (total <= 0) {
    return { error: "El total de la nota de crédito debe ser mayor a cero." };
  }
  const counter =
    args.invoiceLines.find((l) => l.memo === "CONTRAPARTIDA") ||
    [...args.invoiceLines].sort((a, b) => money(b.credit) - money(a.credit))[0];
  if (!counter?.accountId) {
    return { error: "No se encontró la contrapartida de la factura de compra." };
  }

  const vat10Line =
    args.invoiceLines.find((l) => l.memo === "IVA_10") ||
    args.invoiceLines.find(
      (l) => money(l.debit) > 0 && /IVA/.test(l.accountName || "") && /10/.test(l.accountName || ""),
    );
  const vat5Line =
    args.invoiceLines.find((l) => l.memo === "IVA_5") ||
    args.invoiceLines.find(
      (l) => money(l.debit) > 0 && /IVA/.test(l.accountName || "") && /5/.test(l.accountName || ""),
    );

  const vat10 = vat10Line ? money(args.amounts.vat10) : 0;
  const vat5 = vat5Line ? money(args.amounts.vat5) : 0;
  const discount = money(total - vat10 - vat5);
  if (discount < -0.009) {
    return { error: "El importe de descuento de la nota de crédito no es válido." };
  }

  const lines: PurchaseJournalLine[] = [
    {
      accountId: counter.accountId,
      partyId: counter.partyId || args.partyId,
      debit: total,
      credit: 0,
      memo: "CONTRAPARTIDA",
    },
  ];
  if (discount > 0) {
    lines.push({
      accountId: args.discountAccountId,
      partyId: args.discountRequiresAuxiliary ? args.partyId : null,
      debit: 0,
      credit: discount,
      memo: "DESCUENTO",
    });
  }
  if (vat10 > 0 && vat10Line) {
    lines.push({
      accountId: vat10Line.accountId,
      partyId: vat10Line.partyId,
      debit: 0,
      credit: vat10,
      memo: "IVA_10",
    });
  }
  if (vat5 > 0 && vat5Line) {
    lines.push({
      accountId: vat5Line.accountId,
      partyId: vat5Line.partyId,
      debit: 0,
      credit: vat5,
      memo: "IVA_5",
    });
  }
  return balanced(lines);
}

/** El asiento de la nota de crédito de compra invierte Debe y Haber de la compra. */
export function buildPurchaseCreditNoteJournalLines(args: {
  presets: Array<{
    role: string;
    accountId: string;
    account?: { requiresAuxiliary?: boolean } | null;
    sortOrder?: number;
  }>;
  amounts: PurchaseAmounts;
  partyId: string;
}): { lines: PurchaseJournalLine[] } | { error: string } {
  const built = buildPurchaseJournalLines(args);
  if ("error" in built) {
    if (built.error.includes("total de la compra")) {
      return { error: "El total de la nota de crédito debe ser mayor a cero." };
    }
    if (built.error.includes("asiento de compra")) {
      return { error: "El asiento de la nota de crédito necesita al menos dos líneas." };
    }
    return built;
  }
  return {
    lines: built.lines.map((line) => ({
      ...line,
      debit: line.credit,
      credit: line.debit,
    })),
  };
}

export function validatePurchaseCreditNoteInput(
  data: PurchaseCreditNoteInput,
): string | null {
  if (!data.date || Number.isNaN(Date.parse(data.date))) {
    return "Indicá la fecha de la nota de crédito (AAAA-MM-DD).";
  }
  if (!data.partyId?.trim()) return "Seleccioná el proveedor.";
  if (!data.relatedVoucherId?.trim()) {
    return "Seleccioná la factura de compra que corrige la nota de crédito.";
  }
  const creditNoteType = (data.creditNoteType || "DEVOLUCION").trim();
  if (!PURCHASE_CREDIT_NOTE_TYPES.some((t) => t.code === creditNoteType)) {
    return "Seleccioná la causa de la nota de crédito.";
  }
  if (stampRequiresDueDate(data.stampType)) {
    if (!data.dueDate || Number.isNaN(Date.parse(data.dueDate))) {
      return "Indicá la fecha de vencimiento del timbrado.";
    }
  } else if (data.dueDate && Number.isNaN(Date.parse(data.dueDate))) {
    return "La fecha de vencimiento no es válida.";
  }
  if (!PURCHASE_STAMP_TYPES.some((t) => t.code === data.stampType)) {
    return "Seleccioná el tipo de timbrado.";
  }
  if (!FORM_120_OPTIONS.some((t) => t.code === data.form120)) {
    return "Seleccioná el Formulario 120.";
  }
  if (!FORM_145_OPTIONS.some((t) => t.code === data.form145)) {
    return "Seleccioná el Formulario 145.";
  }
  const timbradoErr = validateTimbrado(data.timbrado);
  if (timbradoErr) return timbradoErr;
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
  if (purchaseTotal(data) <= 0) {
    return "El total de la nota de crédito debe ser mayor a cero.";
  }
  if (data.form120 === "DISCRIMINADO") {
    const annex = data.annexF120 || [];
    if (!annex.length) {
      return "Con Formulario 120 Discriminado completá el Anexo F120.";
    }
    const sum10 = annex.reduce((s, l) => s + money(l.base10), 0);
    const sum5 = annex.reduce((s, l) => s + money(l.base5), 0);
    const sumEx = annex.reduce((s, l) => s + money(l.exempt), 0);
    const grav10Incl = money(data.base10) + money(data.vat10);
    const grav5Incl = money(data.base5) + money(data.vat5);
    if (Math.abs(sum10 - grav10Incl) > 0.009) {
      return "El Anexo F120 (Grav. 10%) no cuadra con el encabezado.";
    }
    if (Math.abs(sum5 - grav5Incl) > 0.009) {
      return "El Anexo F120 (Grav. 5%) no cuadra con el encabezado.";
    }
    if (Math.abs(sumEx - money(data.exempt)) > 0.009) {
      return "El Anexo F120 (Exentas) no cuadra con el encabezado.";
    }
  }
  return null;
}

export type CreditAmountSlice = {
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
  total: number;
};

export function inclusiveBuckets(row: {
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
  total: number;
}) {
  return {
    grav10: money(row.base10) + money(row.vat10),
    grav5: money(row.base5) + money(row.vat5),
    exempt: money(row.exempt),
    total: money(row.total),
  };
}

/**
 * La nota no puede superar el saldo de la factura.
 * Las notas anuladas no consumen saldo; borradores y contabilizadas sí.
 */
export function creditNoteExceedsInvoice(args: {
  invoice: CreditAmountSlice;
  previous: CreditAmountSlice[];
  current: CreditAmountSlice;
}): string | null {
  const invoice = inclusiveBuckets(args.invoice);
  const used = args.previous.reduce(
    (acc, row) => {
      const b = inclusiveBuckets(row);
      return {
        grav10: acc.grav10 + b.grav10,
        grav5: acc.grav5 + b.grav5,
        exempt: acc.exempt + b.exempt,
        total: acc.total + b.total,
      };
    },
    { grav10: 0, grav5: 0, exempt: 0, total: 0 },
  );
  const current = inclusiveBuckets(args.current);
  const tol = 0.02;
  if (invoice.grav10 <= tol && current.grav10 > tol) {
    return "La factura no tiene Grav. 10% para cargar en la nota de crédito.";
  }
  if (invoice.grav5 <= tol && current.grav5 > tol) {
    return "La factura no tiene Grav. 5% para cargar en la nota de crédito.";
  }
  if (invoice.exempt <= tol && current.exempt > tol) {
    return "La factura no tiene Exentas para cargar en la nota de crédito.";
  }
  if (current.grav10 - invoice.grav10 > tol) {
    return "La Grav. 10% de la nota de crédito no puede superar el importe de la factura.";
  }
  if (current.grav5 - invoice.grav5 > tol) {
    return "La Grav. 5% de la nota de crédito no puede superar el importe de la factura.";
  }
  if (current.exempt - invoice.exempt > tol) {
    return "Las Exentas de la nota de crédito no pueden superar el importe de la factura.";
  }
  if (current.grav10 - (invoice.grav10 - used.grav10) > tol) {
    return "La Grav. 10% de la nota de crédito supera el saldo de la factura.";
  }
  if (current.grav5 - (invoice.grav5 - used.grav5) > tol) {
    return "La Grav. 5% de la nota de crédito supera el saldo de la factura.";
  }
  if (current.exempt - (invoice.exempt - used.exempt) > tol) {
    return "Las Exentas de la nota de crédito superan el saldo de la factura.";
  }
  if (current.total - (invoice.total - used.total) > tol) {
    return "El total de la nota de crédito supera el saldo de la factura.";
  }
  return null;
}

export type { AnnexF120Line };
