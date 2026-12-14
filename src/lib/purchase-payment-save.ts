import { prisma } from "@/lib/db";
import { money } from "@/lib/money";
import { validateJournalLines } from "@/lib/journals";
import { normalizeInvoiceNumber } from "@/lib/sales";
import {
  buildPaymentJournal,
  resolvePaymentApplications,
  type ResolvedPaymentApplication,
} from "@/lib/purchase-payment-server";
import {
  validatePurchasePaymentInput,
  type PurchasePaymentApplicationInput,
} from "@/lib/purchase-payments";
import {
  attachAccountsToProposed,
  normalizeProposedJournal,
  voucherAccountingStatus,
  type ProposedJournalLine,
} from "@/lib/voucher-journal";

export type PaymentSaveBody = {
  companyId: string;
  date: string;
  partyId: string;
  receiptBookId: string;
  number: string;
  currency: string;
  exchangeRate: number;
  total: number;
  otherInvoicesAmount: number;
  applications: PurchasePaymentApplicationInput[];
  observation: string | null;
  lines?: Array<{
    accountId: string;
    partyId?: string | null;
    debit: number;
    credit: number;
    memo?: string;
  }>;
};

export type PreparedPayment = {
  number: string;
  sequence: number;
  currency: string;
  exchangeRate: number;
  applications: ResolvedPaymentApplication[];
  proposed: ProposedJournalLine[];
};

export async function preparePurchasePayment(
  body: PaymentSaveBody,
  excludeId?: string,
): Promise<{ error: string; status?: number } | PreparedPayment> {
  const currency = (body.currency || "PYG").trim().toUpperCase();
  const exchangeRate = currency === "PYG" ? 1 : body.exchangeRate;
  const invalid = validatePurchasePaymentInput(
    { ...body, currency, exchangeRate },
    { forPost: true },
  );
  if (invalid) return { error: invalid };

  const party = await prisma.party.findFirst({
    where: {
      id: body.partyId,
      companyId: body.companyId,
      active: true,
      kind: { in: ["SUPPLIER", "BOTH"] },
    },
  });
  if (!party) {
    return { error: "El proveedor no pertenece a esta empresa o no está activo." };
  }

  const book = await prisma.receiptBook.findFirst({
    where: {
      id: body.receiptBookId,
      companyId: body.companyId,
      kind: "PAGOS",
      active: true,
    },
  });
  if (!book) return { error: "Seleccioná el talonario del recibo." };

  const number = normalizeInvoiceNumber(body.number);
  if (!number) {
    return { error: "Indicá el número del recibo (establecimiento, punto y número)." };
  }
  const [est, point, seq] = number.split("-");
  if (
    est !== book.establishment.padStart(3, "0") ||
    point !== book.expeditionPoint.padStart(3, "0")
  ) {
    return {
      error: "El establecimiento y el punto del número deben coincidir con el talonario.",
    };
  }
  const sequence = Number(seq);
  if (!(sequence > 0)) return { error: "El número del recibo debe ser mayor a cero." };

  const duplicates = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: body.companyId,
      kind: "PURCHASE_PAYMENT",
      number,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    include: { journals: { select: { status: true } } },
  });
  if (duplicates.some((d) => voucherAccountingStatus(d.journals) !== "VOID")) {
    return { error: "Ya existe un recibo con ese número.", status: 409 };
  }

  const resolved = await resolvePaymentApplications({
    companyId: body.companyId,
    partyId: party.id,
    currency,
    date: body.date,
    applications: body.applications,
  });
  if ("error" in resolved) return { error: resolved.error };

  let journalLines = body.lines?.map((l) => ({
    accountId: l.accountId,
    partyId: l.partyId ?? null,
    debit: l.debit,
    credit: l.credit,
    memo: l.memo || "",
  }));
  if (!journalLines?.length || resolved.applications.some((line) => line.usesRevaluation)) {
    const built = await buildPaymentJournal({
      companyId: body.companyId,
      partyId: party.id,
      currency,
      exchangeRate,
      total: body.total,
      otherInvoicesAmount: body.otherInvoicesAmount,
      applications: resolved.applications,
    });
    if ("error" in built) return { error: built.error };
    if (built.warning) return { error: built.warning };
    if (journalLines?.length) {
      const tracked = new Set(built.lines.filter((line) =>
        line.memo === "CONTRAPARTIDA" || line.memo === "DIFERENCIA_CAMBIO").map(({ accountId }) => accountId));
      const totals = (lines: typeof built.lines) => lines.reduce((map, line) =>
        map.set(line.accountId, (map.get(line.accountId) ?? 0) + line.debit - line.credit), new Map<string, number>());
      const expected = totals(built.lines);
      const actual = totals(journalLines);
      if ([...tracked].some((id) => Math.abs((expected.get(id) ?? 0) - (actual.get(id) ?? 0)) >= 0.01) ||
          journalLines.some((line) => line.memo === "DIFERENCIA_CAMBIO" && !tracked.has(line.accountId))) {
        return { error: "Volvé a calcular el Asiento para aplicar la tasa del revalúo a clientes o proveedores." };
      }
    } else {
      journalLines = built.lines;
    }
  }

  const validated = await validateJournalLines(body.companyId, journalLines);
  if ("error" in validated && validated.error) return { error: validated.error };

  const accountIds = [...new Set(journalLines.map((l) => l.accountId))];
  const accounts = await prisma.account.findMany({
    where: { companyId: body.companyId, id: { in: accountIds } },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
  const proposed = attachAccountsToProposed(
    normalizeProposedJournal(journalLines),
    accounts,
  );
  return {
    number,
    sequence,
    currency,
    exchangeRate: money(exchangeRate),
    applications: resolved.applications,
    proposed,
  };
}
