import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { cashAccountCodes } from "@/lib/financial-statements";
import { currencyRevaluationOrigin, currencyValuation, valuationPosting } from "@/lib/currency-revaluation";
import { money, roundPyg } from "@/lib/money";

type Db = PrismaClient | Prisma.TransactionClient;
type Input = {
  companyId: string;
  date: Date;
  currency: string;
  buyRate: number;
  sellRate: number;
  accounts: { accountId: string; partyId?: string | null; reference: string; foreignBalance: number }[];
};
type Line = {
  kind: "PURCHASE" | "SALE" | "CASH" | "OTHER";
  invoiceId: string | null;
  accountId: string;
  partyId: string | null;
  reference: string;
  foreignBalance: number;
  previousRate: number | null;
  rate: number;
  carryingAmount: number;
  targetAmount: number;
};

export class CurrencyRevaluationError extends Error {}

const posted = { some: { status: "POSTED" } } as const;
const source = { select: { date: true, journals: { where: { status: "POSTED" }, select: { id: true } } } } as const;

export const revaluationInclude = {
  journal: { select: { id: true, number: true, status: true, lines: { include: { account: true, party: true } } } },
  lines: { include: { account: true, party: true }, orderBy: [{ kind: "asc" }, { reference: "asc" }, { id: "asc" }] },
} satisfies Prisma.CurrencyRevaluationInclude;

