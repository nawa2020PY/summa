import { CurrencyRevaluationError, invoiceAccountingRate } from "@/lib/currency-revaluation-server";
import { prisma } from "@/lib/db";
import { money, roundPyg } from "@/lib/money";
import {
  creditNoteExceedsInvoice,
  type CreditAmountSlice,
  type SourceJournalLine,
} from "@/lib/purchase-credit-notes";
import {
  creditNoteInclude,
  serializeCreditNote,
} from "@/lib/purchase-credit-note-server";
import {
  SALE_HAS_CREDIT_NOTES_MSG,
  applySaleCreditNoteExchangeDifference,
  buildSaleDiscountCreditNoteJournalLines,
  buildSaleReturnCreditNoteJournalLines,
} from "@/lib/sale-credit-notes";
import { findDefaultSaleCreditDiscountAccount } from "@/lib/sale-credit-discount-account";
import { saleAmountsInGuaranies, saleTotal, type SaleAmounts } from "@/lib/sales";
import { voucherAccountingStatus } from "@/lib/voucher-journal";

export { creditNoteInclude, serializeCreditNote, SALE_HAS_CREDIT_NOTES_MSG };

type Amount = { toString(): string } | number;

function sliceOf(row: {
  base10: Amount;
  vat10: Amount;
  base5: Amount;
  vat5: Amount;
  exempt: Amount;
  total: Amount;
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

export async function invoiceMoneyForSaleNote(
  companyId: string,
  relatedVoucherId: string,
): Promise<{
  currency: string;
  exchangeRate: number;
  cash: boolean;
  saleType: string | null;
} | null> {
  const invoice = await prisma.fiscalVoucher.findFirst({
    where: { id: relatedVoucherId, companyId, kind: "SALE" },
    select: { currency: true, exchangeRate: true, cash: true, saleType: true },
  });
  if (!invoice) return null;
  return {
    currency: invoice.currency,
    exchangeRate: money(invoice.exchangeRate),
    cash: invoice.cash,
    saleType: invoice.saleType,
  };
}

export async function validateRelatedSale(args: {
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
      kind: "SALE",
    },
    include: { journals: { include: { lines: true } } },
  });
  if (!invoice) {
    return { error: "La factura de venta indicada no existe en esta empresa." };
  }
  if (voucherAccountingStatus(invoice.journals) !== "POSTED") {
    return {
      error: "La factura de venta debe estar contabilizada para emitir la nota de crédito.",
    };
  }
  if (invoice.partyId !== args.partyId) {
    return { error: "La factura de venta pertenece a otro cliente." };
  }
  if (
    (invoice.currency || "PYG").toUpperCase() !==
    (args.currency || "PYG").toUpperCase()
  ) {
    return {
      error: "La moneda de la nota de crédito debe coincidir con la de la factura de venta.",
    };
  }
  const invoiceDate = invoice.date.toISOString().slice(0, 10);
  if (args.date < invoiceDate) {
    return { error: "La fecha de la nota de crédito no puede ser anterior a la de la factura." };
  }

  const siblings = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: args.companyId,
      kind: "SALE_CREDIT_NOTE",
      relatedVoucherId: invoice.id,
      ...(args.excludeId ? { id: { not: args.excludeId } } : {}),
    },
    include: { journals: { include: { lines: true } } },
  });
  const active = siblings.filter(
    (row) => voucherAccountingStatus(row.journals) !== "VOID",
  );
  if (active.length) {
    return {
      error: "Esta factura de venta ya fue aplicada a otra nota de crédito.",
    };
  }

  const exceed = creditNoteExceedsInvoice({
    invoice: sliceOf(invoice),
    previous: active.map(sliceOf),
    current: args.amounts,
  });
  if (exceed) return { error: exceed };
  return { invoiceId: invoice.id };
}

export async function findExchangeAccount(companyId: string, loss: boolean) {
  const preferredCode = loss ? "13.04" : "08.05";
  const select = { id: true, code: true, requiresAuxiliary: true } as const;
  const byCode = await prisma.account.findFirst({
    where: { companyId, active: true, code: preferredCode },
    select,
  });
  if (byCode) return byCode;
  return prisma.account.findFirst({
    where: {
      companyId,
      active: true,
      name: {
        equals: loss
          ? "PÉRDIDAS POR DIFERENCIA DE CAMBIO"
          : "GANANCIAS POR DIFERENCIA DE CAMBIO",
        mode: "insensitive",
      },
    },
    select,
  });
}

