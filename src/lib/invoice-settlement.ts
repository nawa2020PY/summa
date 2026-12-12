import { money } from "@/lib/money";

export function invoiceSettlement(args: {
  total: number;
  cash: boolean;
  settledAmount?: number;
  creditTotal?: number;
}) {
  const open = Math.max(
    0,
    money(money(args.total) - money(args.creditTotal ?? 0)),
  );
  const settled = Math.min(open, Math.max(0, money(args.settledAmount ?? 0)));
  return {
    settledAmount: settled,
    balance: Math.max(0, money(open - settled)),
    creditTotal: money(args.creditTotal ?? 0),
  };
}

export function postedCreditTotal(
  notes:
    | Array<{
        total: { toString(): string } | number;
        journals: Array<{ status: string }>;
      }>
    | undefined,
) {
  return (notes || []).reduce((sum, note) => {
    const posted = note.journals.some((j) => j.status === "POSTED");
    if (!posted) return sum;
    return money(sum + money(note.total));
  }, 0);
}

export function settlementOf(row: {
  total: { toString(): string } | number;
  cash: boolean;
  settledAmount?: { toString(): string } | number | null;
  creditNotes?: Array<{
    total: { toString(): string } | number;
    journals: Array<{ status: string }>;
  }>;
}) {
  return invoiceSettlement({
    total: money(row.total),
    cash: row.cash,
    settledAmount: money(row.settledAmount ?? 0),
    creditTotal: postedCreditTotal(row.creditNotes),
  });
}
