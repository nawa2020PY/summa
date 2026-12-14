import { checkRevaluedReceiptRates, CurrencyRevaluationError, invoiceAccountingRate, lockCurrencyRevaluation } from "@/lib/currency-revaluation-server";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { money, roundPyg } from "@/lib/money";
import { settlementOf } from "@/lib/invoice-settlement";
import { findExchangeAccount } from "@/lib/sale-credit-note-server";
import {
  applyReceiptToInvoices,
  findDefaultCashAccount,
  receiptInclude,
  serializeReceipt,
} from "@/lib/sale-receipt-server";
import type { ReceiptJournalLine } from "@/lib/sale-receipts";
import {
  buildPurchasePaymentJournalLines,
  type PurchasePaymentApplicationInput,
} from "@/lib/purchase-payments";
import { voucherAccountingStatus } from "@/lib/voucher-journal";

type Db = PrismaClient | Prisma.TransactionClient;

const BALANCE_EPS = 0.009;

export { receiptInclude, serializeReceipt, applyReceiptToInvoices };

const invoiceWithBalanceInclude = {
  party: { select: { id: true, name: true, document: true } },
  journals: { select: { status: true } },
  creditNotes: {
    select: { total: true, journals: { select: { status: true } } },
  },
} as const;

function ymd(d: Date) {
  return d.toISOString().slice(0, 10);
}

