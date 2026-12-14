import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { hasPostedInvoiceRevaluation } from "@/lib/currency-revaluation-server";
import { NextRequest, NextResponse } from "next/server";
import { PURCHASE_HAS_PAYMENTS_MSG } from "@/lib/purchase-payments";
import { purchaseHasIssuedWithholding } from "@/lib/issued-withholding-server";
import { PURCHASE_HAS_WITHHOLDING_MSG } from "@/lib/issued-withholdings";
import { purchaseHasPostedPayments } from "@/lib/purchase-payment-server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { money } from "@/lib/money";
import { nextJournalNumber, validateJournalLines } from "@/lib/journals";
import {
  PURCHASE_MERCHANDISE_TEMPLATES,
  presetsForMode,
  resolvePresetTemplates,
  type PartyPresetRoleValue,
} from "@/lib/party-presets";
import {
  ANNUL_ONLY_APPROVED_MSG,
  FORM_120_OPTIONS,
  FORM_145_OPTIONS,
  PURCHASE_DOCUMENT_TYPES,
  PURCHASE_STAMP_TYPES,
  buildPurchaseJournalLines,
  derivePurchaseAmounts,
  normalizeCdc,
  normalizeInvoiceNumber,
  purchaseAmountsInGuaranies,
  purchaseMode,
  purchaseTotal,
  validatePurchaseInput,
  type AnnexF120Line,
} from "@/lib/purchases";
import {
  attachAccountsToProposed,
  normalizeProposedJournal,
  parseProposedJournal,
  proposedFromJournalLines,
  serializeVoucherLines,
  voucherAccountingStatus,
} from "@/lib/voucher-journal";
import {
  PURCHASE_HAS_CREDIT_NOTES_MSG,
  purchaseHasActiveCreditNotes,
} from "@/lib/purchase-credit-note-server";
import {
  invoiceCreditNotesInclude,
  refreshInvoiceBalance,
  settlementOf,
} from "@/lib/invoice-balance";

const stampCodes = PURCHASE_STAMP_TYPES.map((t) => t.code) as [string, ...string[]];
const docCodes = PURCHASE_DOCUMENT_TYPES.map((t) => t.code) as [string, ...string[]];
const form120Codes = FORM_120_OPTIONS.map((t) => t.code) as [string, ...string[]];
const form145Codes = FORM_145_OPTIONS.map((t) => t.code) as [string, ...string[]];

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

const purchaseInclude = {
  party: true,
  ...invoiceCreditNotesInclude,
  journals: {
    orderBy: { createdAt: "desc" as const },
    include: journalLinesInclude,
  },
} as const;

function serializePurchase(
  row: NonNullable<Awaited<ReturnType<typeof loadOwned>>>,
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
    settledAmount: settlementOf(row).settledAmount,
    balance: settlementOf(row).balance,
    balanceAmount: settlementOf(row).balance,
    creditTotal: settlementOf(row).creditTotal,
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

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.fiscalVoucher.findFirst({
    where: {
      id,
      kind: "PURCHASE",
      company: { subscriptionId, active: true },
    },
    include: purchaseInclude,
  });
}

