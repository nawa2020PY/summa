import { checkRevaluedReceiptRates, CurrencyRevaluationError, invoiceAccountingRate, lockCurrencyRevaluation } from "@/lib/currency-revaluation-server";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { money, roundPyg } from "@/lib/money";
import { refreshInvoiceBalance } from "@/lib/invoice-balance";
import { settlementOf } from "@/lib/invoice-settlement";
import { findExchangeAccount } from "@/lib/sale-credit-note-server";
import {
  buildSaleReceiptJournalLines,
  type ReceiptJournalLine,
  type SaleReceiptApplicationInput,
} from "@/lib/sale-receipts";
import {
  serializeVoucherLines,
  voucherAccountingStatus,
} from "@/lib/voucher-journal";

type Db = PrismaClient | Prisma.TransactionClient;

const BALANCE_EPS = 0.009;

const invoiceWithBalanceInclude = {
  party: { select: { id: true, name: true, document: true } },
  journals: { select: { status: true } },
  creditNotes: {
    select: { total: true, journals: { select: { status: true } } },
  },
} as const;

export const receiptInclude = {
  party: true,
  receiptBook: {
    select: { id: true, name: true, establishment: true, expeditionPoint: true },
  },
  receiptApplications: {
    include: {
      invoice: {
        include: {
          creditNotes: {
            select: { total: true, journals: { select: { status: true } } },
          },
        },
      },
    },
    orderBy: { id: "asc" as const },
  },
  journals: {
    orderBy: { createdAt: "desc" as const },
    include: {
      lines: {
        include: {
          account: {
            select: { id: true, code: true, name: true, requiresAuxiliary: true },
          },
          party: { select: { id: true, name: true, document: true } },
        },
        orderBy: { id: "asc" as const },
      },
    },
  },
} as const;

export type ReceiptRow = Prisma.FiscalVoucherGetPayload<{
  include: typeof receiptInclude;
}>;

function ymd(d: Date) {
  return d.toISOString().slice(0, 10);
}

export function serializeReceipt(row: ReceiptRow) {
  const accounting = serializeVoucherLines({
    journals: row.journals.map((j) => ({
      ...j,
      lines: j.lines,
    })),
    proposedJournal: row.proposedJournal,
  });
  return {
    id: row.id,
    companyId: row.companyId,
    date: ymd(row.date),
    partyId: row.partyId,
    party: row.party
      ? {
          id: row.party.id,
          name: row.party.name,
          document: row.party.document,
          docType: row.party.docType,
          kind: row.party.kind,
        }
      : null,
    number: row.number,
    receiptBookId: row.receiptBookId,
    receiptBook: row.receiptBook,
    currency: row.currency,
    exchangeRate: money(row.exchangeRate),
    total: money(row.total),
    otherInvoicesAmount: money(row.otherInvoicesAmount),
    observation: row.observation,
    applications: row.receiptApplications.map((a) => {
      const settlement = settlementOf(a.invoice);
      return {
        invoiceId: a.invoiceId,
        number: a.invoice.number,
        timbrado: a.invoice.timbrado,
        date: ymd(a.invoice.date),
        currency: a.invoice.currency,
        exchangeRate: money(a.invoice.exchangeRate),
        cash: a.invoice.cash,
        invoiceTotal: money(a.invoice.total),
        balance: settlement.balance,
        amount: money(a.amount),
      };
    }),
    status: accounting.status,
    journalId: accounting.journalId,
    journalNumber: accounting.journalNumber,
    lines: accounting.lines,
  };
}

/** Facturas de venta contabilizadas con saldo pendiente de cobro. */
export async function listSaleInvoicesWithBalance(args: {
  companyId: string;
  partyId?: string;
  currency?: string;
}) {
  const rows = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: args.companyId,
      kind: "SALE",
      ...(args.partyId ? { partyId: args.partyId } : {}),
      ...(args.currency ? { currency: args.currency.toUpperCase() } : {}),
    },
    include: invoiceWithBalanceInclude,
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  return rows
    .filter((row) => voucherAccountingStatus(row.journals) === "POSTED")
    .map((row) => {
      const settlement = settlementOf(row);
      return {
        id: row.id,
        date: ymd(row.date),
        number: row.number,
        timbrado: row.timbrado,
        partyId: row.partyId,
        party: row.party,
        currency: row.currency,
        exchangeRate: money(row.exchangeRate),
        cash: row.cash,
        total: money(row.total),
        settledAmount: settlement.settledAmount,
        balance: settlement.balance,
      };
    })
    .filter((row) => row.balance > BALANCE_EPS);
}

