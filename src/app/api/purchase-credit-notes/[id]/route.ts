import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { hasPostedInvoiceRevaluation } from "@/lib/currency-revaluation-server";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { money } from "@/lib/money";
import { refreshInvoiceBalance } from "@/lib/invoice-balance";
import { nextJournalNumber, validateJournalLines } from "@/lib/journals";
import {
  FORM_120_OPTIONS,
  FORM_145_OPTIONS,
  PURCHASE_STAMP_TYPES,
  derivePurchaseAmounts,
  normalizeCdc,
  normalizeInvoiceNumber,
  purchaseAmountsInGuaranies,
  purchaseTotal,
} from "@/lib/purchases";
import {
  ANNUL_ONLY_APPROVED_MSG,
  PURCHASE_CREDIT_NOTE_TYPES,
  buildPurchaseCreditNoteJournalLines,
  stampRequiresDueDate,
  validatePurchaseCreditNoteInput,
  type AnnexF120Line,
} from "@/lib/purchase-credit-notes";
import {
  creditNoteInclude,
  buildCreditNoteJournalForCause,
  invoiceMoneyForNote,
  serializeCreditNote,
  validateRelatedPurchase,
} from "@/lib/purchase-credit-note-server";
import {
  attachAccountsToProposed,
  normalizeProposedJournal,
  parseProposedJournal,
  proposedFromJournalLines,
  voucherAccountingStatus,
} from "@/lib/voucher-journal";

const stampCodes = PURCHASE_STAMP_TYPES.map((t) => t.code) as [string, ...string[]];
const form120Codes = FORM_120_OPTIONS.map((t) => t.code) as [string, ...string[]];
const form145Codes = FORM_145_OPTIONS.map((t) => t.code) as [string, ...string[]];
const creditNoteTypeCodes = PURCHASE_CREDIT_NOTE_TYPES.map((t) => t.code) as [
  string,
  ...string[],
];

const journalLinesInclude = {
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
} as const;

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.fiscalVoucher.findFirst({
    where: {
      id,
      kind: "PURCHASE_CREDIT_NOTE",
      company: { subscriptionId, active: true },
    },
    include: creditNoteInclude,
  });
}

const lineSchema = z.object({
  accountId: z.string().min(1),
  partyId: z.string().nullable().optional(),
  debit: z.number().nonnegative(),
  credit: z.number().nonnegative(),
  memo: z.string().optional(),
});

const annexSchema = z.object({
  concept: z.string().min(1),
  base10: z.number().nonnegative(),
  base5: z.number().nonnegative(),
  exempt: z.number().nonnegative(),
});

const updateSchema = z.object({
  date: z.string().min(1).optional(),
  partyId: z.string().min(1).optional(),
  relatedVoucherId: z.string().min(1).optional(),
  creditNoteType: z.enum(creditNoteTypeCodes).optional(),
  stampType: z.enum(stampCodes).optional(),
  timbrado: z.string().min(1).optional(),
  number: z.string().min(1).optional(),
  series: z.string().nullable().optional(),
  cdc: z.string().nullable().optional(),
  currency: z.string().optional(),
  exchangeRate: z.number().positive().optional(),
  form120: z.enum(form120Codes).optional(),
  form145: z.enum(form145Codes).optional(),
  base10: z.number().nonnegative().optional(),
  vat10: z.number().nonnegative().optional(),
  base5: z.number().nonnegative().optional(),
  vat5: z.number().nonnegative().optional(),
  exempt: z.number().nonnegative().optional(),
  rounding: z.number().optional(),
  cash: z.boolean().optional(),
  dueDate: z.string().nullable().optional(),
  installments: z.number().int().positive().nullable().optional(),
  observation: z.string().nullable().optional(),
  annexF120: z.array(annexSchema).nullable().optional(),
  lines: z.array(lineSchema).min(2).optional(),
});

const actionSchema = z.object({
  action: z.enum(["post", "unpost", "void"]),
});

async function handleGet(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const note = await loadOwned(id, user.subscriptionId);
  if (!note) {
    return NextResponse.json({ error: "Nota de crédito no encontrada" }, { status: 404 });
  }
  return NextResponse.json({ creditNote: serializeCreditNote(note) });
}

