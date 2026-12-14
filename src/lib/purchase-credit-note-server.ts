import { CurrencyRevaluationError, invoiceAccountingRate } from "@/lib/currency-revaluation-server";
import { prisma } from "@/lib/db";
import { money } from "@/lib/money";
import {
  PURCHASE_MERCHANDISE_TEMPLATES,
  presetsForMode,
  resolvePresetTemplates,
  type PartyPresetRoleValue,
} from "@/lib/party-presets";
import { purchaseMode, type AnnexF120Line } from "@/lib/purchases";
import { serializeVoucherLines, voucherAccountingStatus } from "@/lib/voucher-journal";
import {
  applyCreditNoteExchangeDifference,
  buildDiscountCreditNoteJournalLines,
  buildReturnCreditNoteJournalLines,
  creditNoteExceedsInvoice,
  purchaseCreditNoteAmountsInGuaranies,
  purchaseCreditNoteTotalInGuaranies,
  type CreditAmountSlice,
  type SourceJournalLine,
} from "@/lib/purchase-credit-notes";
import {
  purchaseAmountsInGuaranies,
  purchaseTotal,
  type PurchaseAmounts,
} from "@/lib/purchases";
import { findDefaultPurchaseCreditDiscountAccount } from "@/lib/purchase-credit-discount-account";
import { money as moneyValue } from "@/lib/money";
import { PURCHASE_HAS_CREDIT_NOTES_MSG } from "@/lib/purchase-credit-notes";

export const creditNoteInclude = {
  party: true,
  relatedVoucher: {
    select: {
      id: true,
      number: true,
      timbrado: true,
      date: true,
      partyId: true,
      currency: true,
      exchangeRate: true,
      total: true,
      base10: true,
      vat10: true,
      base5: true,
      vat5: true,
      exempt: true,
    },
  },
  journals: {
    orderBy: { createdAt: "desc" as const },
    include: {
      lines: {
        include: {
          account: {
            select: {
              id: true,
              code: true,
              name: true,
              requiresAuxiliary: true,
            },
          },
          party: { select: { id: true, name: true, document: true } },
        },
        orderBy: { id: "asc" as const },
      },
    },
  },
} as const;

export function serializeCreditNote(
  row: {
    id: string;
    companyId: string;
    kind: string;
    date: Date;
    partyId: string | null;
    relatedVoucherId: string | null;
    creditNoteType?: string | null;
    relatedVoucher: {
      id: string;
      number: string | null;
      timbrado: string | null;
      date: Date;
      partyId: string | null;
      currency: string;
      exchangeRate: { toString(): string } | number;
      total: { toString(): string } | number;
      base10: { toString(): string } | number;
      vat10: { toString(): string } | number;
      base5: { toString(): string } | number;
      vat5: { toString(): string } | number;
      exempt: { toString(): string } | number;
    } | null;
    cdc: string | null;
    stampType: string | null;
    documentType: string | null;
    timbrado: string | null;
    number: string | null;
    series: string | null;
    currency: string;
    exchangeRate: { toString(): string } | number;
    form120: string | null;
    form145: string | null;
    base10: { toString(): string } | number;
    vat10: { toString(): string } | number;
    base5: { toString(): string } | number;
    vat5: { toString(): string } | number;
    exempt: { toString(): string } | number;
    rounding: { toString(): string } | number;
    total: { toString(): string } | number;
    cash: boolean;
    dueDate: Date | null;
    installments: number | null;
    observation: string | null;
    annexF120: unknown;
    proposedJournal?: unknown;
    createdAt: Date;
    party: {
      id: string;
      name: string;
      document: string;
      docType: string;
      kind: string;
    } | null;
    journals: Parameters<typeof serializeVoucherLines>[0]["journals"];
  },
) {
  const accounting = serializeVoucherLines({
    journals: row.journals,
    proposedJournal: row.proposedJournal,
  });
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind,
    date: row.date.toISOString().slice(0, 10),
    partyId: row.partyId,
    party: row.party,
    relatedVoucherId: row.relatedVoucherId,
    creditNoteType: row.creditNoteType || "DEVOLUCION",
    relatedInvoice: row.relatedVoucher
      ? {
          id: row.relatedVoucher.id,
          number: row.relatedVoucher.number,
          timbrado: row.relatedVoucher.timbrado,
          date: row.relatedVoucher.date.toISOString().slice(0, 10),
          total: money(row.relatedVoucher.total),
          currency: row.relatedVoucher.currency,
          exchangeRate: money(row.relatedVoucher.exchangeRate),
          base10: money(row.relatedVoucher.base10),
          vat10: money(row.relatedVoucher.vat10),
          base5: money(row.relatedVoucher.base5),
          vat5: money(row.relatedVoucher.vat5),
          exempt: money(row.relatedVoucher.exempt),
        }
      : null,
    cdc: row.cdc,
    stampType: row.stampType,
    documentType: row.documentType,
    timbrado: row.timbrado,
    number: row.number,
    series: row.series,
    currency: row.currency,
    exchangeRate: money(row.exchangeRate),
    form120: row.form120,
    form145: row.form145,
    base10: money(row.base10),
    vat10: money(row.vat10),
    base5: money(row.base5),
    vat5: money(row.vat5),
    exempt: money(row.exempt),
    rounding: money(row.rounding),
    total: money(row.total),
    cash: row.cash,
    dueDate: row.dueDate ? row.dueDate.toISOString().slice(0, 10) : null,
    installments: row.installments,
    observation: row.observation,
    annexF120: (row.annexF120 as AnnexF120Line[] | null) || null,
    createdAt: row.createdAt.toISOString(),
    status: accounting.status,
    journalId: accounting.journalId,
    journalNumber: accounting.journalNumber,
    lines: accounting.lines,
  };
}