export type ResolvedApplication = {
  invoiceId: string;
  amount: number;
  invoiceRate: number;
  usesRevaluation?: boolean;
  invoiceCurrency: string;
  accountId: string;
  requiresAuxiliary: boolean;
};

/** Valida las facturas aplicadas (cliente, moneda, posteadas y con saldo suficiente). */
export async function resolveReceiptApplications(args: {
  companyId: string;
  partyId: string;
  currency: string;
  date: string;
  applications: SaleReceiptApplicationInput[];
}): Promise<{ error: string } | { applications: ResolvedApplication[] }> {
  const out: ResolvedApplication[] = [];
  const currency = args.currency.trim().toUpperCase();
  for (const app of args.applications) {
    const invoice = await prisma.fiscalVoucher.findFirst({
      where: { id: app.invoiceId, companyId: args.companyId, kind: "SALE" },
      include: {
        ...invoiceWithBalanceInclude,
        journals: {
          orderBy: { createdAt: "desc" },
          include: {
            lines: {
              include: {
                account: {
                  select: { id: true, code: true, name: true, requiresAuxiliary: true },
                },
              },
            },
          },
        },
      },
    });
    if (!invoice) {
      return { error: "Una de las facturas de venta no existe en esta empresa." };
    }
    const label = invoice.number || "sin número";
    if (voucherAccountingStatus(invoice.journals) !== "POSTED") {
      return { error: `La factura ${label} debe estar contabilizada.` };
    }
    if (invoice.partyId !== args.partyId) {
      return { error: `La factura ${label} pertenece a otro cliente.` };
    }
    if ((invoice.currency || "PYG").toUpperCase() !== currency) {
      return {
        error: `La factura ${label} está en otra moneda (${invoice.currency}).`,
      };
    }
    if (args.date < ymd(invoice.date)) {
      return {
        error: `La fecha del recibo no puede ser anterior a la factura ${label}.`,
      };
    }
    const balance = settlementOf(invoice).balance;
    if (money(app.amount) - balance > BALANCE_EPS) {
      return {
        error: `El importe aplicado a la factura ${label} supera su saldo (${balance}).`,
      };
    }
    const posted = invoice.journals.find((j) => j.status === "POSTED");
    const counter =
      posted?.lines.find((l) => l.memo === "CONTRAPARTIDA" && money(l.debit) > 0) ||
      posted?.lines.find((l) => money(l.debit) > 0);
    if (!counter) {
      return {
        error: `La factura ${label} no tiene una cuenta de clientes en su asiento.`,
      };
    }
    const originalRate = money(invoice.exchangeRate) || 1;
    let invoiceRate = originalRate;
    if (currency !== "PYG") {
      try {
        invoiceRate = await invoiceAccountingRate(prisma, invoice.id, invoiceRate, new Date(args.date));
      } catch (error) {
        if (error instanceof CurrencyRevaluationError) return { error: error.message };
        throw error;
      }
    }
    out.push({
      invoiceId: invoice.id,
      amount: money(app.amount),
      invoiceRate,
      usesRevaluation: invoiceRate !== originalRate,
      invoiceCurrency: invoice.currency,
      accountId: counter.accountId,
      requiresAuxiliary: counter.account.requiresAuxiliary,
    });
  }
  return { applications: out };
}

/** Cuenta de caja sugerida para el Debe (por moneda). */
export async function findDefaultCashAccount(companyId: string, currency: string) {
  const accounts = await prisma.account.findMany({
    where: {
      companyId,
      active: true,
      type: "IMPUTABLE",
      name: { startsWith: "CAJA", mode: "insensitive" },
    },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
    orderBy: { code: "asc" },
  });
  if (!accounts.length) return null;
  const upper = currency.toUpperCase();
  const hints =
    upper === "PYG"
      ? ["GUARAN", "GS"]
      : upper === "USD"
        ? ["DOLAR", "DÓLAR", "USD", "U$S"]
        : [upper];
  const hinted = accounts.find((a) =>
    hints.some((h) => a.name.toUpperCase().includes(h)),
  );
  return hinted || accounts[0];
}