async function patch(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) {
    return NextResponse.json({ error: "Nota de crédito no encontrada" }, { status: 404 });
  }
  if (voucherAccountingStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      { error: "Solo se puede editar una nota de crédito en borrador." },
      { status: 400 },
    );
  }
  const legacyDraftJournal =
    existing.journals.find((j) => j.status === "DRAFT") || null;

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const amounts = derivePurchaseAmounts({
    base10: body.data.base10 ?? money(existing.base10),
    base5: body.data.base5 ?? money(existing.base5),
    exempt: body.data.exempt ?? money(existing.exempt),
    rounding: body.data.rounding ?? money(existing.rounding),
    vat10: body.data.vat10 ?? money(existing.vat10),
    vat5: body.data.vat5 ?? money(existing.vat5),
  });

  const numberRaw = body.data.number ?? existing.number ?? "";
  const number = normalizeInvoiceNumber(numberRaw) || numberRaw.trim();
  const stampType = body.data.stampType ?? existing.stampType ?? "ELECTRONICO";
  const form120 = body.data.form120 ?? existing.form120 ?? "DIRECTO";
  const cdcSource = body.data.cdc !== undefined ? body.data.cdc : existing.cdc;
  const cdc = cdcSource ? normalizeCdc(cdcSource) || null : null;

  const input = {
    date: body.data.date ?? existing.date.toISOString().slice(0, 10),
    partyId: body.data.partyId ?? existing.partyId ?? "",
    relatedVoucherId: body.data.relatedVoucherId ?? existing.relatedVoucherId ?? "",
    creditNoteType:
      body.data.creditNoteType ?? existing.creditNoteType ?? "DEVOLUCION",
    stampType,
    documentType: "NOTA_CREDITO",
    timbrado: (body.data.timbrado ?? existing.timbrado ?? "").trim(),
    number,
    series:
      body.data.series !== undefined
        ? body.data.series?.trim() || null
        : existing.series,
    cdc,
    currency: (body.data.currency ?? existing.currency).trim().toUpperCase(),
    exchangeRate: body.data.exchangeRate ?? money(existing.exchangeRate),
    form120,
    form145: body.data.form145 ?? existing.form145 ?? "ORIGINAL",
    cash: body.data.cash ?? existing.cash,
    dueDate: (() => {
      if (!stampRequiresDueDate(stampType)) return null;
      if (body.data.dueDate !== undefined) return body.data.dueDate || null;
      return existing.dueDate ? existing.dueDate.toISOString().slice(0, 10) : null;
    })(),
    installments: (() => {
      const cash = body.data.cash ?? existing.cash;
      if (cash) return null;
      if (body.data.installments !== undefined) return body.data.installments ?? 1;
      return existing.installments ?? 1;
    })(),
    observation:
      body.data.observation !== undefined
        ? body.data.observation?.trim() || null
        : existing.observation,
    annexF120:
      form120 === "DISCRIMINADO"
        ? body.data.annexF120 !== undefined
          ? body.data.annexF120
          : ((existing.annexF120 as AnnexF120Line[] | null) || [])
        : null,
    ...amounts,
  };

  const validationError = validatePurchaseCreditNoteInput(input);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const invoiceMoney = await invoiceMoneyForNote(
    existing.companyId,
    input.relatedVoucherId,
  );
  if (invoiceMoney) {
    input.cash = invoiceMoney.cash;
  }

  const party = await prisma.party.findFirst({
    where: {
      id: input.partyId,
      companyId: existing.companyId,
      active: true,
      kind: { in: ["SUPPLIER", "BOTH"] },
    },
  });
  if (!party) {
    return NextResponse.json(
      { error: "El proveedor no pertenece a esta empresa o no está activo." },
      { status: 400 },
    );
  }

  const total = purchaseTotal(input);
  const related = await validateRelatedPurchase({
    companyId: existing.companyId,
    relatedVoucherId: input.relatedVoucherId,
    partyId: party.id,
    currency: input.currency,
    date: input.date,
    amounts: { ...amounts, total },
    excludeId: existing.id,
  });
  if ("error" in related) {
    return NextResponse.json({ error: related.error }, { status: 400 });
  }

  const duplicate = await prisma.fiscalVoucher.findFirst({
    where: {
      companyId: existing.companyId,
      kind: "PURCHASE_CREDIT_NOTE",
      partyId: party.id,
      timbrado: input.timbrado,
      number: input.number,
      id: { not: existing.id },
    },
    include: { journals: { include: { lines: true } } },
  });
  if (duplicate && voucherAccountingStatus(duplicate.journals) !== "VOID") {
    return NextResponse.json(
      { error: "Ya existe una nota de crédito con ese timbrado y número para este proveedor." },
      { status: 409 },
    );
  }

  let journalLines = body.data.lines?.map((l) => ({
    accountId: l.accountId,
    partyId: l.partyId ?? null,
    debit: l.debit,
    credit: l.credit,
    memo: l.memo || "",
  }));

  if (!journalLines || input.currency !== "PYG") {
    const built = await buildCreditNoteJournalForCause({
      companyId: existing.companyId,
      relatedVoucherId: related.invoiceId,
      creditNoteType: input.creditNoteType,
      partyId: party.id,
      amounts: input,
      currency: input.currency,
      date: input.date,
      exchangeRate: input.exchangeRate,
    });
    if ("error" in built) {
      return NextResponse.json({ error: built.error }, { status: 400 });
    }
    journalLines = built.lines;
  }

  const validated = await validateJournalLines(existing.companyId, journalLines);
  if ("error" in validated && validated.error) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const accountIds = [...new Set(journalLines!.map((l) => l.accountId))];
  const accounts = await prisma.account.findMany({
    where: { companyId: existing.companyId, id: { in: accountIds } },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
  const proposed = attachAccountsToProposed(
    normalizeProposedJournal(journalLines!),
    accounts,
  );

  const result = await prisma.$transaction(async (tx) => {
    if (legacyDraftJournal) {
      await tx.journalLine.deleteMany({ where: { journalId: legacyDraftJournal.id } });
      await tx.journalEntry.delete({ where: { id: legacyDraftJournal.id } });
    }
    return tx.fiscalVoucher.update({
      where: { id },
      data: {
        date: new Date(input.date),
        partyId: party.id,
        relatedVoucherId: related.invoiceId,
        creditNoteType: input.creditNoteType,
        cdc: input.cdc,
        stampType: input.stampType,
        documentType: "NOTA_CREDITO",
        timbrado: input.timbrado,
        number: input.number,
        series: input.series,
        currency: input.currency,
        exchangeRate: input.exchangeRate,
        form120: input.form120,
        form145: input.form145,
        base10: input.base10,
        vat10: input.vat10,
        base5: input.base5,
        vat5: input.vat5,
        exempt: input.exempt,
        rounding: input.rounding ?? 0,
        total,
        cash: input.cash,
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
        installments: input.cash ? null : input.installments ?? 1,
        observation: input.observation,
        annexF120: input.annexF120 ?? undefined,
        proposedJournal: proposed,
      },
      include: creditNoteInclude,
    });
  });

  if (existing.relatedVoucherId) {
    await refreshInvoiceBalance(prisma, existing.relatedVoucherId);
  }
  if (related.invoiceId && related.invoiceId !== existing.relatedVoucherId) {
    await refreshInvoiceBalance(prisma, related.invoiceId);
  }

  return NextResponse.json({ creditNote: serializeCreditNote(result) });
}

async function post(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) {
    return NextResponse.json({ error: "Nota de crédito no encontrada" }, { status: 404 });
  }
  const voucherJournals = await prisma.journalEntry.findMany({
    where: { voucherId: existing.id },
    orderBy: { createdAt: "desc" },
    include: journalLinesInclude,
  });
  const status = voucherAccountingStatus(voucherJournals);
  const journal =
    voucherJournals.find((j) => j.status === "POSTED" || j.status === "VOID") ||
    voucherJournals.find((j) => j.status === "DRAFT") ||
    null;

  const body = actionSchema.safeParse(await request.json());
  if (!body.success) {
    return NextResponse.json({ error: "Acción inválida" }, { status: 400 });
  }

  if (body.data.action === "post") {
    if (status !== "DRAFT") {
      return NextResponse.json(
        { error: "Solo se puede contabilizar una nota de crédito en borrador." },
        { status: 400 },
      );
    }
    const related = await validateRelatedPurchase({
      companyId: existing.companyId,
      relatedVoucherId: existing.relatedVoucherId || "",
      partyId: existing.partyId || "",
      currency: existing.currency,
      date: existing.date.toISOString().slice(0, 10),
      amounts: {
        base10: money(existing.base10),
        vat10: money(existing.vat10),
        base5: money(existing.base5),
        vat5: money(existing.vat5),
        exempt: money(existing.exempt),
        total: money(existing.total),
      },
      excludeId: existing.id,
    });
    if ("error" in related) {
      return NextResponse.json({ error: related.error }, { status: 400 });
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
    if (existing.currency !== "PYG" && existing.relatedVoucherId &&
        await hasPostedInvoiceRevaluation(prisma, existing.relatedVoucherId)) {
      const built = await buildCreditNoteJournalForCause({
        companyId: existing.companyId,
        relatedVoucherId: existing.relatedVoucherId,
        creditNoteType: existing.creditNoteType || "DEVOLUCION",
        partyId: existing.partyId || "",
        amounts: {
          base10: money(existing.base10), vat10: money(existing.vat10), base5: money(existing.base5),
          vat5: money(existing.vat5), exempt: money(existing.exempt),
          rounding: money(existing.rounding),
        },
        currency: existing.currency,
        exchangeRate: money(existing.exchangeRate),
        date: existing.date.toISOString().slice(0, 10),
      });
      if ("error" in built) return NextResponse.json({ error: built.error }, { status: 409 });
      lines = built.lines;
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

    await prisma.$transaction(async (tx) => {
      if (journal?.status === "DRAFT") {
        await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
        await tx.journalEntry.delete({ where: { id: journal.id } });
      }
      await tx.journalEntry.create({
        data: {
          companyId: existing.companyId,
          voucherId: existing.id,
          date: existing.date,
          memo: `NC compra ${existing.number || ""}`.trim(),
          origin: "NC_COMPRAS",
          status: "POSTED",
          number,
          partyId: existing.partyId,
          authorId: user.id,
          lines: {
            create: lines.map((l) => ({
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
        where: { id: existing.id },
        data: { proposedJournal: Prisma.DbNull },
      });
    });

    if (existing.relatedVoucherId) {
      await refreshInvoiceBalance(prisma, existing.relatedVoucherId);
    }
    const note = await loadOwned(id, user.subscriptionId);
    return NextResponse.json({ creditNote: serializeCreditNote(note!) });
  }

  if (body.data.action === "unpost") {
    if (!journal || journal.status !== "POSTED") {
      return NextResponse.json(
        {
          error:
            "Solo se puede descontabilizar una nota de crédito contabilizada (aprobada).",
        },
        { status: 400 },
      );
    }
    const proposed = proposedFromJournalLines(journal.lines);
    const accountIds = [...new Set(proposed.map((l) => l.accountId))];
    const accounts = await prisma.account.findMany({
      where: { companyId: existing.companyId, id: { in: accountIds } },
      select: { id: true, code: true, name: true, requiresAuxiliary: true },
    });
    const proposedWithAcc = attachAccountsToProposed(proposed, accounts);

    await prisma.$transaction(async (tx) => {
      await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
      await tx.journalEntry.delete({ where: { id: journal.id } });
      await tx.fiscalVoucher.update({
        where: { id: existing.id },
        data: { proposedJournal: proposedWithAcc },
      });
    });
    if (existing.relatedVoucherId) {
      await refreshInvoiceBalance(prisma, existing.relatedVoucherId);
    }
    const note = await loadOwned(id, user.subscriptionId);
    return NextResponse.json({ creditNote: serializeCreditNote(note!) });
  }

  if (!journal || journal.status !== "POSTED") {
    return NextResponse.json({ error: ANNUL_ONLY_APPROVED_MSG }, { status: 400 });
  }
  await prisma.journalEntry.update({
    where: { id: journal.id },
    data: { status: "VOID" },
  });
  if (existing.relatedVoucherId) {
    await refreshInvoiceBalance(prisma, existing.relatedVoucherId);
  }
  const note = await loadOwned(id, user.subscriptionId);
  return NextResponse.json({ creditNote: serializeCreditNote(note!) });
}

async function deleteRecord(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) {
    return NextResponse.json({ error: "Nota de crédito no encontrada" }, { status: 404 });
  }
  if (voucherAccountingStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      {
        error:
          "Solo se puede eliminar una nota de crédito en borrador. Anulá la contabilizada si corresponde.",
      },
      { status: 400 },
    );
  }

  await prisma.$transaction(async (tx) => {
    for (const journal of existing.journals) {
      await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
      await tx.journalEntry.delete({ where: { id: journal.id } });
    }
    await tx.fiscalVoucher.delete({ where: { id } });
    if (existing.relatedVoucherId) {
      await refreshInvoiceBalance(tx, existing.relatedVoucherId);
    }
  });

  return NextResponse.json({ ok: true });
}

export const PATCH = withCompanyAccess(withAccountingPeriodError(patch));
export const POST = withCompanyAccess(withAccountingPeriodError(post));
export const DELETE = withCompanyAccess(withAccountingPeriodError(deleteRecord));

export const GET = withCompanyAccess(handleGet);
