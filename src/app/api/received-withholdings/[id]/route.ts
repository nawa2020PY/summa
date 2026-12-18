import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { money } from "@/lib/money";
import { nextJournalNumber, validateJournalLines } from "@/lib/journals";
import {
  applyWithholdingToInvoices,
  postWithholdingTx,
  prepareReceivedWithholding,
  serializeWithholding,
  withholdingBalanceError,
  withholdingInclude,
} from "@/lib/received-withholding-server";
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
  timbrado: z.string().optional(),
  stampType: z.string().optional(),
  dueDate: z.string().nullable().optional(),
  form145: z.string().nullable().optional(),
  number: z.string().min(1).optional(),
  currency: z.string().optional(),
  exchangeRate: z.number().positive().optional(),
  retentionPercent: z.number().positive().optional(),
  invoiceIds: z.array(z.string().min(1)).optional(),
  observation: z.string().nullable().optional(),
  lines: z.array(lineSchema).min(2).optional(),
});

const actionSchema = z.object({
  action: z.enum(["post", "unpost", "void"]),
});

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.fiscalVoucher.findFirst({
    where: {
      id,
      kind: "RECEIVED_WITHHOLDING",
      company: { subscriptionId, active: true },
    },
    include: withholdingInclude,
  });
}

async function authorize() {
  const user = await getSessionUser();
  if (!user) {
    return { error: NextResponse.json({ error: "No autenticado" }, { status: 401 }) };
  }
  if (!hasPermission(user, "libros_iva")) {
    return { error: NextResponse.json({ error: "Sin permiso" }, { status: 403 }) };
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
  if (!row) return NextResponse.json({ error: "Retención no encontrada" }, { status: 404 });
  return NextResponse.json({ withholding: serializeWithholding(row) });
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
  if (!existing) return NextResponse.json({ error: "Retención no encontrada" }, { status: 404 });
  if (voucherAccountingStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      { error: "Solo se puede editar una retención en borrador." },
      { status: 400 },
    );
  }
  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  const d = body.data;
  const prepared = await prepareReceivedWithholding(
    {
      companyId: existing.companyId,
      date: d.date ?? existing.date.toISOString().slice(0, 10),
      partyId: d.partyId ?? existing.partyId ?? "",
      timbrado: d.timbrado ?? existing.timbrado ?? "",
      stampType: d.stampType ?? existing.stampType ?? "AUTOIMPRESO",
      dueDate:
        d.dueDate !== undefined
          ? d.dueDate
          : existing.dueDate
            ? existing.dueDate.toISOString().slice(0, 10)
            : null,
      form145: d.form145 !== undefined ? d.form145 : existing.form145,
      number: d.number ?? existing.number ?? "",
      currency: d.currency ?? existing.currency,
      exchangeRate: d.exchangeRate ?? money(existing.exchangeRate),
      retentionPercent: d.retentionPercent ?? money(existing.retentionPercent),
      invoiceIds:
        d.invoiceIds ?? existing.withholdingApplications.map((a) => a.invoiceId),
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

  if (money(existing.retentionPercent) === 0 && existing.observation?.startsWith("Importado de Marangatu.") &&
      (prepared.currency !== "PYG" || prepared.totals.withheld !== money(existing.withheldAmount))) {
    return NextResponse.json({ error: "El importe calculado debe coincidir con el IVA retenido de la planilla de Marangatu." }, { status: 400 });
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.withholdingApplication.deleteMany({ where: { withholdingId: id } });
    await tx.fiscalVoucher.update({
      where: { id },
      data: {
        date: new Date(d.date ?? existing.date.toISOString().slice(0, 10)),
        partyId: d.partyId ?? existing.partyId,
        timbrado: (d.timbrado ?? existing.timbrado ?? "").trim(),
        stampType: d.stampType ?? existing.stampType,
        dueDate:
          d.dueDate !== undefined
            ? d.dueDate
              ? new Date(d.dueDate)
              : null
            : existing.dueDate,
        form145: d.form145 !== undefined ? d.form145 || "ORIGINAL" : existing.form145,
        number: prepared.number,
        currency: prepared.currency,
        exchangeRate: prepared.exchangeRate,
        retentionPercent: d.retentionPercent ?? money(existing.retentionPercent),
        withheldAmount: prepared.totals.withheld,
        base10: prepared.amounts.base10,
        vat10: prepared.amounts.vat10,
        base5: prepared.amounts.base5,
        vat5: prepared.amounts.vat5,
        exempt: prepared.amounts.exempt,
        total: prepared.amounts.total,
        observation:
          d.observation !== undefined
            ? d.observation?.trim() || null
            : existing.observation,
        proposedJournal: prepared.proposed,
        withholdingApplications: {
          create: prepared.applications.map((a) => ({
            invoiceId: a.invoiceId,
            amount: a.amount,
          })),
        },
      },
    });
    return tx.fiscalVoucher.findUniqueOrThrow({
      where: { id },
      include: withholdingInclude,
    });
  });
  return NextResponse.json({ withholding: serializeWithholding(updated) });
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
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Retención no encontrada" }, { status: 404 });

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
        { error: "Solo se puede aprobar una retención en borrador." },
        { status: 400 },
      );
    }
    const balanceError = await withholdingBalanceError(existing.id);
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
        { error: "Completá el Asiento (al menos 2 líneas) antes de aprobar." },
        { status: 400 },
      );
    }
    const validated = await validateJournalLines(existing.companyId, lines);
    if ("error" in validated && validated.error) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    const number = await nextJournalNumber(existing.companyId);
    await prisma.$transaction(async (tx) => {
      if (journal?.status === "DRAFT") {
        await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
        await tx.journalEntry.delete({ where: { id: journal.id } });
      }
      await postWithholdingTx(tx, {
        withholding: existing,
        lines: lines.map((l) => ({ ...l, partyId: l.partyId ?? null })),
        journalNumber: number,
        userId: user.id,
      });
    });
  } else if (body.data.action === "unpost") {
    if (!journal || journal.status !== "POSTED") {
      return NextResponse.json(
        { error: "Solo se puede desaprobar una retención aprobada." },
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
    await prisma.$transaction(async (tx) => {
      await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
      await tx.journalEntry.delete({ where: { id: journal.id } });
      await tx.fiscalVoucher.update({
        where: { id: existing.id },
        data: { proposedJournal: attachAccountsToProposed(proposed, accounts) },
      });
      await applyWithholdingToInvoices(tx, existing.id, -1);
    });
  } else {
    if (!journal || journal.status !== "POSTED") {
      return NextResponse.json(
        { error: "Solo se puede anular una retención aprobada." },
        { status: 400 },
      );
    }
    await prisma.$transaction(async (tx) => {
      await tx.journalEntry.update({
        where: { id: journal.id },
        data: { status: "VOID" },
      });
      await applyWithholdingToInvoices(tx, existing.id, -1);
    });
  }

  const row = await loadOwned(id, user.subscriptionId);
  return NextResponse.json({ withholding: serializeWithholding(row!) });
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
  if (!existing) return NextResponse.json({ error: "Retención no encontrada" }, { status: 404 });
  if (voucherAccountingStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      { error: "Solo se puede eliminar una retención en borrador." },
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
