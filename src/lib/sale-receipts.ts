import { money, roundPyg } from "@/lib/money";

export const SALE_RECEIPT_KIND = "SALE_RECEIPT";

export const SALE_HAS_RECEIPTS_MSG =
  "No se puede modificar esta venta porque tiene recibos de cobro contabilizados. Anulá o descontabilizá esos recibos primero.";

export const RECEIPT_EXCHANGE_MEMO = "DIFERENCIA_CAMBIO";

export type SaleReceiptApplicationInput = {
  invoiceId: string;
  amount: number;
};

export type SaleReceiptInput = {
  date: string;
  partyId: string;
  currency: string;
  exchangeRate: number;
  total: number;
  otherInvoicesAmount: number;
  applications: SaleReceiptApplicationInput[];
  number?: string | null;
  observation?: string | null;
};

export type ReceiptJournalLine = {
  accountId: string;
  partyId: string | null;
  debit: number;
  credit: number;
  memo: string;
};

const EPS = 0.009;

export function receiptAppliedTotal(input: {
  applications: SaleReceiptApplicationInput[];
  otherInvoicesAmount?: number;
}): number {
  return money(
    input.applications.reduce((sum, a) => sum + money(a.amount), 0) +
      money(input.otherInvoicesAmount ?? 0),
  );
}

/** Diferencia = Valor Total − (facturas aplicadas + otras facturas). */
export function receiptDifference(input: {
  total: number;
  applications: SaleReceiptApplicationInput[];
  otherInvoicesAmount?: number;
}): number {
  return money(money(input.total) - receiptAppliedTotal(input));
}

export function validateSaleReceiptInput(
  data: SaleReceiptInput,
  opts: { forPost?: boolean } = {},
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date)) return "Indicá la fecha del recibo.";
  if (!data.partyId) return "Seleccioná el cliente del recibo.";
  const currency = (data.currency || "").trim();
  if (currency.length !== 3) return "Indicá la moneda del recibo.";
  if (!(data.exchangeRate > 0)) return "Indicá la tasa de cambio.";
  if (!(data.total > 0)) return "El Valor Total del recibo debe ser mayor a cero.";
  if (data.otherInvoicesAmount < 0) {
    return "El valor de otras facturas no puede ser negativo.";
  }
  const seen = new Set<string>();
  for (const a of data.applications) {
    if (!a.invoiceId) return "Hay una factura sin identificar en el recibo.";
    if (seen.has(a.invoiceId)) {
      return "Una misma factura no puede repetirse en el recibo.";
    }
    seen.add(a.invoiceId);
    if (!(money(a.amount) > 0)) {
      return "El importe aplicado a cada factura debe ser mayor a cero.";
    }
  }
  if (!data.applications.length && !(data.otherInvoicesAmount > 0)) {
    return "Agregá al menos una factura al recibo.";
  }
  const diff = receiptDifference(data);
  if (diff < -EPS) {
    return "Los importes aplicados superan el Valor Total del recibo.";
  }
  if (opts.forPost && Math.abs(diff) > EPS) {
    return "El Valor Total debe coincidir con los importes aplicados (Diferencia = 0) para contabilizar.";
  }
  return null;
}

export type ReceiptCreditSource = {
  accountId: string;
  /** Importe en guaraníes al tipo de cambio de la factura. */
  amountGs: number;
  requiresAuxiliary?: boolean;
};

export type ReceiptDebitSource = {
  accountId: string;
  amountGs: number;
  requiresAuxiliary?: boolean;
};

/**
 * Asiento del recibo de cobro:
 * Debe  = cuentas de caja / banco por el importe cobrado.
 * Haber = cuentas de clientes (a la cotización de cada factura).
 * En moneda extranjera la diferencia entre lo cobrado y lo acreditado se lleva
 * a Ganancias (08.05, Haber) o Pérdidas (13.04, Debe) por diferencia de cambio.
 */
export function buildSaleReceiptJournalLines(args: {
  partyId: string;
  debits: ReceiptDebitSource[];
  credits: ReceiptCreditSource[];
  foreign: boolean;
  gainAccountId?: string | null;
  lossAccountId?: string | null;
  gainRequiresAuxiliary?: boolean;
  lossRequiresAuxiliary?: boolean;
}): { lines: ReceiptJournalLine[] } | { error: string } {
  const lines: ReceiptJournalLine[] = [];
  for (const d of args.debits) {
    const amount = roundPyg(d.amountGs);
    if (amount <= 0) continue;
    lines.push({
      accountId: d.accountId,
      partyId: d.requiresAuxiliary ? args.partyId : null,
      debit: amount,
      credit: 0,
      memo: "COBRO",
    });
  }
  const byAccount = new Map<string, ReceiptCreditSource & { amountGs: number }>();
  for (const c of args.credits) {
    const amount = roundPyg(c.amountGs);
    if (amount <= 0) continue;
    const prev = byAccount.get(c.accountId);
    if (prev) prev.amountGs += amount;
    else byAccount.set(c.accountId, { ...c, amountGs: amount });
  }
  for (const c of byAccount.values()) {
    lines.push({
      accountId: c.accountId,
      partyId: args.partyId,
      debit: 0,
      credit: c.amountGs,
      memo: "CONTRAPARTIDA",
    });
  }
  if (args.foreign) {
    const debit = lines.reduce((s, l) => s + l.debit, 0);
    const credit = lines.reduce((s, l) => s + l.credit, 0);
    const diff = roundPyg(debit - credit);
    if (diff > 0) {
      if (!args.gainAccountId) {
        return { error: "Falta la cuenta 08.05 GANANCIAS POR DIFERENCIA DE CAMBIO." };
      }
      lines.push({
        accountId: args.gainAccountId,
        partyId: args.gainRequiresAuxiliary ? args.partyId : null,
        debit: 0,
        credit: diff,
        memo: RECEIPT_EXCHANGE_MEMO,
      });
    } else if (diff < 0) {
      if (!args.lossAccountId) {
        return { error: "Falta la cuenta 13.04 PÉRDIDAS POR DIFERENCIA DE CAMBIO." };
      }
      lines.push({
        accountId: args.lossAccountId,
        partyId: args.lossRequiresAuxiliary ? args.partyId : null,
        debit: -diff,
        credit: 0,
        memo: RECEIPT_EXCHANGE_MEMO,
      });
    }
  }
  return { lines };
}
