import { prisma } from "@/lib/db";
import { money } from "@/lib/money";

export type JournalLineInput = {
  accountId: string;
  partyId?: string | null;
  memo?: string;
  debit: number;
  credit: number;
};

export async function validateJournalLines(
  companyId: string,
  lines: JournalLineInput[],
) {
  if (lines.length < 2) {
    return { error: "El asiento necesita al menos dos líneas" };
  }

  const debit = lines.reduce((s, l) => s + money(l.debit), 0);
  const credit = lines.reduce((s, l) => s + money(l.credit), 0);
  if (Math.abs(debit - credit) > 0.009) {
    return { error: `Asiento descuadrado. Debe ${debit} ≠ Haber ${credit}` };
  }

  for (const line of lines) {
    if ((line.debit > 0 && line.credit > 0) || (line.debit === 0 && line.credit === 0)) {
      return {
        error: "Cada línea debe tener Debe o Haber (no ambos ni ninguno)",
      };
    }
  }

  const accountIds = [...new Set(lines.map((l) => l.accountId))];
  const accounts = await prisma.account.findMany({
    where: {
      companyId,
      id: { in: accountIds },
      type: "IMPUTABLE",
      active: true,
    },
  });
  if (accounts.length !== accountIds.length) {
    return { error: "Hay cuentas no imputables o inválidas" };
  }

  const byId = new Map(accounts.map((a) => [a.id, a]));
  const partyIds = [
    ...new Set(lines.map((l) => l.partyId).filter(Boolean) as string[]),
  ];
  if (partyIds.length) {
    const parties = await prisma.party.findMany({
      where: { companyId, id: { in: partyIds }, active: true },
    });
    if (parties.length !== partyIds.length) {
      return { error: "Hay personas inválidas en el detalle" };
    }
  }

  for (const line of lines) {
    const account = byId.get(line.accountId)!;
    if (account.requiresAuxiliary && !line.partyId) {
      return {
        error: `La cuenta ${account.code} exige Persona (auxiliar) en Debe y Haber`,
      };
    }
  }

  return { ok: true as const, debit, credit, accounts };
}

export async function nextJournalNumber(companyId: string) {
  const last = await prisma.journalEntry.findFirst({
    where: { companyId, number: { not: null } },
    orderBy: { number: "desc" },
  });
  return (last?.number || 0) + 1;
}
