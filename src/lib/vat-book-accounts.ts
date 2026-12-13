import { prisma } from "@/lib/db";

export async function postedVoucherAccounts(companyId: string, voucherIds: string[]) {
  const accountsByVoucher = new Map<string, Set<string>>();
  if (voucherIds.length) {
    const lines = await prisma.journalLine.findMany({
      where: {
        journal: {
          companyId,
          status: "POSTED",
          voucherId: { in: voucherIds },
        },
      },
      select: { journal: { select: { voucherId: true } }, account: { select: { code: true } } },
    });
    for (const line of lines) {
      const id = line.journal.voucherId;
      if (!id) continue;
      const codes = accountsByVoucher.get(id) ?? new Set<string>();
      codes.add(line.account.code);
      accountsByVoucher.set(id, codes);
    }
  }
  return accountsByVoucher;
}