export async function resolvePresetsForParty(
  partyId: string,
  companyId: string,
  cash: boolean,
) {
  const mode = purchaseMode(cash);
  const saved = await prisma.partyPresetLine.findMany({
    where: { partyId, mode },
    include: {
      account: {
        select: { id: true, code: true, name: true, requiresAuxiliary: true },
      },
    },
    orderBy: { sortOrder: "asc" },
  });
  if (saved.length) {
    return saved.map((l) => ({
      role: l.role as PartyPresetRoleValue,
      accountId: l.accountId,
      account: l.account,
      sortOrder: l.sortOrder,
    }));
  }

  const accounts = await prisma.account.findMany({
    where: { companyId, active: true },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
  return presetsForMode(
    resolvePresetTemplates(accounts, PURCHASE_MERCHANDISE_TEMPLATES),
    mode,
  )
    .filter((l) => l.accountId)
    .map((l) => ({
      role: l.role,
      accountId: l.accountId!,
      account: accounts.find((a) => a.id === l.accountId) || null,
      sortOrder: l.sortOrder ?? 0,
    }));
}

function sliceOf(row: {
  base10: { toString(): string } | number;
  vat10: { toString(): string } | number;
  base5: { toString(): string } | number;
  vat5: { toString(): string } | number;
  exempt: { toString(): string } | number;
  total: { toString(): string } | number;
}): CreditAmountSlice {
  return {
    base10: money(row.base10),
    vat10: money(row.vat10),
    base5: money(row.base5),
    vat5: money(row.vat5),
    exempt: money(row.exempt),
    total: money(row.total),
  };
}

export async function invoiceMoneyForNote(
  companyId: string,
  relatedVoucherId: string,
): Promise<{ currency: string; exchangeRate: number; cash: boolean } | null> {
  const invoice = await prisma.fiscalVoucher.findFirst({
    where: { id: relatedVoucherId, companyId, kind: "PURCHASE" },
    select: { currency: true, exchangeRate: true, cash: true },
  });
  if (!invoice) return null;
  return {
    currency: invoice.currency,
    exchangeRate: money(invoice.exchangeRate),
    cash: invoice.cash,
  };
}

export async function validateRelatedPurchase(args: {
  companyId: string;
  relatedVoucherId: string;
  partyId: string;
  currency: string;
  date: string;
  amounts: CreditAmountSlice;
  excludeId?: string;
}): Promise<{ error: string } | { invoiceId: string }> {
  const invoice = await prisma.fiscalVoucher.findFirst({
    where: {
      id: args.relatedVoucherId,
      companyId: args.companyId,
      kind: "PURCHASE",
    },
    include: { journals: { include: { lines: true } } },
  });
  if (!invoice) {
    return { error: "La factura de compra indicada no existe en esta empresa." };
  }
  if (voucherAccountingStatus(invoice.journals) !== "POSTED") {
    return {
      error: "La factura de compra debe estar contabilizada para emitir la nota de crédito.",
    };
  }
  if (invoice.partyId !== args.partyId) {
    return { error: "La factura de compra pertenece a otro proveedor." };
  }
  const invoiceDate = invoice.date.toISOString().slice(0, 10);
  if (args.date < invoiceDate) {
    return { error: "La fecha de la nota de crédito no puede ser anterior a la de la factura." };
  }

  const siblings = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: args.companyId,
      kind: "PURCHASE_CREDIT_NOTE",
      relatedVoucherId: invoice.id,
      ...(args.excludeId ? { id: { not: args.excludeId } } : {}),
    },
    include: { journals: { include: { lines: true } } },
  });
  if (
    siblings.some(
      (row) => voucherAccountingStatus(row.journals) !== "VOID",
    )
  ) {
    return {
      error: "Esta factura de compra ya fue aplicada a otra nota de crédito.",
    };
  }
  const previous = siblings
    .filter((row) => voucherAccountingStatus(row.journals) !== "VOID")
    .map(sliceOf);

  const exceed = creditNoteExceedsInvoice({
    invoice: sliceOf(invoice),
    previous,
    current: args.amounts,
  });
  if (exceed) return { error: exceed };
  return { invoiceId: invoice.id };
}