export async function lockCurrencyRevaluation(tx: Prisma.TransactionClient, companyId: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${companyId}, 11))::text`;
}

export async function invoiceAccountingRate(
  db: Db, invoiceId: string, originalRate: number, settlementDate: Date,
) {
  const latest = await db.currencyRevaluationLine.findFirst({
    where: { invoiceId, revaluation: { journal: { status: "POSTED" } } },
    orderBy: { revaluation: { date: "desc" } },
    select: { rate: true, revaluation: { select: { date: true } } },
  });
  if (latest && latest.revaluation.date >= settlementDate) {
    throw new CurrencyRevaluationError("El movimiento debe ser posterior al último revalúo contabilizado de la factura.");
  }
  return latest ? money(latest.rate) : originalRate;
}

export async function checkRevaluedReceiptRates(db: Db, receiptId: string, date: Date) {
  const applications = await db.receiptApplication.findMany({
    where: { receiptId },
    select: { invoiceId: true, accountingRate: true, invoice: { select: { exchangeRate: true } } },
  });
  for (const applied of applications) {
    const original = money(applied.invoice.exchangeRate) || 1;
    const rate = await invoiceAccountingRate(db, applied.invoiceId, original, date);
    if (rate !== (applied.accountingRate === null ? original : money(applied.accountingRate))) {
      throw new CurrencyRevaluationError("Cambió la tasa contable de una factura. Volvé a calcular el asiento y guardá el recibo.");
    }
  }
}

export async function assertReceiptDoesNotChangeRevaluedCutoff(db: Db, receiptId: string, date: Date) {
  const related = await db.currencyRevaluationLine.findFirst({
    where: {
      invoice: { appliedReceipts: { some: { receiptId } } },
      revaluation: { date: { gte: date }, journal: { status: "POSTED" } },
    },
    select: { id: true },
  });
  if (related) {
    throw new CurrencyRevaluationError("Este recibo se incluyó en un corte revaluado. Revisá primero el revalúo contabilizado.");
  }
}

async function ensureOpenDate(db: Db, companyId: string, date: Date) {
  const closed = await db.journalEntry.findFirst({
    where: { companyId, status: "POSTED", kind: "CIERRE", date: { gte: date } },
    select: { id: true },
  });
  if (closed) throw new CurrencyRevaluationError("El período tiene un cierre contabilizado.");
}

async function ensureLatest(db: Db, input: Pick<Input, "companyId" | "currency" | "date">) {
  const next = await db.currencyRevaluation.findFirst({
    where: { companyId: input.companyId, currency: input.currency, date: { gt: input.date }, journal: { status: "POSTED" } },
    select: { id: true },
  });
  if (next) throw new CurrencyRevaluationError("Ya existe un revalúo contabilizado para esta moneda en una fecha posterior.");
}

export async function currencyRevaluationPreview(db: Db, input: Input) {
  const { companyId, date, currency, buyRate, sellRate } = input;
  const lines: Line[] = [];
  const issues: string[] = [];
  const invoices = await db.fiscalVoucher.findMany({
    where: {
      companyId, currency, date: { lte: date }, cash: false, journals: posted,
      OR: [{ kind: "SALE" }, { kind: "PURCHASE", OR: [{ documentType: "FACTURA" }, { documentType: null }] }],
    },
    include: {
      party: { select: { name: true } },
      journals: { where: { status: "POSTED" }, include: { lines: { include: { account: true } } } },
      appliedReceipts: { include: { receipt: source } },
      appliedWithholdings: { include: { withholding: source } },
      creditNotes: { select: { total: true, ...source.select } },
      currencyRevaluationLines: {
        where: { revaluation: { date: { lt: date }, journal: { status: "POSTED" } } },
        orderBy: { revaluation: { date: "desc" } },
        take: 1,
      },
    },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  const postedAt = (item: { date: Date; journals: { id: string }[] }) => item.journals.length > 0;
  for (const invoice of invoices) {
    const movements = [
      ...invoice.appliedReceipts.map(({ receipt, amount }) => ({ ...receipt, amount })),
      ...invoice.appliedWithholdings.map(({ withholding, amount }) => ({ ...withholding, amount })),
      ...invoice.creditNotes.map((note) => ({ ...note, amount: note.total })),
    ].filter(postedAt);
    const balance = Math.round((money(invoice.total) - movements
      .filter((item) => item.date <= date).reduce((sum, item) => sum + money(item.amount), 0)) * 10000) / 10000;
    if (balance <= 0) continue;
    const reference = [invoice.number, invoice.party?.name].filter(Boolean).join(" · ") || invoice.id;
    if (movements.some((item) => item.date > date)) {
      issues.push(`Factura ${reference} · Tiene aplicaciones contabilizadas después del corte.`);
      continue;
    }
    const payable = invoice.kind === "PURCHASE";
    const journalLines = invoice.journals[0]?.lines ?? [];
    const candidates = journalLines.filter((line) => money(payable ? line.credit : line.debit) > 0);
    const marked = candidates.filter((line) => line.memo === "CONTRAPARTIDA");
    const counterpart = marked.length === 1 ? marked[0] : candidates.length === 1 ? candidates[0] : undefined;
    if (!counterpart || !counterpart.account.active || counterpart.account.type !== "IMPUTABLE" ||
        cashAccountCodes.includes(counterpart.account.code) || (counterpart.account.requiresAuxiliary && !invoice.partyId)) {
      issues.push(`Factura ${reference} · Revisá la cuenta de clientes o proveedores de su asiento.`);
      continue;
    }
    const previousRate = money(invoice.currencyRevaluationLines[0]?.rate ?? invoice.exchangeRate);
    const foreignBalance = payable ? -balance : balance;
    const carryingAmount = Math.sign(foreignBalance) * roundPyg(balance * previousRate);
    const { rate, targetAmount } = currencyValuation(foreignBalance, carryingAmount, buyRate, sellRate);
    lines.push({
      kind: payable ? "PURCHASE" : "SALE", invoiceId: invoice.id, accountId: counterpart.accountId,
      partyId: counterpart.partyId ?? invoice.partyId, reference, foreignBalance, previousRate, rate, carryingAmount, targetAmount,
    });
  }

  const accounts = await db.account.findMany({
    where: { companyId, active: true, type: "IMPUTABLE", originCurrency: currency, revalueBalance: true },
    orderBy: { code: "asc" },
  });
  const dateOpening = await db.journalEntry.findFirst({
    where: { companyId, status: "POSTED", kind: "APERTURA", date: { lte: date } },
    select: { date: true }, orderBy: { date: "desc" },
  });
  const used = new Set<string>();
  for (const item of input.accounts) {
    const account = accounts.find((candidate) => candidate.id === item.accountId);
    const key = `${item.accountId}:${item.partyId ?? ""}`;
    const cash = account && cashAccountCodes.includes(account.code);
    if (!account || !/^(01|02)\./.test(account.code) || used.has(key) || (account.requiresAuxiliary && !item.partyId) ||
        (!account.requiresAuxiliary && item.partyId)) {
      issues.push("Revisá las cuentas monetarias de activo o pasivo, los auxiliares y las filas duplicadas.");
      continue;
    }
    used.add(key);
    if (item.partyId && !(await db.party.findFirst({ where: { id: item.partyId, companyId, active: true }, select: { id: true } }))) {
      issues.push(`${account.code} · El auxiliar no está activo en esta empresa.`);
      continue;
    }
    const invoicePosting = await db.journalLine.findFirst({
      where: {
        accountId: account.id,
        journal: { companyId, status: "POSTED", date: { lte: date }, voucher: { cash: false, kind: { in: ["PURCHASE", "SALE"] } } },
        OR: [{ memo: "CONTRAPARTIDA" }, { account: { code: { startsWith: "02.01.01" } }, credit: { gt: 0 } },
          { account: { code: { startsWith: "01.01.03" } }, debit: { gt: 0 } }],
      }, select: { id: true },
    });
    if (invoicePosting || lines.some((line) => line.invoiceId && line.accountId === account.id)) {
      issues.push(`${account.code} · La cuenta recibe facturas y no se puede revaluar por saldo global.`);
      continue;
    }
    const totals = await db.journalLine.aggregate({
      where: {
        accountId: account.id, ...(item.partyId ? { partyId: item.partyId } : {}),
        journal: { companyId, status: "POSTED", kind: { not: "CIERRE" }, date: { lte: date, gte: dateOpening?.date } },
      },
      _sum: { debit: true, credit: true },
    });
    const carryingAmount = Math.round((money(totals._sum.debit) - money(totals._sum.credit)) * 100) / 100;
    const { rate, targetAmount } = currencyValuation(item.foreignBalance, carryingAmount, buyRate, sellRate);
    lines.push({
      kind: cash ? "CASH" : "OTHER", invoiceId: null, accountId: account.id, partyId: item.partyId ?? null,
      reference: item.reference, foreignBalance: item.foreignBalance, previousRate: null, rate, carryingAmount, targetAmount,
    });
  }
  const accountNames = await db.account.findMany({
    where: { companyId, id: { in: [...new Set(lines.map((line) => line.accountId))] } },
    select: { id: true, code: true, name: true },
  });
  const byAccount = new Map(accountNames.map((account) => [account.id, account]));
  return { lines, issues, details: lines.map((line) => ({ ...line, account: byAccount.get(line.accountId) })) };
}

type Stored = Prisma.CurrencyRevaluationGetPayload<{ include: typeof revaluationInclude }>;
export function serializeCurrencyRevaluation(row: Stored) {
  return {
    ...row,
    date: row.date.toISOString().slice(0, 10), buyRate: money(row.buyRate), sellRate: money(row.sellRate),
    lines: row.lines.map((line) => ({
      ...line, foreignBalance: money(line.foreignBalance), previousRate: line.previousRate === null ? null : money(line.previousRate),
      rate: money(line.rate), carryingAmount: money(line.carryingAmount), targetAmount: money(line.targetAmount),
    })),
  };
}

export async function writeCurrencyRevaluation(
  tx: Prisma.TransactionClient, input: Input, action: "save" | "post", authorId: string, id?: string,
) {
  await lockCurrencyRevaluation(tx, input.companyId);
  await ensureOpenDate(tx, input.companyId, input.date);
  await ensureLatest(tx, input);
  const existing = id ? await tx.currencyRevaluation.findFirst({
    where: { id, companyId: input.companyId }, include: revaluationInclude,
  }) : null;
  if (id && !existing) throw new CurrencyRevaluationError("Registro no encontrado.");
  if (existing?.journal) throw new CurrencyRevaluationError("Solo se puede editar un borrador.");
  const { lines, issues } = await currencyRevaluationPreview(tx, input);
  if (issues.length) throw new CurrencyRevaluationError(issues.join("\n\n"));
  if (!lines.length) throw new CurrencyRevaluationError("No hay saldos para el revalúo.");
  if (lines.some((line) => !Number.isSafeInteger(Math.round(line.targetAmount * 100)) ||
      !Number.isSafeInteger(Math.round(line.carryingAmount * 100)))) {
    throw new CurrencyRevaluationError("La conversión supera la precisión admitida para contabilizar.");
  }
  if (action === "post") {
    const compare = (line: Line) => JSON.stringify([
      line.kind, line.invoiceId, line.accountId, line.partyId, line.reference, money(line.foreignBalance), money(line.previousRate),
      money(line.rate), money(line.carryingAmount), money(line.targetAmount),
    ]);
    const saved = existing && serializeCurrencyRevaluation(existing);
    if (!saved || saved.date !== input.date.toISOString().slice(0, 10) || saved.currency !== input.currency ||
        saved.buyRate !== input.buyRate || saved.sellRate !== input.sellRate ||
        saved.lines.map(compare).sort().join("\n") !== lines.map(compare).sort().join("\n")) {
      throw new CurrencyRevaluationError("La propuesta cambió. Volvé a calcularla y guardá el borrador antes de contabilizar.");
    }
  }
  const data = { date: input.date, currency: input.currency, buyRate: input.buyRate, sellRate: input.sellRate };
  const row = existing ? await tx.currencyRevaluation.update({
    where: { id: existing.id },
    data: { ...data, lines: { deleteMany: {}, create: lines } },
  }) : await tx.currencyRevaluation.create({ data: { ...data, companyId: input.companyId, lines: { create: lines } } });
  if (action === "post") {
    const rates = await tx.account.findMany({
      where: { companyId: input.companyId, code: { in: ["08.05", "13.04"] }, active: true, type: "IMPUTABLE" },
    });
    const postedLines: Prisma.JournalLineUncheckedCreateWithoutJournalInput[] = [];
    for (const line of lines) {
      const adjustment = Math.round((line.targetAmount - line.carryingAmount) * 100) / 100;
      if (!adjustment) continue;
      const { debit, credit, exchangeCode } = valuationPosting(adjustment);
      const result = rates.find(({ code }) => code === exchangeCode);
      if (!result || (result.requiresAuxiliary && !line.partyId)) {
        throw new CurrencyRevaluationError(`Revisá la disponibilidad y el auxiliar de la cuenta ${exchangeCode}.`);
      }
      postedLines.push(
        { accountId: line.accountId, debit, credit, partyId: line.partyId, memo: line.reference },
        { accountId: result.id, debit: credit, credit: debit, partyId: result.requiresAuxiliary ? line.partyId : null, memo: line.reference },
      );
    }
    if (!postedLines.length) throw new CurrencyRevaluationError("No hay diferencias para contabilizar.");
    const latest = await tx.journalEntry.aggregate({ where: { companyId: input.companyId }, _max: { number: true } });
    await tx.journalEntry.create({ data: {
      companyId: input.companyId, currencyRevaluationId: row.id, date: input.date,
      origin: currencyRevaluationOrigin, status: "POSTED", authorId,
      number: (latest._max.number ?? 0) + 1, memo: `Revalúo de moneda extranjera · ${input.currency}`,
      lines: { create: postedLines },
    } });
  }
  return tx.currencyRevaluation.findUniqueOrThrow({ where: { id: row.id }, include: revaluationInclude });
}

export async function changeCurrencyRevaluationStatus(
  tx: Prisma.TransactionClient, companyId: string, id: string, action: "delete" | "unpost" | "void",
) {
  await lockCurrencyRevaluation(tx, companyId);
  const row = await tx.currencyRevaluation.findFirst({ where: { companyId, id }, include: revaluationInclude });
  if (!row) throw new CurrencyRevaluationError("Registro no encontrado.");
  if (action === "delete") {
    if (row.journal) throw new CurrencyRevaluationError("Solo se puede eliminar un borrador.");
    await tx.currencyRevaluation.delete({ where: { id } });
    return;
  }
  if (row.journal?.status !== "POSTED") throw new CurrencyRevaluationError("El revalúo debe estar contabilizado.");
  await ensureOpenDate(tx, companyId, row.date);
  await ensureLatest(tx, row);
  const invoiceIds = row.lines.flatMap(({ invoiceId }) => invoiceId ? [invoiceId] : []);
  const used = await tx.fiscalVoucher.findFirst({
    where: { companyId, date: { gt: row.date }, journals: posted, OR: [
      { relatedVoucherId: { in: invoiceIds } },
      { receiptApplications: { some: { invoiceId: { in: invoiceIds } } } },
      { withholdingApplications: { some: { invoiceId: { in: invoiceIds } } } },
    ] },
    select: { id: true },
  });
  if (used) throw new CurrencyRevaluationError("Hay aplicaciones contabilizadas después del revalúo. Revisalas antes de revertirlo.");
  if (action === "void") {
    await tx.journalEntry.update({ where: { id: row.journal.id }, data: { status: "VOID" } });
    return;
  }
  await tx.journalLine.deleteMany({ where: { journalId: row.journal.id } });
  await tx.journalEntry.delete({ where: { id: row.journal.id } });
}

export async function loadCurrencyRevaluations(companyId: string) {
  return prisma.currencyRevaluation.findMany({ where: { companyId }, include: revaluationInclude,
    orderBy: [{ date: "desc" }, { currency: "asc" }] });
}

export async function hasPostedInvoiceRevaluation(db: Db, invoiceId: string) {
  return Boolean(await db.currencyRevaluationLine.findFirst({
    where: { invoiceId, revaluation: { journal: { status: "POSTED" } } }, select: { id: true },
  }));
}
