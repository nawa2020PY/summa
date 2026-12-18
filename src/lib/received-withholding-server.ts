import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { money } from "@/lib/money";
import { refreshInvoiceBalance } from "@/lib/invoice-balance";
import { settlementOf } from "@/lib/invoice-settlement";
import { findDefaultCashAccount } from "@/lib/sale-receipt-server";
import { normalizeInvoiceNumber } from "@/lib/sales";
import {
  buildReceivedWithholdingJournalLines,
  invoiceWithheldAmount,
  validateReceivedWithholdingInput,
  withholdingTotals,
  type WithholdingJournalLine,
} from "@/lib/received-withholdings";
import {
  attachAccountsToProposed,
  normalizeProposedJournal,
  serializeVoucherLines,
  voucherAccountingStatus,
  type ProposedJournalLine,
} from "@/lib/voucher-journal";
import { validateJournalLines } from "@/lib/journals";
import { FORM_145_OPTIONS } from "@/lib/purchases";

type Db = PrismaClient | Prisma.TransactionClient;

const BALANCE_EPS = 0.009;

export const withholdingInclude = {
  party: true,
  withholdingApplications: {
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

export type WithholdingRow = Prisma.FiscalVoucherGetPayload<{
  include: typeof withholdingInclude;
}>;

function ymd(d: Date) {
  return d.toISOString().slice(0, 10);
}

export function serializeWithholding(row: WithholdingRow) {
  const accounting = serializeVoucherLines({
    journals: row.journals,
    proposedJournal: row.proposedJournal,
  });
  const invoices = row.withholdingApplications.map((a) => ({
    invoiceId: a.invoiceId,
    number: a.invoice.number,
    date: ymd(a.invoice.date),
    currency: a.invoice.currency,
    cash: a.invoice.cash,
    base10: money(a.invoice.base10),
    vat10: money(a.invoice.vat10),
    base5: money(a.invoice.base5),
    vat5: money(a.invoice.vat5),
    exempt: money(a.invoice.exempt),
    total: money(a.invoice.total),
    amount: money(a.amount),
    withheld: a.invoice.withheld,
  }));
  const totals = withholdingTotals(
    invoices,
    money(row.retentionPercent),
    row.currency,
  );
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
    timbrado: row.timbrado,
    stampType: row.stampType,
    dueDate: row.dueDate ? ymd(row.dueDate) : null,
    form145: row.form145,
    number: row.number,
    currency: row.currency,
    exchangeRate: money(row.exchangeRate),
    retentionPercent: money(row.retentionPercent),
    observation: row.observation,
    totals,
    withheldAmount: money(row.withheldAmount),
    invoices,
    status: accounting.status,
    journalId: accounting.journalId,
    journalNumber: accounting.journalNumber,
    lines: accounting.lines,
  };
}

async function invoiceTaken(invoiceId: string, excludeId?: string) {
  const apps = await prisma.withholdingApplication.findMany({
    where: {
      invoiceId,
      ...(excludeId ? { withholdingId: { not: excludeId } } : {}),
    },
    include: {
      withholding: { select: { journals: { select: { status: true } } } },
    },
  });
  return apps.some(
    (a) => voucherAccountingStatus(a.withholding.journals) !== "VOID",
  );
}

/** Facturas de venta contabilizadas del mismo cliente y moneda, todavía no retenidas. */
export async function listWithholdingInvoices(args: {
  companyId: string;
  partyId?: string;
  currency?: string;
  excludeId?: string;
}) {
  const rows = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: args.companyId,
      kind: "SALE",
      withheld: false,
      ...(args.partyId ? { partyId: args.partyId } : {}),
      ...(args.currency ? { currency: args.currency.toUpperCase() } : {}),
    },
    include: {
      party: { select: { id: true, name: true, document: true } },
      journals: { select: { status: true } },
    },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });
  const out = [];
  for (const row of rows) {
    if (voucherAccountingStatus(row.journals) !== "POSTED") continue;
    if (await invoiceTaken(row.id, args.excludeId)) continue;
    out.push({
      id: row.id,
      date: ymd(row.date),
      number: row.number,
      timbrado: row.timbrado,
      partyId: row.partyId,
      party: row.party,
      currency: row.currency,
      exchangeRate: money(row.exchangeRate),
      cash: row.cash,
      base10: money(row.base10),
      vat10: money(row.vat10),
      base5: money(row.base5),
      vat5: money(row.vat5),
      exempt: money(row.exempt),
      total: money(row.total),
      balance: settlementOf(row).balance,
    });
  }
  return out;
}