export async function buildCreditNoteJournalForCause(args: {
  companyId: string;
  relatedVoucherId: string;
  creditNoteType: string;
  partyId: string;
  amounts: PurchaseAmounts;
  currency: string;
  exchangeRate: number;
  date?: string;
}): Promise<{ lines: Array<{
  accountId: string;
  partyId: string | null;
  debit: number;
  credit: number;
  memo: string;
}> } | { error: string }> {
  const invoice = await prisma.fiscalVoucher.findFirst({
    where: {
      id: args.relatedVoucherId,
      companyId: args.companyId,
      kind: "PURCHASE",
    },
    include: {
      journals: {
        where: { status: "POSTED" },
        orderBy: { createdAt: "desc" },
        include: {
          lines: {
            include: {
              account: { select: { name: true, requiresAuxiliary: true } },
            },
          },
        },
      },
    },
  });
  const posted = invoice?.journals[0];
  if (!posted?.lines.length) {
    return { error: "La factura de compra no tiene asiento contabilizado para revertir." };
  }
  const invoiceLines: SourceJournalLine[] = posted.lines.map((line) => ({
    accountId: line.accountId,
    partyId: line.partyId,
    debit: moneyValue(line.debit),
    credit: moneyValue(line.credit),
    memo: line.memo,
    accountName: line.account.name,
    requiresAuxiliary: line.account.requiresAuxiliary,
  }));
  const noteCurrency = (args.currency || "PYG").trim().toUpperCase() || "PYG";
  const invoiceCurrency = (invoice?.currency || "PYG").trim().toUpperCase() || "PYG";
  const foreignPair = noteCurrency !== "PYG" && invoiceCurrency !== "PYG";
  const amounts = foreignPair
    ? purchaseCreditNoteAmountsInGuaranies(args.amounts, args.exchangeRate)
    : purchaseAmountsInGuaranies(
        args.amounts,
        args.currency,
        args.exchangeRate,
      );
  const built = await buildCauseJournal({
    companyId: args.companyId,
    creditNoteType: args.creditNoteType,
    invoiceLines,
    amounts,
    partyId: args.partyId,
  });
  if ("error" in built || !foreignPair) return built;
  let accountingRate = Number(invoice?.exchangeRate ?? 1);
  if (args.date && invoice) {
    try {
      accountingRate = await invoiceAccountingRate(prisma, invoice.id, accountingRate, new Date(args.date));
    } catch (error) {
      if (error instanceof CurrencyRevaluationError) return { error: error.message };
      throw error;
    }
  }

  const invoiceTotalGs = purchaseCreditNoteTotalInGuaranies(
    args.amounts,
    accountingRate,
  );
  const noteTotalGs = purchaseTotal(amounts);
  if (Math.abs(noteTotalGs - invoiceTotalGs) < 0.009) return built;
  const needsLoss = noteTotalGs > invoiceTotalGs;
  const fxAccount = await prisma.account.findFirst({
    where: {
      companyId: args.companyId,
      active: true,
      OR: needsLoss
        ? [
            { code: "13.04" },
            { name: { equals: "PÉRDIDAS POR DIFERENCIA DE CAMBIO", mode: "insensitive" } },
          ]
        : [
            { code: "08.05" },
            { name: { equals: "GANANCIAS POR DIFERENCIA DE CAMBIO", mode: "insensitive" } },
          ],
    },
    select: { id: true, code: true, requiresAuxiliary: true },
    orderBy: { code: "asc" },
  });
  const preferredCode = needsLoss ? "13.04" : "08.05";
  const account =
    fxAccount?.code === preferredCode
      ? fxAccount
      : (await prisma.account.findFirst({
          where: { companyId: args.companyId, active: true, code: preferredCode },
          select: { id: true, code: true, requiresAuxiliary: true },
        })) || fxAccount;
  return applyCreditNoteExchangeDifference({
    lines: built.lines,
    invoiceTotalGs,
    gainAccountId: needsLoss ? null : account?.id || null,
    lossAccountId: needsLoss ? account?.id || null : null,
    partyId: args.partyId,
    gainRequiresAuxiliary: account?.requiresAuxiliary,
    lossRequiresAuxiliary: account?.requiresAuxiliary,
  });
}

