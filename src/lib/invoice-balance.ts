import type { Prisma, PrismaClient } from "@prisma/client";
import { money } from "@/lib/money";
import { settlementOf } from "@/lib/invoice-settlement";

export {
  invoiceSettlement,
  postedCreditTotal,
  settlementOf,
} from "@/lib/invoice-settlement";

export const invoiceCreditNotesInclude = {
  creditNotes: {
    select: {
      total: true,
      journals: { select: { status: true } },
    },
  },
} as const;

/** Carga el total como saldo de facturas que todavía no tienen saldo ni cobro/pago. */
export async function backfillInvoiceBalances(
  db: PrismaClient | Prisma.TransactionClient,
  companyId?: string,
) {
  const rows = await db.fiscalVoucher.findMany({
    where: {
      ...(companyId ? { companyId } : {}),
      kind: { in: ["PURCHASE", "SALE"] },
      settledAmount: 0,
      balanceAmount: 0,
      total: { not: 0 },
    },
    select: { id: true },
  });
  for (const row of rows) {
    await refreshInvoiceBalance(db, row.id);
  }
  return rows.length;
}

export async function refreshInvoiceBalance(
  db: PrismaClient | Prisma.TransactionClient,
  voucherId: string,
) {
  const row = await db.fiscalVoucher.findUnique({
    where: { id: voucherId },
    include: {
      creditNotes: {
        select: {
          total: true,
          journals: { select: { status: true } },
        },
      },
    },
  });
  if (!row) return;
  const settlement = settlementOf(row);
  await db.fiscalVoucher.update({
    where: { id: voucherId },
    data: {
      settledAmount: money(row.settledAmount),
      balanceAmount: settlement.balance,
    },
  });
}