async function findDefaultCustomersAccount(companyId: string) {
  return prisma.account.findFirst({
    where: {
      companyId,
      active: true,
      type: "IMPUTABLE",
      name: { startsWith: "DEUDORES POR VENTAS", mode: "insensitive" },
    },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
    orderBy: { code: "asc" },
  });
}

export async function buildReceiptJournal(args: {
  companyId: string;
  partyId: string;
  currency: string;
  exchangeRate: number;
  total: number;
  otherInvoicesAmount: number;
  applications: ResolvedApplication[];
  debitLines?: Array<{ accountId: string; amountGs: number }>;
}): Promise<{ lines: ReceiptJournalLine[]; warning?: string } | { error: string }> {
  const currency = args.currency.trim().toUpperCase() || "PYG";
  const foreign = currency !== "PYG";
  const receiptRate = foreign ? args.exchangeRate : 1;
  const totalGs = roundPyg(money(args.total) * receiptRate);

  const accountIds = [
    ...new Set([
      ...args.applications.map((a) => a.accountId),
      ...(args.debitLines || []).map((d) => d.accountId),
    ]),
  ];
  const known = accountIds.length
    ? await prisma.account.findMany({
        where: { companyId: args.companyId, id: { in: accountIds } },
        select: { id: true, requiresAuxiliary: true },
      })
    : [];
  const aux = new Map(known.map((a) => [a.id, a.requiresAuxiliary]));

  let warning: string | undefined;
  let debits: Array<{ accountId: string; amountGs: number; requiresAuxiliary?: boolean }>;
  if (args.debitLines?.length) {
    debits = args.debitLines.map((d) => ({
      ...d,
      requiresAuxiliary: aux.get(d.accountId),
    }));
  } else {
    const cash = await findDefaultCashAccount(args.companyId, currency);
    if (!cash) {
      warning = "No se encontró una cuenta de caja; agregala en Asiento Debe.";
      debits = [];
    } else {
      debits = [
        { accountId: cash.id, amountGs: totalGs, requiresAuxiliary: cash.requiresAuxiliary },
      ];
    }
  }

  const credits = args.applications.map((a) => ({
    accountId: a.accountId,
    amountGs: roundPyg(a.amount * (foreign ? a.invoiceRate : 1)),
    requiresAuxiliary: a.requiresAuxiliary,
  }));
  if (args.otherInvoicesAmount > 0) {
    const otherAccount =
      args.applications[0]?.accountId ||
      (await findDefaultCustomersAccount(args.companyId))?.id;
    if (otherAccount) {
      credits.push({
        accountId: otherAccount,
        amountGs: roundPyg(args.otherInvoicesAmount * receiptRate),
        requiresAuxiliary: aux.get(otherAccount) ?? false,
      });
    } else {
      warning = "No se encontró la cuenta de clientes para otras facturas; agregala en Asiento Haber.";
    }
  }

  let gain: { id: string; requiresAuxiliary: boolean } | null = null;
  let loss: { id: string; requiresAuxiliary: boolean } | null = null;
  if (foreign) {
    const debitTotal = debits.reduce((s, d) => s + roundPyg(d.amountGs), 0);
    const creditTotal = credits.reduce((s, c) => s + roundPyg(c.amountGs), 0);
    if (debitTotal > creditTotal) gain = await findExchangeAccount(args.companyId, false);
    if (debitTotal < creditTotal) loss = await findExchangeAccount(args.companyId, true);
  }

  const built = buildSaleReceiptJournalLines({
    partyId: args.partyId,
    debits,
    credits,
    foreign,
    gainAccountId: gain?.id ?? null,
    lossAccountId: loss?.id ?? null,
    gainRequiresAuxiliary: gain?.requiresAuxiliary,
    lossRequiresAuxiliary: loss?.requiresAuxiliary,
  });
  if ("error" in built) return built;
  return { lines: built.lines, warning };
}