export async function findRetentionAccount(companyId: string) {
  const byCode = await prisma.account.findFirst({
    where: {
      companyId,
      active: true,
      type: "IMPUTABLE",
      code: "01.01.03.05.02",
    },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
  if (byCode) return byCode;
  return prisma.account.findFirst({
    where: {
      companyId,
      active: true,
      type: "IMPUTABLE",
      OR: [
        { name: { contains: "RETENCIÓN DE IVA CRÉDITO", mode: "insensitive" } },
        { name: { contains: "RETENCION DE IVA CREDITO", mode: "insensitive" } },
        { name: { contains: "RETENCIONES DE IVA", mode: "insensitive" } },
      ],
    },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
    orderBy: { code: "asc" },
  });
}

export async function buildWithholdingJournal(args: {
  companyId: string;
  partyId: string;
  currency: string;
  exchangeRate: number;
  withheld: number;
}): Promise<{ lines: WithholdingJournalLine[] } | { error: string }> {
  const debit = await findRetentionAccount(args.companyId);
  if (!debit) {
    return {
      error: "No se encontró la cuenta 01.01.03.05.02 RETENCIÓN DE IVA CRÉDITO.",
    };
  }
  const cash = await findDefaultCashAccount(args.companyId, "PYG");
  if (!cash) {
    return { error: "No se encontró la cuenta de caja en guaraníes." };
  }
  return buildReceivedWithholdingJournalLines({
    partyId: args.partyId,
    withheld: args.withheld,
    currency: args.currency,
    exchangeRate: args.exchangeRate,
    debitAccountId: debit.id,
    creditAccountId: cash.id,
    debitRequiresAuxiliary: debit.requiresAuxiliary,
    creditRequiresAuxiliary: cash.requiresAuxiliary,
  });
}

export type WithholdingSaveBody = {
  companyId: string;
  date: string;
  partyId: string;
  timbrado: string;
  stampType: string;
  dueDate?: string | null;
  form145?: string | null;
  number: string;
  currency: string;
  exchangeRate: number;
  retentionPercent: number;
  invoiceIds: string[];
  observation: string | null;
  lines?: Array<{
    accountId: string;
    partyId?: string | null;
    debit: number;
    credit: number;
    memo?: string;
  }>;
};

export async function prepareReceivedWithholding(
  body: WithholdingSaveBody,
  excludeId?: string,
): Promise<
  | { error: string; status?: number }
  | {
      number: string;
      currency: string;
      exchangeRate: number;
      applications: Array<{ invoiceId: string; amount: number }>;
      totals: ReturnType<typeof withholdingTotals>;
      amounts: {
        base10: number;
        vat10: number;
        base5: number;
        vat5: number;
        exempt: number;
        total: number;
      };
      proposed: ProposedJournalLine[];
    }
> {
  const currency = (body.currency || "PYG").trim().toUpperCase();
  const exchangeRate = currency === "PYG" ? 1 : body.exchangeRate;
  const number = normalizeInvoiceNumber(body.number) || body.number.trim();
  const invalid = validateReceivedWithholdingInput({
    ...body,
    number,
    currency,
    exchangeRate,
  });
  if (invalid) return { error: invalid };
  if (
    body.form145 &&
    !FORM_145_OPTIONS.some((t) => t.code === body.form145)
  ) {
    return { error: "Seleccioná el Formulario 145." };
  }

  const party = await prisma.party.findFirst({
    where: {
      id: body.partyId,
      companyId: body.companyId,
      active: true,
      kind: { in: ["CUSTOMER", "BOTH"] },
    },
  });
  if (!party) {
    return { error: "El cliente no pertenece a esta empresa o no está activo." };
  }

  const duplicates = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: body.companyId,
      kind: "RECEIVED_WITHHOLDING",
      number,
      partyId: body.partyId,
      timbrado: body.timbrado.trim(),
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    include: { journals: { select: { status: true } } },
  });
  if (duplicates.some((d) => voucherAccountingStatus(d.journals) !== "VOID")) {
    return { error: "Ya existe una retención con ese número.", status: 409 };
  }

  const invoices = [];
  for (const invoiceId of body.invoiceIds) {
    const invoice = await prisma.fiscalVoucher.findFirst({
      where: { id: invoiceId, companyId: body.companyId, kind: "SALE" },
      include: {
        journals: { select: { status: true } },
        creditNotes: {
          select: { total: true, journals: { select: { status: true } } },
        },
      },
    });
    if (!invoice) {
      return { error: "Uno de los comprobantes no existe en esta empresa." };
    }
    const label = invoice.number || "sin número";
    if (voucherAccountingStatus(invoice.journals) !== "POSTED") {
      return { error: `La factura ${label} debe estar contabilizada.` };
    }
    if (invoice.partyId !== party.id) {
      return { error: `La factura ${label} pertenece a otro cliente.` };
    }
    if ((invoice.currency || "PYG").toUpperCase() !== currency) {
      return {
        error: `La factura ${label} está en otra moneda (${invoice.currency}).`,
      };
    }
    if (body.date < ymd(invoice.date)) {
      return {
        error: `La fecha de la retención no puede ser anterior a la factura ${label}.`,
      };
    }
    if (invoice.withheld && !(await belongsTo(invoice.id, excludeId))) {
      return { error: `La factura ${label} ya está marcada como retenida.` };
    }
    if (await invoiceTaken(invoice.id, excludeId)) {
      return {
        error: `La factura ${label} ya está incluida en otra retención de cliente.`,
      };
    }
    invoices.push(invoice);
  }

  const amounts = {
    base10: invoices.reduce((s, i) => s + money(i.base10), 0),
    vat10: invoices.reduce((s, i) => s + money(i.vat10), 0),
    base5: invoices.reduce((s, i) => s + money(i.base5), 0),
    vat5: invoices.reduce((s, i) => s + money(i.vat5), 0),
    exempt: invoices.reduce((s, i) => s + money(i.exempt), 0),
    total: invoices.reduce((s, i) => s + money(i.total), 0),
  };
  const totals = withholdingTotals(
    invoices.map((i) => ({
      base10: money(i.base10),
      vat10: money(i.vat10),
      base5: money(i.base5),
      vat5: money(i.vat5),
      exempt: money(i.exempt),
      total: money(i.total),
    })),
    body.retentionPercent,
    currency,
  );
  if (!(totals.withheld > 0)) {
    return { error: "El importe retenido debe ser mayor a cero." };
  }

  const applications = invoices.map((invoice) => ({
    invoiceId: invoice.id,
    amount: invoiceWithheldAmount(
      {
        base10: money(invoice.base10),
        vat10: money(invoice.vat10),
        base5: money(invoice.base5),
        vat5: money(invoice.vat5),
        exempt: money(invoice.exempt),
        total: money(invoice.total),
      },
      body.retentionPercent,
      currency,
    ),
  }));

  let journalLines = body.lines?.map((l) => ({
    accountId: l.accountId,
    partyId: l.partyId ?? null,
    debit: l.debit,
    credit: l.credit,
    memo: l.memo || "",
  }));
  if (!journalLines?.length) {
    const built = await buildWithholdingJournal({
      companyId: body.companyId,
      partyId: party.id,
      currency,
      exchangeRate,
      withheld: totals.withheld,
    });
    if ("error" in built) return { error: built.error };
    journalLines = built.lines;
  }

  const validated = await validateJournalLines(body.companyId, journalLines);
  if ("error" in validated && validated.error) return { error: validated.error };

  const accountIds = [...new Set(journalLines.map((l) => l.accountId))];
  const accounts = await prisma.account.findMany({
    where: { companyId: body.companyId, id: { in: accountIds } },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
  return {
    number,
    currency,
    exchangeRate: money(exchangeRate),
    applications,
    totals,
    amounts,
    proposed: attachAccountsToProposed(
      normalizeProposedJournal(journalLines),
      accounts,
    ),
  };
}

async function belongsTo(invoiceId: string, withholdingId?: string) {
  if (!withholdingId) return false;
  const app = await prisma.withholdingApplication.findFirst({
    where: { invoiceId, withholdingId },
  });
  return Boolean(app);
}

export async function withholdingBalanceError(withholdingId: string, db: Db = prisma) {
  const apps = await db.withholdingApplication.findMany({
    where: { withholdingId },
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
    if (app.invoice.withheld) {
      return `La factura ${label} ya está marcada como retenida.`;
    }
    const balance = settlementOf(app.invoice).balance;
    if (money(app.amount) - balance > BALANCE_EPS) {
      return `El importe retenido de la factura ${label} supera su saldo (${balance}).`;
    }
  }
  return null;
}

export async function applyWithholdingToInvoices(
  tx: Db,
  withholdingId: string,
  direction: 1 | -1,
) {
  const apps = await tx.withholdingApplication.findMany({
    where: { withholdingId },
  });
  for (const app of apps) {
    const invoice = await tx.fiscalVoucher.findUnique({
      where: { id: app.invoiceId },
      select: { settledAmount: true },
    });
    if (!invoice) continue;
    const next = Math.max(
      0,
      money(invoice.settledAmount) + direction * money(app.amount),
    );
    await tx.fiscalVoucher.update({
      where: { id: app.invoiceId },
      data: {
        settledAmount: next,
        withheld: direction === 1,
      },
    });
    await refreshInvoiceBalance(tx, app.invoiceId);
  }
}

export async function postWithholdingTx(
  tx: Prisma.TransactionClient,
  args: {
    withholding: {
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
  await tx.journalEntry.create({
    data: {
      companyId: args.withholding.companyId,
      voucherId: args.withholding.id,
      date: args.withholding.date,
      memo: `Retención recibida ${args.withholding.number || ""}`.trim(),
      origin: "RETENCIONES_RECIBIDAS",
      status: "POSTED",
      number: args.journalNumber,
      partyId: args.withholding.partyId,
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
    where: { id: args.withholding.id },
    data: { proposedJournal: Prisma.DbNull },
  });
  await applyWithholdingToInvoices(tx, args.withholding.id, 1);
}

export async function saleHasReceivedWithholding(saleId: string) {
  const apps = await prisma.withholdingApplication.findMany({
    where: { invoiceId: saleId },
    include: {
      withholding: { select: { journals: { select: { status: true } } } },
    },
  });
  return apps.some(
    (a) => voucherAccountingStatus(a.withholding.journals) !== "VOID",
  );
}
