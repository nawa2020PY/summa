import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { assertReceiptDoesNotChangeRevaluedCutoff, CurrencyRevaluationError, lockCurrencyRevaluation } from "@/lib/currency-revaluation-server";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { money } from "@/lib/money";
import { nextJournalNumber, validateJournalLines } from "@/lib/journals";
import { bumpReceiptBook } from "@/lib/sale-receipt-server";
import {
  applyReceiptToInvoices,
  paymentBalanceError,
  postPaymentTx,
  receiptInclude,
  serializeReceipt,
} from "@/lib/purchase-payment-server";
import { preparePurchasePayment } from "@/lib/purchase-payment-save";
import {
  attachAccountsToProposed,
  parseProposedJournal,
  proposedFromJournalLines,
  voucherAccountingStatus,
} from "@/lib/voucher-journal";

const lineSchema = z.object({
  accountId: z.string().min(1),
  partyId: z.string().nullable().optional(),
  debit: z.number().nonnegative(),
  credit: z.number().nonnegative(),
  memo: z.string().optional(),
});

const updateSchema = z.object({
  date: z.string().min(1).optional(),
  partyId: z.string().min(1).optional(),
  receiptBookId: z.string().min(1).optional(),
  number: z.string().min(1).optional(),
  currency: z.string().optional(),
  exchangeRate: z.number().positive().optional(),
  total: z.number().positive().optional(),
  otherInvoicesAmount: z.number().nonnegative().optional(),
  applications: z
    .array(z.object({ invoiceId: z.string().min(1), amount: z.number().positive() }))
    .optional(),
  observation: z.string().nullable().optional(),
  lines: z.array(lineSchema).min(2).optional(),
});

const actionSchema = z.object({ action: z.enum(["post", "unpost", "void"]) });

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.fiscalVoucher.findFirst({
    where: {
      id,
      kind: "PURCHASE_PAYMENT",
      company: { subscriptionId, active: true },
    },
    include: receiptInclude,
  });
}

async function authorize() {
  const user = await getSessionUser();
  if (!user) {
    return { error: NextResponse.json({ error: "No autenticado" }, { status: 401 }) };
  }
  if (!hasPermission(user, "libros_iva")) {
    return {
      error: NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 }),
    };
  }
  return { user };
}

async function handleGet(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const { id } = await ctx.params;
  const row = await loadOwned(id, auth.user.subscriptionId);
  if (!row) return NextResponse.json({ error: "Recibo no encontrado" }, { status: 404 });
  return NextResponse.json({ receipt: serializeReceipt(row) });
}

async function patch(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const { id } = await ctx.params;
  const existing = await loadOwned(id, auth.user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Recibo no encontrado" }, { status: 404 });
  if (voucherAccountingStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      { error: "Solo se puede editar un recibo en borrador." },
      { status: 400 },
    );
  }
  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const d = body.data;
  const prepared = await preparePurchasePayment(
    {
      companyId: existing.companyId,
      date: d.date ?? existing.date.toISOString().slice(0, 10),
      partyId: d.partyId ?? existing.partyId ?? "",
      receiptBookId: d.receiptBookId ?? existing.receiptBookId ?? "",
      number: d.number ?? existing.number ?? "",
      currency: d.currency ?? existing.currency,
      exchangeRate: d.exchangeRate ?? money(existing.exchangeRate),
      total: d.total ?? money(existing.total),
      otherInvoicesAmount:
        d.otherInvoicesAmount ?? money(existing.otherInvoicesAmount),
      applications:
        d.applications ??
        existing.receiptApplications.map((a) => ({
          invoiceId: a.invoiceId,
          amount: money(a.amount),
        })),
      observation:
        d.observation !== undefined
          ? d.observation?.trim() || null
          : existing.observation,
      lines: d.lines,
    },
    existing.id,
  );
  if ("error" in prepared) {
    return NextResponse.json(
      { error: prepared.error },
      { status: prepared.status ?? 400 },
    );
  }

  const legacyDraft = existing.journals.find((j) => j.status === "DRAFT");
  const updated = await prisma.$transaction(async (tx) => {
    if (legacyDraft) {
      await tx.journalLine.deleteMany({ where: { journalId: legacyDraft.id } });
      await tx.journalEntry.delete({ where: { id: legacyDraft.id } });
    }
    await tx.receiptApplication.deleteMany({ where: { receiptId: id } });
    const bookId = d.receiptBookId ?? existing.receiptBookId ?? "";
    await tx.fiscalVoucher.update({
      where: { id },
      data: {
        date: new Date(d.date ?? existing.date.toISOString().slice(0, 10)),
        partyId: d.partyId ?? existing.partyId,
        receiptBookId: bookId || null,
        number: prepared.number,
        currency: prepared.currency,
        exchangeRate: prepared.exchangeRate,
        total: d.total ?? money(existing.total),
        otherInvoicesAmount:
          d.otherInvoicesAmount ?? money(existing.otherInvoicesAmount),
        observation:
          d.observation !== undefined
            ? d.observation?.trim() || null
            : existing.observation,
        proposedJournal: prepared.proposed,
        receiptApplications: {
          create: prepared.applications.map((a) => ({
            invoiceId: a.invoiceId,
            amount: a.amount,
            accountingRate: a.invoiceRate,
          })),
        },
      },
    });
    if (bookId) await bumpReceiptBook(tx, bookId, prepared.sequence);
    return tx.fiscalVoucher.findUniqueOrThrow({
      where: { id },
      include: receiptInclude,
    });
  });
  return NextResponse.json({ receipt: serializeReceipt(updated) });
}