async function buildCauseJournal(args: {
  companyId: string;
  creditNoteType: string;
  invoiceLines: SourceJournalLine[];
  amounts: SaleAmounts;
  partyId: string;
}) {
  if (args.creditNoteType === "DESCUENTO") {
    const company = await prisma.company.findFirst({
      where: { id: args.companyId },
      select: {
        saleCreditDiscountAccountId: true,
        saleCreditDiscountAccount: {
          select: { id: true, active: true, requiresAuxiliary: true, companyId: true },
        },
      },
    });
    const configured = company?.saleCreditDiscountAccount;
    const configuredOk =
      Boolean(company?.saleCreditDiscountAccountId) &&
      Boolean(configured) &&
      Boolean(configured?.active) &&
      configured?.companyId === args.companyId;
    const account = configuredOk
      ? configured
      : await findDefaultSaleCreditDiscountAccount(prisma, args.companyId);
    if (!account) {
      return {
        error:
          "Configurá en Empresa la cuenta de descuento de las notas de crédito de ventas.",
      };
    }
    return buildSaleDiscountCreditNoteJournalLines({
      invoiceLines: args.invoiceLines,
      amounts: args.amounts,
      partyId: args.partyId,
      discountAccountId: account.id,
      discountRequiresAuxiliary: account.requiresAuxiliary,
    });
  }
  return buildSaleReturnCreditNoteJournalLines({
    invoiceLines: args.invoiceLines,
    amounts: args.amounts,
    partyId: args.partyId,
  });
}

export async function buildSaleCreditNoteJournalForCause(args: {
  companyId: string;
  relatedVoucherId: string;
  creditNoteType: string;
  partyId: string;
  amounts: SaleAmounts;
  currency: string;
  exchangeRate: number;
  date?: string;
}): Promise<
  | {
      lines: Array<{
        accountId: string;
        partyId: string | null;
        debit: number;
        credit: number;
        memo: string;
      }>;
    }
  | { error: string }
> {
  const invoice = await prisma.fiscalVoucher.findFirst({
    where: {
      id: args.relatedVoucherId,
      companyId: args.companyId,
      kind: "SALE",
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
    return { error: "La factura de venta no tiene asiento contabilizado para revertir." };
  }
  const invoiceLines: SourceJournalLine[] = posted.lines.map((line) => ({
    accountId: line.accountId,
    partyId: line.partyId,
    debit: money(line.debit),
    credit: money(line.credit),
    memo: line.memo,
    accountName: line.account.name,
    requiresAuxiliary: line.account.requiresAuxiliary,
  }));
  const noteCurrency = (args.currency || "PYG").trim().toUpperCase() || "PYG";
  const invoiceCurrency = (invoice?.currency || "PYG").trim().toUpperCase() || "PYG";
  const foreign = noteCurrency !== "PYG" && invoiceCurrency !== "PYG";
  const amounts = saleAmountsInGuaranies(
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
  if ("error" in built || !foreign) return built;
  let accountingRate = Number(invoice?.exchangeRate ?? 1);
  if (args.date && invoice) {
    try {
      accountingRate = await invoiceAccountingRate(prisma, invoice.id, accountingRate, new Date(args.date));
    } catch (error) {
      if (error instanceof CurrencyRevaluationError) return { error: error.message };
      throw error;
    }
  }


  const invoiceRate = accountingRate;
  if (Math.abs(invoiceRate - money(args.exchangeRate)) < 1e-9) return built;
  const invoiceTotalGs = roundPyg(
    saleTotal(saleAmountsInGuaranies(args.amounts, invoiceCurrency, invoiceRate)),
  );
  const noteTotalGs = saleTotal(amounts);
  if (Math.abs(noteTotalGs - invoiceTotalGs) < 0.009) return built;
  const needsLoss = noteTotalGs < invoiceTotalGs;
  const account = await findExchangeAccount(args.companyId, needsLoss);
  return applySaleCreditNoteExchangeDifference({
    lines: built.lines,
    invoiceTotalGs,
    gainAccountId: needsLoss ? null : account?.id || null,
    lossAccountId: needsLoss ? account?.id || null : null,
    partyId: args.partyId,
    gainRequiresAuxiliary: account?.requiresAuxiliary,
    lossRequiresAuxiliary: account?.requiresAuxiliary,
  });
}

export async function saleHasActiveCreditNotes(saleId: string) {
  const notes = await prisma.fiscalVoucher.findMany({
    where: { relatedVoucherId: saleId, kind: "SALE_CREDIT_NOTE" },
    include: { journals: { include: { lines: true } } },
  });
  return notes.some((note) => voucherAccountingStatus(note.journals) !== "VOID");
}
