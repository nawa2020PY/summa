import { money, roundPyg } from "@/lib/money";
import {
  withholdingTotals,
  invoiceWithheldAmount,
  WITHHOLDING_STAMP_TYPES,
  type WithholdingJournalLine,
} from "@/lib/received-withholdings";

export {
  withholdingTotals,
  invoiceWithheldAmount,
  WITHHOLDING_STAMP_TYPES,
};

export const ISSUED_WITHHOLDING_KIND = "ISSUED_WITHHOLDING";

export const PURCHASE_HAS_WITHHOLDING_MSG =
  "No se puede modificar esta compra porque está incluida en una retención emitida. Eliminá o desaprobá esa retención primero.";

/**
 * Asiento siempre en guaraníes, a la tasa del registro.
 * Debe: caja en guaraníes. Haber: retención de IVA débito.
 */
export function buildIssuedWithholdingJournalLines(args: {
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
        memo: "CONTRAPARTIDA",
      },
      {
        accountId: args.creditAccountId,
        partyId: args.creditRequiresAuxiliary ? args.partyId : null,
        debit: 0,
        credit: amountGs,
        memo: "RETENCION",
      },
    ],
  };
}

export function validateIssuedWithholdingInput(data: {
  date: string;
  partyId: string;
  currency: string;
  exchangeRate: number;
  retentionPercent: number;
  number: string;
  timbrado: string;
  invoiceIds: string[];
}): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date)) return "Indicá la fecha de la retención.";
  if (!data.partyId) return "Seleccioná el proveedor de la retención.";
  if ((data.currency || "").trim().length !== 3) return "Indicá la moneda.";
  if (!(data.exchangeRate > 0)) return "Indicá la tasa de cambio.";
  if (!(data.retentionPercent > 0) || data.retentionPercent > 100) {
    return "El porcentaje de retención debe estar entre 0 y 100.";
  }
  if (!data.number.trim()) return "Indicá el número de la retención.";
  if (!data.timbrado.trim()) return "Indicá el timbrado.";
  if (!data.invoiceIds.length) return "Seleccioná al menos un comprobante.";
  if (new Set(data.invoiceIds).size !== data.invoiceIds.length) {
    return "Un mismo comprobante no puede repetirse en la retención.";
  }
  return null;
}
