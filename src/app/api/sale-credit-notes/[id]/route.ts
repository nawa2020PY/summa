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
  FORM_145_OPTIONS,
  deriveSaleAmounts,
  normalizeCdc,
  normalizeInvoiceNumber,
  saleTotal,
} from "@/lib/sales";
import {
  ANNUL_ONLY_APPROVED_MSG,
  SALE_CREDIT_NOTE_STAMP_TYPES,
  SALE_CREDIT_NOTE_TYPES,
  validateSaleCreditNoteInput,
} from "@/lib/sale-credit-notes";
import {
  buildSaleCreditNoteJournalForCause,
  creditNoteInclude,
  invoiceMoneyForSaleNote,
  serializeCreditNote,
  validateRelatedSale,
} from "@/lib/sale-credit-note-server";
import { saleCreditNoteStampError } from "@/lib/sale-stamps";
import {
  attachAccountsToProposed,
  normalizeProposedJournal,
  parseProposedJournal,
  proposedFromJournalLines,
  voucherAccountingStatus,
} from "@/lib/voucher-journal";

const stampCodes = SALE_CREDIT_NOTE_STAMP_TYPES.map((t) => t.code) as [
  string,
  ...string[],
];
const form145Codes = FORM_145_OPTIONS.map((t) => t.code) as [string, ...string[]];
const creditNoteTypeCodes = SALE_CREDIT_NOTE_TYPES.map((t) => t.code) as [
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
      kind: "SALE_CREDIT_NOTE",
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

const updateSchema = z.object({
  date: z.string().min(1).optional(),
  partyId: z.string().min(1).optional(),
  relatedVoucherId: z.string().min(1).optional(),
  creditNoteType: z.enum(creditNoteTypeCodes).optional(),
  stampType: z.enum(stampCodes).optional(),
  timbrado: z.string().min(1).optional(),
  stampId: z.string().nullable().optional(),
  number: z.string().min(1).optional(),
  series: z.string().nullable().optional(),
  cdc: z.string().nullable().optional(),
  currency: z.string().optional(),
  exchangeRate: z.number().positive().optional(),
  form145: z.enum(form145Codes).optional(),
  base10: z.number().nonnegative().optional(),
  vat10: z.number().nonnegative().optional(),
  base5: z.number().nonnegative().optional(),
  vat5: z.number().nonnegative().optional(),
  exempt: z.number().nonnegative().optional(),
  rounding: z.number().optional(),
  observation: z.string().nullable().optional(),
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
    return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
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
    return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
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

  const amounts = deriveSaleAmounts({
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
  const cdcSource = body.data.cdc !== undefined ? body.data.cdc : existing.cdc;
  const cdc = cdcSource ? normalizeCdc(cdcSource) || null : null;

  const input = {
    date: body.data.date ?? existing.date.toISOString().slice(0, 10),
    partyId: body.data.partyId ?? existing.partyId ?? "",
    relatedVoucherId: body.data.relatedVoucherId ?? existing.relatedVoucherId ?? "",
    creditNoteType:
      body.data.creditNoteType ?? existing.creditNoteType ?? "DEVOLUCION",
    stampType,
    timbrado: (body.data.timbrado ?? existing.timbrado ?? "").trim(),
    number,
    series:
      body.data.series !== undefined
        ? body.data.series?.trim() || null
        : existing.series,
    cdc,
    currency: (body.data.currency ?? existing.currency).trim().toUpperCase(),
    exchangeRate: body.data.exchangeRate ?? money(existing.exchangeRate),
    form145: body.data.form145 ?? existing.form145 ?? "ORIGINAL",
    observation:
      body.data.observation !== undefined
        ? body.data.observation?.trim() || null
        : existing.observation,
    ...amounts,
  };

  const validationError = validateSaleCreditNoteInput(input);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const stampErr = await saleCreditNoteStampError({
    companyId: existing.companyId,
    stampType: input.stampType,
    timbrado: input.timbrado,
    number: input.number,
    date: input.date,
    stampId: body.data.stampId,
  });
  if (stampErr) {
    return NextResponse.json({ error: stampErr }, { status: 400 });
  }

  const invoiceMoney = await invoiceMoneyForSaleNote(
    existing.companyId,
    input.relatedVoucherId,
  );
  const cash = invoiceMoney?.cash ?? existing.cash;

  const party = await prisma.party.findFirst({
    where: {
      id: input.partyId,
      companyId: existing.companyId,
      active: true,
      kind: { in: ["CUSTOMER", "BOTH"] },
    },
  });
  if (!party) {
    return NextResponse.json(
      { error: "El cliente no pertenece a esta empresa o no está activo." },
      { status: 400 },
    );
  }

  const total = saleTotal(input);
  const related = await validateRelatedSale({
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
      kind: "SALE_CREDIT_NOTE",
      timbrado: input.timbrado,
      number: input.number,
      id: { not: existing.id },
    },
    include: { journals: { include: { lines: true } } },
  });
  if (duplicate && voucherAccountingStatus(duplicate.journals) !== "VOID") {
    return NextResponse.json(
      { error: "Ya existe una nota de crédito con ese timbrado y número." },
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
    const built = await buildSaleCreditNoteJournalForCause({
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
        saleType: invoiceMoney?.saleType ?? existing.saleType,
        timbrado: input.timbrado,
        number: input.number,
        series: input.series,
        currency: input.currency,
        exchangeRate: input.exchangeRate,
        form145: input.form145,
        base10: input.base10,
        vat10: input.vat10,
        base5: input.base5,
        vat5: input.vat5,
        exempt: input.exempt,
        rounding: input.rounding ?? 0,
        total,
        cash,
        observation: input.observation,
        proposedJournal: proposed,
      },
      include: creditNoteInclude,
    });
  });

  if (existing.relatedVoucherId) {
    await refreshInvoiceBalance(prisma, existing.relatedVoucherId);
  }
  if (related.invoiceId !== existing.relatedVoucherId) {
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
    return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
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
    const related = await validateRelatedSale({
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
      const built = await buildSaleCreditNoteJournalForCause({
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
          memo: `NC venta ${existing.number || ""}`.trim(),
          origin: "NC_VENTAS",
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
    return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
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