/** Facturas de compra contabilizadas con saldo pendiente de pago. */
export async function listPurchaseInvoicesWithBalance(args: {
  companyId: string;
  partyId?: string;
  currency?: string;
}) {
  const rows = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: args.companyId,
      kind: "PURCHASE",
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

export type ResolvedPaymentApplication = {
  invoiceId: string;
  amount: number;
  invoiceRate: number;
  usesRevaluation?: boolean;
  invoiceCurrency: string;
  accountId: string;
  requiresAuxiliary: boolean;
};

/** Valida las facturas aplicadas (proveedor, moneda, posteadas y con saldo suficiente). */
export async function resolvePaymentApplications(args: {
  companyId: string;
  partyId: string;
  currency: string;
  date: string;
  applications: PurchasePaymentApplicationInput[];
}): Promise<{ error: string } | { applications: ResolvedPaymentApplication[] }> {
  const out: ResolvedPaymentApplication[] = [];
  const currency = args.currency.trim().toUpperCase();
  for (const app of args.applications) {
    const invoice = await prisma.fiscalVoucher.findFirst({
      where: { id: app.invoiceId, companyId: args.companyId, kind: "PURCHASE" },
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
      return { error: "Una de las facturas de compra no existe en esta empresa." };
    }
    const label = invoice.number || "sin número";
    if (voucherAccountingStatus(invoice.journals) !== "POSTED") {
      return { error: `La factura ${label} debe estar contabilizada.` };
    }
    if (invoice.partyId !== args.partyId) {
      return { error: `La factura ${label} pertenece a otro proveedor.` };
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
    // El pago siempre descarga Proveedores contra Caja, como la NC de compras
    // descarga la contrapartida: en facturas a crédito es la cuenta acreditada
    // en la factura; en facturas al contado (acreditadas a Caja) es la cuenta
    // de proveedores del modo crédito del proveedor.
    let accountId: string;
    let requiresAuxiliary: boolean;
    if (invoice.cash) {
      const supplierAccount = await supplierCreditAccount(args.companyId, args.partyId);
      if (!supplierAccount) {
        return {
          error: `No se encontró la cuenta de proveedores para la factura ${label}. Configurala en Personas.`,
        };
      }
      accountId = supplierAccount.id;
      requiresAuxiliary = supplierAccount.requiresAuxiliary;
    } else {
      const posted = invoice.journals.find((j) => j.status === "POSTED");
      const counter =
        posted?.lines.find((l) => l.memo === "CONTRAPARTIDA" && money(l.credit) > 0) ||
        posted?.lines.find((l) => money(l.credit) > 0);
      if (!counter) {
        return {
          error: `La factura ${label} no tiene una cuenta de proveedores en su asiento.`,
        };
      }
      accountId = counter.accountId;
      requiresAuxiliary = counter.account.requiresAuxiliary;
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
      accountId,
      requiresAuxiliary,
    });
  }
  return { applications: out };
}

/** Cuenta de proveedores del asiento de compra a crédito del proveedor. */
async function supplierCreditAccount(companyId: string, partyId: string) {
  const { resolvePresetsForParty } = await import("@/lib/purchase-credit-note-server");
  const presets = await resolvePresetsForParty(partyId, companyId, false);
  const counter = presets.find((l) => l.role === "CONTRAPARTIDA");
  if (counter?.accountId) {
    const acc = await prisma.account.findUnique({
      where: { id: counter.accountId },
      select: { id: true, requiresAuxiliary: true },
    });
    if (acc) return acc;
  }
  const fallback = await findDefaultSuppliersAccount(companyId);
  return fallback ? { id: fallback.id, requiresAuxiliary: fallback.requiresAuxiliary } : null;
}

async function findDefaultSuppliersAccount(companyId: string) {
  return prisma.account.findFirst({
    where: {
      companyId,
      active: true,
      type: "IMPUTABLE",
      name: { startsWith: "PROVEEDORES LOCALES", mode: "insensitive" },
    },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
    orderBy: { code: "asc" },
  });
}

export async function buildPaymentJournal(args: {
  companyId: string;
  partyId: string;
  currency: string;
  exchangeRate: number;
  total: number;
  otherInvoicesAmount: number;
  applications: ResolvedPaymentApplication[];
  creditLines?: Array<{ accountId: string; amountGs: number }>;
}): Promise<{ lines: ReceiptJournalLine[]; warning?: string } | { error: string }> {
  const currency = args.currency.trim().toUpperCase() || "PYG";
  const foreign = currency !== "PYG";
  const paymentRate = foreign ? args.exchangeRate : 1;
  const totalGs = roundPyg(money(args.total) * paymentRate);

  const accountIds = [
    ...new Set([
      ...args.applications.map((a) => a.accountId),
      ...(args.creditLines || []).map((d) => d.accountId),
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
  let credits: Array<{ accountId: string; amountGs: number; requiresAuxiliary?: boolean }>;
  if (args.creditLines?.length) {
    credits = args.creditLines.map((d) => ({
      ...d,
      requiresAuxiliary: aux.get(d.accountId),
    }));
  } else {
    const cash = await findDefaultCashAccount(args.companyId, currency);
    if (!cash) {
      warning = "No se encontró una cuenta de caja; agregala en el Asiento.";
      credits = [];
    } else {
      credits = [
        { accountId: cash.id, amountGs: totalGs, requiresAuxiliary: cash.requiresAuxiliary },
      ];
    }
  }

  const debits = args.applications.map((a) => ({
    accountId: a.accountId,
    amountGs: roundPyg(a.amount * (foreign ? a.invoiceRate : 1)),
    requiresAuxiliary: a.requiresAuxiliary,
  }));
  if (args.otherInvoicesAmount > 0) {
    const otherAccount =
      args.applications[0]?.accountId ||
      (await findDefaultSuppliersAccount(args.companyId))?.id;
    if (otherAccount) {
      debits.push({
        accountId: otherAccount,
        amountGs: roundPyg(args.otherInvoicesAmount * paymentRate),
        requiresAuxiliary: aux.get(otherAccount) ?? false,
      });
    } else {
      warning = "No se encontró la cuenta de proveedores para otras facturas; agregala en el Asiento.";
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

  const built = buildPurchasePaymentJournalLines({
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

/** Verifica el saldo al contabilizar (otros pagos ya posteados pueden haberlo reducido). */
export async function paymentBalanceError(receiptId: string): Promise<string | null> {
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

/** ¿La compra tiene recibos de pago contabilizados? */
export async function purchaseHasPostedPayments(purchaseId: string) {
  const apps = await prisma.receiptApplication.findMany({
    where: { invoiceId: purchaseId },
    include: {
      receipt: { select: { journals: { select: { status: true } } } },
    },
  });
  return apps.some(
    (a) => voucherAccountingStatus(a.receipt.journals) === "POSTED",
  );
}

/** Crea el asiento contabilizado del pago y aplica los importes a las facturas. */
export async function postPaymentTx(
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
      memo: `Recibo de pago ${args.receipt.number || ""}`.trim(),
      origin: "RECIBOS_PAGOS",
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

export type { Db };