async function buildCauseJournal(args: {
  companyId: string;
  creditNoteType: string;
  invoiceLines: SourceJournalLine[];
  amounts: PurchaseAmounts;
  partyId: string;
}) {
  if (args.creditNoteType === "DESCUENTO") {
    const company = await prisma.company.findFirst({
      where: { id: args.companyId },
      select: {
        purchaseCreditDiscountAccountId: true,
        purchaseCreditDiscountAccount: {
          select: { id: true, active: true, requiresAuxiliary: true, companyId: true },
        },
      },
    });
    const configured = company?.purchaseCreditDiscountAccount;
    const configuredOk =
      Boolean(company?.purchaseCreditDiscountAccountId) &&
      Boolean(configured) &&
      Boolean(configured?.active) &&
      configured?.companyId === args.companyId;
    const account = configuredOk
      ? configured
      : await findDefaultPurchaseCreditDiscountAccount(prisma, args.companyId);
    if (!account) {
      return {
        error:
          "Configurá en Empresa la cuenta de descuento de las notas de crédito de compras.",
      };
    }
    return buildDiscountCreditNoteJournalLines({
      invoiceLines: args.invoiceLines,
      amounts: args.amounts,
      partyId: args.partyId,
      discountAccountId: account.id,
      discountRequiresAuxiliary: account.requiresAuxiliary,
    });
  }
  return buildReturnCreditNoteJournalLines({
    invoiceLines: args.invoiceLines,
    amounts: args.amounts,
    partyId: args.partyId,
  });
}

export async function purchaseHasActiveCreditNotes(purchaseId: string) {
  const notes = await prisma.fiscalVoucher.findMany({
    where: { relatedVoucherId: purchaseId, kind: "PURCHASE_CREDIT_NOTE" },
    include: { journals: { include: { lines: true } } },
  });
  return notes.some((note) => voucherAccountingStatus(note.journals) !== "VOID");
}

export { PURCHASE_HAS_CREDIT_NOTES_MSG };