async function post(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const { user } = auth;
  const { id } = await ctx.params;
  const existing = await loadOwned(id, auth.user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Recibo no encontrado" }, { status: 404 });

  const body = actionSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Acción inválida" }, { status: 400 });

  const status = voucherAccountingStatus(existing.journals);
  const journal =
    existing.journals.find((j) => j.status === "POSTED" || j.status === "VOID") ||
    existing.journals.find((j) => j.status === "DRAFT") ||
    null;

  if (body.data.action === "post") {
    if (status !== "DRAFT") {
      return NextResponse.json(
        { error: "Solo se puede contabilizar un recibo en borrador." },
        { status: 400 },
      );
    }
    const balanceError = await paymentBalanceError(existing.id);
    if (balanceError) {
      return NextResponse.json({ error: balanceError }, { status: 400 });
    }
    let lines = parseProposedJournal(existing.proposedJournal).map((l) => ({
      accountId: l.accountId,
      partyId: l.partyId,
      debit: l.debit,
      credit: l.credit,
      memo: l.memo || undefined,
    }));
    if (!lines.length && journal?.status === "DRAFT") {
      lines = journal.lines.map((l) => ({
        accountId: l.accountId,
        partyId: l.partyId,
        debit: money(l.debit),
        credit: money(l.credit),
        memo: l.memo || undefined,
      }));
    }
    if (lines.length < 2) {
      return NextResponse.json(
        { error: "Completá el Asiento (al menos 2 líneas) antes de contabilizar." },
        { status: 400 },
      );
    }
    const validated = await validateJournalLines(existing.companyId, lines);
    if ("error" in validated && validated.error) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    const number = await nextJournalNumber(existing.companyId);
    try {
      await prisma.$transaction(async (tx) => {
        if (journal?.status === "DRAFT") {
          await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
          await tx.journalEntry.delete({ where: { id: journal.id } });
        }
        await postPaymentTx(tx, {
          receipt: existing,
          lines: lines.map((l) => ({ ...l, partyId: l.partyId ?? null })),
          journalNumber: number,
          userId: user.id,
        });
      });
    } catch (error) {
      if (error instanceof CurrencyRevaluationError) return NextResponse.json({ error: error.message }, { status: 409 });
      throw error;
    }
  } else if (body.data.action === "unpost") {
    if (!journal || journal.status !== "POSTED") {
      return NextResponse.json(
        { error: "Solo se puede descontabilizar un recibo contabilizado." },
        { status: 400 },
      );
    }
    const proposed = proposedFromJournalLines(journal.lines);
    const accounts = await prisma.account.findMany({
      where: {
        companyId: existing.companyId,
        id: { in: [...new Set(proposed.map((l) => l.accountId))] },
      },
      select: { id: true, code: true, name: true, requiresAuxiliary: true },
    });
    try {
      await prisma.$transaction(async (tx) => {
        await lockCurrencyRevaluation(tx, existing.companyId);
        await assertReceiptDoesNotChangeRevaluedCutoff(tx, existing.id, existing.date);
        await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
        await tx.journalEntry.delete({ where: { id: journal.id } });
        await tx.fiscalVoucher.update({
          where: { id: existing.id },
          data: { proposedJournal: attachAccountsToProposed(proposed, accounts) },
        });
        await applyReceiptToInvoices(tx, existing.id, -1);
      });
    } catch (error) {
      if (error instanceof CurrencyRevaluationError) return NextResponse.json({ error: error.message }, { status: 409 });
      throw error;
    }
  } else {
    if (!journal || journal.status !== "POSTED") {
      return NextResponse.json(
        { error: "Solo se puede anular un recibo contabilizado." },
        { status: 400 },
      );
    }
    try {
      await prisma.$transaction(async (tx) => {
        await lockCurrencyRevaluation(tx, existing.companyId);
        await assertReceiptDoesNotChangeRevaluedCutoff(tx, existing.id, existing.date);
        await tx.journalEntry.update({
          where: { id: journal.id },
          data: { status: "VOID" },
        });
        await applyReceiptToInvoices(tx, existing.id, -1);
      });
    } catch (error) {
      if (error instanceof CurrencyRevaluationError) return NextResponse.json({ error: error.message }, { status: 409 });
      throw error;
    }
  }

  const row = await loadOwned(id, user.subscriptionId);
  return NextResponse.json({ receipt: serializeReceipt(row!) });
}

async function deleteRecord(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const { id } = await ctx.params;
  const existing = await loadOwned(id, auth.user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Recibo no encontrado" }, { status: 404 });
  if (voucherAccountingStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      {
        error:
          "Solo se puede eliminar un recibo en borrador. Anulá el contabilizado si corresponde.",
      },
      { status: 400 },
    );
  }
  await prisma.$transaction(async (tx) => {
    for (const j of existing.journals) {
      await tx.journalLine.deleteMany({ where: { journalId: j.id } });
      await tx.journalEntry.delete({ where: { id: j.id } });
    }
    await tx.fiscalVoucher.delete({ where: { id } });
  });
  return NextResponse.json({ ok: true });
}

export const PATCH = withCompanyAccess(withAccountingPeriodError(patch));
export const POST = withCompanyAccess(withAccountingPeriodError(post));
export const DELETE = withCompanyAccess(withAccountingPeriodError(deleteRecord));

export const GET = withCompanyAccess(handleGet);