async function resolvePresetsForParty(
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
  stampType: z.enum(stampCodes).optional(),
  documentType: z.enum(docCodes).optional(),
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
  const purchase = await loadOwned(id, user.subscriptionId);
  if (!purchase) {
    return NextResponse.json({ error: "Compra no encontrada" }, { status: 404 });
  }
  return NextResponse.json({ purchase: serializePurchase(purchase) });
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
    return NextResponse.json({ error: "Compra no encontrada" }, { status: 404 });
  }
  if (voucherAccountingStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      { error: "Solo se puede editar una compra en borrador." },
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
  const cdcSource =
    body.data.cdc !== undefined ? body.data.cdc : existing.cdc;
  const cdc = cdcSource ? normalizeCdc(cdcSource) || null : null;

  const input = {
    date: body.data.date ?? existing.date.toISOString().slice(0, 10),
    partyId: body.data.partyId ?? existing.partyId ?? "",
    stampType,
    documentType: body.data.documentType ?? existing.documentType ?? "FACTURA",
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
      const cash = body.data.cash ?? existing.cash;
      if (cash) return null;
      if (body.data.dueDate !== undefined) return body.data.dueDate || null;
      return existing.dueDate
        ? existing.dueDate.toISOString().slice(0, 10)
        : null;
    })(),
    installments: (() => {
      const cash = body.data.cash ?? existing.cash;
      if (cash) return null;
      if (body.data.installments !== undefined) {
        return body.data.installments ?? 1;
      }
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

  const validationError = validatePurchaseInput(input);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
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

  let journalLines = body.data.lines?.map((l) => ({
    accountId: l.accountId,
    partyId: l.partyId ?? null,
    debit: l.debit,
    credit: l.credit,
    memo: l.memo || "",
  }));

  if (!journalLines || input.currency !== "PYG") {
    const presets = await resolvePresetsForParty(
      party.id,
      existing.companyId,
      input.cash,
    );
    const built = buildPurchaseJournalLines({
      presets,
      amounts: purchaseAmountsInGuaranies(
        input,
        input.currency,
        input.exchangeRate,
      ),
      partyId: party.id,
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

  const total = purchaseTotal(input);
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
    // Migrar / limpiar asiento DRAFT legado: el borrador no lleva JournalEntry.
    if (legacyDraftJournal) {
      await tx.journalLine.deleteMany({
        where: { journalId: legacyDraftJournal.id },
      });
      await tx.journalEntry.delete({ where: { id: legacyDraftJournal.id } });
    }
    await tx.fiscalVoucher.update({
      where: { id },
      data: {
        date: new Date(input.date),
        partyId: party.id,
        cdc: input.cdc,
        stampType: input.stampType,
        documentType: input.documentType,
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
    });
    await refreshInvoiceBalance(tx, id);
    return tx.fiscalVoucher.findUniqueOrThrow({
      where: { id },
      include: purchaseInclude,
    });
  });

  return NextResponse.json({ purchase: serializePurchase(result) });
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
    return NextResponse.json({ error: "Compra no encontrada" }, { status: 404 });
  }
  // Cargar asientos del comprobante sin depender de un take:1 en el include.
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

  if (body.data.action !== "post" && await hasPostedInvoiceRevaluation(prisma, existing.id)) {
    return NextResponse.json({ error: "La factura está incluida en un revalúo contabilizado. Revisá primero ese registro." }, { status: 409 });
  }

  if (body.data.action === "post") {
    if (status !== "DRAFT") {
      return NextResponse.json(
        { error: "Solo se puede contabilizar una compra en borrador." },
        { status: 400 },
      );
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
          memo: `Compra ${existing.number || ""}`.trim(),
          origin: "COMPRAS",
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

    await refreshInvoiceBalance(prisma, id);
    const purchase = await loadOwned(id, user.subscriptionId);
    return NextResponse.json({ purchase: serializePurchase(purchase!) });
  }

  if (body.data.action === "unpost") {
    if (await purchaseHasActiveCreditNotes(existing.id)) {
      return NextResponse.json({ error: PURCHASE_HAS_CREDIT_NOTES_MSG }, { status: 400 });
    }
    if (await purchaseHasPostedPayments(existing.id)) {
      return NextResponse.json({ error: PURCHASE_HAS_PAYMENTS_MSG }, { status: 400 });
    }
    if (await purchaseHasIssuedWithholding(existing.id)) {
      return NextResponse.json({ error: PURCHASE_HAS_WITHHOLDING_MSG }, { status: 400 });
    }
    if (!journal || journal.status !== "POSTED") {
      return NextResponse.json(
        {
          error:
            "Solo se puede descontabilizar una compra contabilizada (aprobada).",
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
    const purchase = await loadOwned(id, user.subscriptionId);
    return NextResponse.json({ purchase: serializePurchase(purchase!) });
  }

  if (!journal || journal.status !== "POSTED") {
    return NextResponse.json({ error: ANNUL_ONLY_APPROVED_MSG }, { status: 400 });
  }
  if (await purchaseHasActiveCreditNotes(existing.id)) {
    return NextResponse.json({ error: PURCHASE_HAS_CREDIT_NOTES_MSG }, { status: 400 });
  }
  if (await purchaseHasPostedPayments(existing.id)) {
    return NextResponse.json({ error: PURCHASE_HAS_PAYMENTS_MSG }, { status: 400 });
  }
  if (await purchaseHasIssuedWithholding(existing.id)) {
    return NextResponse.json({ error: PURCHASE_HAS_WITHHOLDING_MSG }, { status: 400 });
  }
  await prisma.journalEntry.update({
    where: { id: journal.id },
    data: { status: "VOID" },
  });
  const purchase = await loadOwned(id, user.subscriptionId);
  return NextResponse.json({ purchase: serializePurchase(purchase!) });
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
    return NextResponse.json({ error: "Compra no encontrada" }, { status: 404 });
  }
  if (voucherAccountingStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      {
        error:
          "Solo se puede eliminar una compra en borrador. Anulá la contabilizada si corresponde.",
      },
      { status: 400 },
    );
  }
  if (await purchaseHasActiveCreditNotes(existing.id)) {
    return NextResponse.json({ error: PURCHASE_HAS_CREDIT_NOTES_MSG }, { status: 400 });
  }

  await prisma.$transaction(async (tx) => {
    for (const journal of existing.journals) {
      await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
      await tx.journalEntry.delete({ where: { id: journal.id } });
    }
    await tx.fiscalVoucher.delete({ where: { id } });
  });

  return NextResponse.json({ ok: true });
}

export const PATCH = withCompanyAccess(withAccountingPeriodError(patch));
export const POST = withCompanyAccess(withAccountingPeriodError(post));
export const DELETE = withCompanyAccess(withAccountingPeriodError(deleteRecord));

export const GET = withCompanyAccess(handleGet);
