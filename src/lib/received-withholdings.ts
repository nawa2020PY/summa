import { money, roundPyg } from "@/lib/money";

export const RECEIVED_WITHHOLDING_KIND = "RECEIVED_WITHHOLDING";

export const SALE_HAS_WITHHOLDING_MSG =
  "No se puede modificar esta venta porque está incluida en una retención recibida. Eliminá o desaprobá esa retención primero.";

export const WITHHOLDING_STAMP_TYPES = [
  { code: "AUTOIMPRESO", label: "Autoimpreso" },
  { code: "PREIMPRESO", label: "Preimpreso" },
  { code: "VIRTUAL", label: "Virtual" },
  { code: "ELECTRONICO", label: "Electrónico" },
] as const;

export type WithholdingStampType = (typeof WITHHOLDING_STAMP_TYPES)[number]["code"];

export type WithholdingInvoiceAmounts = {
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
  total: number;
};

export type WithholdingTotals = {
  grav10: number;
  vat10: number;
  ret10: number;
  grav5: number;
  vat5: number;
  ret5: number;
  exempt: number;
  total: number;
  vatTotal: number;
  withheld: number;
};

function roundAmount(n: number, currency: string) {
  const code = (currency || "PYG").toUpperCase();
  if (code === "PYG") return Math.round(n);
  return Math.round(n * 10000) / 10000;
}

/** Gravados del comprobante se muestran con IVA incluido, como en la captura. */
export function withholdingTotals(
  invoices: WithholdingInvoiceAmounts[],
  percent: number,
  currency: string,
): WithholdingTotals {
  const vat10 = invoices.reduce((s, i) => s + money(i.vat10), 0);
  const vat5 = invoices.reduce((s, i) => s + money(i.vat5), 0);
  const grav10 = invoices.reduce((s, i) => s + money(i.base10) + money(i.vat10), 0);
  const grav5 = invoices.reduce((s, i) => s + money(i.base5) + money(i.vat5), 0);
  const exempt = invoices.reduce((s, i) => s + money(i.exempt), 0);
  const total = invoices.reduce((s, i) => s + money(i.total), 0);
  const rate = money(percent) / 100;
  const ret10 = roundAmount(vat10 * rate, currency);
  const ret5 = roundAmount(vat5 * rate, currency);
  return {
    grav10: roundAmount(grav10, currency),
    vat10: roundAmount(vat10, currency),
    ret10,
    grav5: roundAmount(grav5, currency),
    vat5: roundAmount(vat5, currency),
    ret5,
    exempt: roundAmount(exempt, currency),
    total: roundAmount(total, currency),
    vatTotal: roundAmount(vat10 + vat5, currency),
    withheld: roundAmount(ret10 + ret5, currency),
  };
}

/** Importe retenido de una factura, en su moneda. */
export function invoiceWithheldAmount(
  invoice: WithholdingInvoiceAmounts,
  percent: number,
  currency: string,
) {
  return withholdingTotals([invoice], percent, currency).withheld;
}

export function withholdingPercentFromAmount(invoice: WithholdingInvoiceAmounts, withheld: number) {
  const vat = invoice.vat10 + invoice.vat5;
  if (!Number.isFinite(vat) || vat <= 0 || withheld <= 0 || withheld > Math.round(vat)) return null;
  const implied = Math.min(100, Math.round(withheld / vat * 1_000_000) / 10_000);
  // Prefer a nearby whole percentage when the source's PYG rounding makes it equivalent.
  const whole = Math.round(implied);
  return [whole, implied].find((rate) =>
    rate > 0 && rate <= 100 && invoiceWithheldAmount(invoice, rate, "PYG") === withheld,
  ) ?? null;
}

export type WithholdingJournalLine = {
  accountId: string;
  partyId: string | null;
  debit: number;
  credit: number;
  memo: string;
};

/**
 * Asiento siempre en guaraníes, a la tasa del registro.
 * Debe: retención de IVA crédito. Haber: caja en guaraníes.
 */
export function buildReceivedWithholdingJournalLines(args: {
  partyId: string;
  withheld: number;
  currency: string;
  exchangeRate: number;
  debitAccountId: string;
  creditAccountId: string;
  debitRequiresAuxiliary?: boolean;
  creditRequiresAuxiliary?: boolean;
}): { lines: WithholdingJournalLine[]; amountGs: number } | { error: string } {
  const currency = (args.currency || "PYG").toUpperCase();
  const rate = currency === "PYG" ? 1 : money(args.exchangeRate);
  if (!(rate > 0)) return { error: "Indicá la tasa de cambio." };
  const amountGs = roundPyg(money(args.withheld) * rate);
  if (!(amountGs > 0)) {
    return { error: "El importe retenido debe ser mayor a cero." };
  }
  return {
    amountGs,
    lines: [
      {
        accountId: args.debitAccountId,
        partyId: args.debitRequiresAuxiliary ? args.partyId : null,
        debit: amountGs,
        credit: 0,
        memo: "RETENCION",
      },
      {
        accountId: args.creditAccountId,
        partyId: args.creditRequiresAuxiliary ? args.partyId : null,
        debit: 0,
        credit: amountGs,
        memo: "CONTRAPARTIDA",
      },
    ],
  };
}

export function validateReceivedWithholdingInput(data: {
  date: string;
  partyId: string;
  currency: string;
  exchangeRate: number;
  retentionPercent: number;
  number: string;
  timbrado: string;
  stampType: string;
  invoiceIds: string[];
}): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date)) return "Indicá la fecha de la retención.";
  if (!data.partyId) return "Seleccioná el cliente de la retención.";
  if ((data.currency || "").trim().length !== 3) return "Indicá la moneda.";
  if (!(data.exchangeRate > 0)) return "Indicá la tasa de cambio.";
  if (!(data.retentionPercent > 0) || data.retentionPercent > 100) {
    return "El porcentaje de retención debe estar entre 0 y 100.";
  }
  if (!data.number.trim()) return "Indicá el número de la retención.";
  if (!data.timbrado.trim()) return "Indicá el timbrado.";
  if (!WITHHOLDING_STAMP_TYPES.some((t) => t.code === data.stampType)) {
    return "Seleccioná el tipo de timbrado.";
  }
  if (!data.invoiceIds.length) return "Seleccioná al menos un comprobante.";
  if (new Set(data.invoiceIds).size !== data.invoiceIds.length) {
    return "Un mismo comprobante no puede repetirse en la retención.";
  }
  return null;
}
