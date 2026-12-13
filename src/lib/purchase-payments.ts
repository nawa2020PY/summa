import { money, roundPyg } from "@/lib/money";
import {
  receiptAppliedTotal,
  receiptDifference,
  type ReceiptJournalLine,
  type SaleReceiptApplicationInput,
  type SaleReceiptInput,
} from "@/lib/sale-receipts";

export const PURCHASE_PAYMENT_KIND = "PURCHASE_PAYMENT";

export const PURCHASE_HAS_PAYMENTS_MSG =
  "No se puede modificar esta compra porque tiene recibos de pago contabilizados. Anulá o descontabilizá esos recibos primero.";

export const PAYMENT_EXCHANGE_MEMO = "DIFERENCIA_CAMBIO";

export type PurchasePaymentInput = SaleReceiptInput;
export type PurchasePaymentApplicationInput = SaleReceiptApplicationInput;

export { receiptAppliedTotal, receiptDifference };

export function validatePurchasePaymentInput(
  data: PurchasePaymentInput,
  opts: { forPost?: boolean } = {},
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date)) return "Indicá la fecha del recibo.";
  if (!data.partyId) return "Seleccioná el proveedor del recibo.";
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
  if (diff < -0.009) {
    return "Los importes aplicados superan el Valor Total del recibo.";
  }
  if (opts.forPost && Math.abs(diff) > 0.009) {
    return "El Valor Total debe coincidir con los importes aplicados (Diferencia = 0) para contabilizar.";
  }
  return null;
}

export type PaymentAmountSource = {
  accountId: string;
  /** Importe en guaraníes. */
  amountGs: number;
  requiresAuxiliary?: boolean;
};

/**
 * Asiento del recibo de pago:
 * Debe  = cuentas de proveedores (a la cotización de cada factura).
 * Haber = cuentas de caja / banco por el importe pagado.
 * En moneda extranjera la diferencia entre lo debitado y lo pagado se lleva a
 * Ganancias (08.05, Haber) si se pagó menos guaraníes que la deuda, o a
 * Pérdidas (13.04, Debe) si se pagó más.
 */
export function buildPurchasePaymentJournalLines(args: {
  partyId: string;
  debits: PaymentAmountSource[];
  credits: PaymentAmountSource[];
  foreign: boolean;
  gainAccountId?: string | null;
  lossAccountId?: string | null;
  gainRequiresAuxiliary?: boolean;
  lossRequiresAuxiliary?: boolean;
}): { lines: ReceiptJournalLine[] } | { error: string } {
  const lines: ReceiptJournalLine[] = [];
  const byAccount = new Map<string, PaymentAmountSource & { amountGs: number }>();
  for (const d of args.debits) {
    const amount = roundPyg(d.amountGs);
    if (amount <= 0) continue;
    const prev = byAccount.get(d.accountId);
    if (prev) prev.amountGs += amount;
    else byAccount.set(d.accountId, { ...d, amountGs: amount });
  }
  for (const d of byAccount.values()) {
    lines.push({
      accountId: d.accountId,
      partyId: args.partyId,
      debit: d.amountGs,
      credit: 0,
      memo: "CONTRAPARTIDA",
    });
  }
  for (const c of args.credits) {
    const amount = roundPyg(c.amountGs);
    if (amount <= 0) continue;
    lines.push({
      accountId: c.accountId,
      partyId: c.requiresAuxiliary ? args.partyId : null,
      debit: 0,
      credit: amount,
      memo: "PAGO",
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
        memo: PAYMENT_EXCHANGE_MEMO,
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
        memo: PAYMENT_EXCHANGE_MEMO,
      });
    }
  }
  return { lines };
}