/** Suma (posting) o resta (unpost/void) lo cobrado a cada factura aplicada. */
export async function applyReceiptToInvoices(
  tx: Db,
  receiptId: string,
  direction: 1 | -1,
) {
  const apps = await tx.receiptApplication.findMany({ where: { receiptId } });
  for (const app of apps) {
    const invoice = await tx.fiscalVoucher.findUnique({
      where: { id: app.invoiceId },
      select: { settledAmount: true },
    });
    if (!invoice) continue;
    const next = Math.max(0, money(invoice.settledAmount) + direction * money(app.amount));
    await tx.fiscalVoucher.update({
      where: { id: app.invoiceId },
      data: { settledAmount: next },
    });
    await refreshInvoiceBalance(tx, app.invoiceId);
  }
}

/** Verifica el saldo al contabilizar (recibos ya posteados pueden haberlo reducido). */
export async function receiptBalanceError(receiptId: string): Promise<string | null> {
  const apps = await prisma.receiptApplication.findMany({
    where: { receiptId },
    include: {
      invoice: {
        include: {
          creditNotes: {
            select: { total: true, journals: { select: { status: true } } },
          },
          journals: { select: { status: true } },
        },
      },
    },
  });
  for (const app of apps) {
    const label = app.invoice.number || "sin número";
    if (voucherAccountingStatus(app.invoice.journals) !== "POSTED") {
      return `La factura ${label} ya no está contabilizada.`;
    }
    const balance = settlementOf(app.invoice).balance;
    if (money(app.amount) - balance > BALANCE_EPS) {
      return `El importe aplicado a la factura ${label} supera su saldo actual (${balance}).`;
    }
  }
  return null;
}

/** ¿La venta tiene recibos de cobro contabilizados? */
export async function saleHasPostedReceipts(saleId: string) {
  const apps = await prisma.receiptApplication.findMany({
    where: { invoiceId: saleId },
    include: {
      receipt: { select: { journals: { select: { status: true } } } },
    },
  });
  return apps.some(
    (a) => voucherAccountingStatus(a.receipt.journals) === "POSTED",
  );
}

/** Lleva la correlatividad del talonario al próximo número libre. */
export async function bumpReceiptBook(
  tx: Db,
  bookId: string,
  usedSequence: number,
) {
  const book = await tx.receiptBook.findUnique({ where: { id: bookId } });
  if (book && usedSequence >= book.nextNumber) {
    await tx.receiptBook.update({
      where: { id: bookId },
      data: { nextNumber: usedSequence + 1 },
    });
  }
}

export async function ensureDefaultReceiptBook(companyId: string, kind = "COBROS") {
  const existing = await prisma.receiptBook.findFirst({
    where: { companyId, kind },
  });
  if (existing) return;
  await prisma.receiptBook.create({
    data: {
      companyId,
      kind,
      name: kind === "COBROS" ? "RECIBOS DE COBROS" : "RECIBOS DE PAGOS",
    },
  });
}

/** Crea el asiento contabilizado del recibo y aplica los cobros a las facturas. */
export async function postReceiptTx(
  tx: Prisma.TransactionClient,
  args: {
    receipt: {
      id: string;
      companyId: string;
      date: Date;
      number: string | null;
      partyId: string | null;
    };
    lines: Array<{
      accountId: string;
      partyId: string | null;
      debit: number;
      credit: number;
      memo?: string | null;
    }>;
    journalNumber: number;
    userId: string;
  },
) {
  await lockCurrencyRevaluation(tx, args.receipt.companyId);
  await checkRevaluedReceiptRates(tx, args.receipt.id, args.receipt.date);
  await tx.journalEntry.create({
    data: {
      companyId: args.receipt.companyId,
      voucherId: args.receipt.id,
      date: args.receipt.date,
      memo: `Recibo de cobro ${args.receipt.number || ""}`.trim(),
      origin: "RECIBOS_COBROS",
      status: "POSTED",
      number: args.journalNumber,
      partyId: args.receipt.partyId,
      authorId: args.userId,
      lines: {
        create: args.lines.map((l) => ({
          accountId: l.accountId,
          partyId: l.partyId,
          debit: l.debit,
          credit: l.credit,
          memo: l.memo || null,
        })),
      },
    },
  });
  await tx.fiscalVoucher.update({
    where: { id: args.receipt.id },
    data: { proposedJournal: Prisma.DbNull },
  });
  await applyReceiptToInvoices(tx, args.receipt.id, 1);
}
