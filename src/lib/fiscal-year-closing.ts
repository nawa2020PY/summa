import { Prisma } from "@prisma/client";

type Tx = Prisma.TransactionClient;

export class FiscalYearClosingError extends Error {}

export const fiscalClosingView = {
  resultAccount: { select: { code: true, name: true } },
  journals: {
    orderBy: { number: "asc" },
    select: { id: true, date: true, kind: true, number: true, memo: true },
  },
} satisfies Prisma.FiscalYearClosingInclude;

type Balance = {
  accountId: string;
  partyId: string | null;
  code: string;
  balance: Prisma.Decimal;
  priorBalance: Prisma.Decimal;
};

const isBalanceSheet = (code: string) => /^0[1-3](\.|$)/.test(code);
const isIncomeStatement = (code: string) => /^(0[4-9]|1\d|20)(\.|$)/.test(code);

function journalLine(accountId: string, partyId: string | null, balance: Prisma.Decimal) {
  return {
    accountId, partyId,
    debit: balance.isPositive() ? balance : new Prisma.Decimal(0),
    credit: balance.isNegative() ? balance.negated() : new Prisma.Decimal(0),
  };
}

export async function writeFiscalYearClosing(
  tx: Tx,
  input: { companyId: string; year: number; resultAccountId: string; post: boolean },
  user: { id: string; email: string },
) {
  const { companyId, year, resultAccountId, post } = input;
  // Serialize draft saves and posting attempts for the same company.
  await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR NO KEY UPDATE`;
  const key = { companyId_year: { companyId, year } };
  const existing = await tx.fiscalYearClosing.findUnique({ where: key, include: fiscalClosingView });
  if (existing?.postedAt) {
    throw new FiscalYearClosingError("El ejercicio fiscal ya está contabilizado.");
  }

  const result = await tx.account.findFirst({
    where: { id: resultAccountId, companyId, active: true, type: "IMPUTABLE", requiresAuxiliary: false },
    select: { code: true },
  });
  if (!result || !/^03(\.|$)/.test(result.code)) {
    throw new FiscalYearClosingError("Elegí una cuenta imputable y activa de Patrimonio Neto sin auxiliar obligatorio.");
  }

  const closing = await tx.fiscalYearClosing.upsert({
    where: key,
    create: { companyId, year, resultAccountId },
    update: { resultAccountId },
    include: fiscalClosingView,
  });
  if (!post) return closing;

  const periods = await tx.$queryRaw<{ month: number; closed: boolean }[]>`
    SELECT month, closed FROM "AccountingPeriod"
    WHERE "companyId" = ${companyId} AND year = ${year}
    ORDER BY month FOR UPDATE
  `;
  const pending = Array.from({ length: 12 }, (_, index) => index + 1)
    .filter((month) => !periods.some((period) => period.month === month && period.closed));
  if (pending.length) {
    throw new FiscalYearClosingError(`Cerrá los períodos pendientes antes de contabilizar: ${pending.map((month) => String(month).padStart(2, "0")).join(", ")}.`);
  }

  const start = `${year}-01-01`;
  const end = `${year}-12-31`;
  const nextStart = `${year + 1}-01-01`;
  // Lock the destination month while checking existing openings and generating the entry.
  await tx.$queryRaw`SELECT summa_assert_period_open(${companyId}, ${nextStart}::date)::text`;

  const existingJournal = await tx.journalEntry.findFirst({
    where: {
      companyId, status: { not: "VOID" },
      OR: [{ kind: "CIERRE", date: new Date(end) }, { kind: "APERTURA", date: new Date(nextStart) }],
    },
    select: { kind: true },
  });
  if (existingJournal) {
    throw new FiscalYearClosingError(existingJournal.kind === "CIERRE"
      ? "Ya existe un asiento de cierre al 31/12 del ejercicio."
      : "Ya existe un asiento de apertura al 01/01 del ejercicio siguiente.");
  }

  const balances = await tx.$queryRaw<Balance[]>`
    WITH last_opening AS (
      SELECT max(date) AS date FROM "JournalEntry"
      WHERE "companyId" = ${companyId} AND status = 'POSTED'
        AND kind = 'APERTURA' AND date <= ${start}::date
    )
    SELECT a.id AS "accountId", a.code, l."partyId", sum(l.debit - l.credit) AS balance,
      coalesce(sum(l.debit - l.credit) FILTER (WHERE j.date < ${start}::date), 0) AS "priorBalance"
    FROM "JournalEntry" j
    JOIN "JournalLine" l ON l."journalId" = j.id
    JOIN "Account" a ON a.id = l."accountId" AND a."companyId" = j."companyId"
    CROSS JOIN last_opening o
    WHERE j."companyId" = ${companyId} AND j.status = 'POSTED'
      AND (o.date IS NULL OR j.date >= o.date) AND j.date <= ${end}::date
    GROUP BY a.id, a.code, l."partyId"
    ORDER BY a.code, l."partyId"
  `;

  const nominal = [];
  const patrimonial = [];
  let transfer = new Prisma.Decimal(0);
  for (const row of balances) {
    if (isIncomeStatement(row.code)) {
      if (!row.priorBalance.isZero()) {
        throw new FiscalYearClosingError(`La cuenta ${row.code} tiene saldo de resultados de ejercicios anteriores.`);
      }
      if (row.balance.isZero()) continue;
      nominal.push(journalLine(row.accountId, row.partyId, row.balance.negated()));
      transfer = transfer.plus(row.balance);
    } else if (isBalanceSheet(row.code)) {
      patrimonial.push(row);
    } else if (!row.balance.isZero()) {
      throw new FiscalYearClosingError(`La cuenta ${row.code} tiene saldo y queda fuera de los rubros del plan fiscal.`);
    }
  }

  if (!transfer.isZero()) {
    nominal.push(journalLine(resultAccountId, null, transfer));
    const destination = patrimonial.find((row) => row.accountId === resultAccountId && !row.partyId);
    if (destination) destination.balance = destination.balance.plus(transfer);
    else patrimonial.push({ accountId: resultAccountId, partyId: null, code: result.code, balance: transfer, priorBalance: new Prisma.Decimal(0) });
  }

  const opening = patrimonial.filter((row) => !row.balance.isZero());
  const entries = [
    { step: "RESULTADO", kind: "CIERRE", date: new Date(end), memo: `Cierre de resultados ${year}`, lines: nominal },
    { step: "PATRIMONIO", kind: "CIERRE", date: new Date(end), memo: `Cierre patrimonial ${year}`,
      lines: opening.map((row) => journalLine(row.accountId, row.partyId, row.balance.negated())) },
    { step: "APERTURA", kind: "APERTURA", date: new Date(nextStart), memo: `Apertura del ejercicio ${year + 1}`,
      lines: opening.map((row) => journalLine(row.accountId, row.partyId, row.balance)) },
  ] as const;
  if (!entries.some((entry) => entry.lines.length)) {
    throw new FiscalYearClosingError("El ejercicio no tiene saldos contables para generar asientos.");
  }

  const last = await tx.journalEntry.aggregate({ where: { companyId }, _max: { number: true } });
  let number = last._max.number ?? 0;
  for (const entry of entries) {
    if (!entry.lines.length) continue;
    const difference = entry.lines.reduce((total, line) => total.plus(line.debit).minus(line.credit), new Prisma.Decimal(0));
    if (!difference.isZero()) {
      throw new FiscalYearClosingError(`El asiento «${entry.memo}» no cuadra. Revisá los saldos contables del ejercicio.`);
    }
    await tx.journalEntry.create({
      data: {
        companyId, authorId: user.id, fiscalYearClosingId: closing.id, fiscalClosingStep: entry.step,
        number: ++number, date: entry.date, memo: entry.memo, kind: entry.kind,
        origin: "CIERRE_EJERCICIO", status: "POSTED", lines: { create: entry.lines },
      },
    });
  }

  return tx.fiscalYearClosing.update({
    where: key, data: { postedAt: new Date(), postedBy: user.email }, include: fiscalClosingView,
  });
}
