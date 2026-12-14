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
import { nextJournalNumber, validateJournalLines } from "@/lib/journals";
import {
  resolveSalePresetTemplates,
  salePresetsForMode,
  type CompanyPresetRoleValue,
} from "@/lib/company-presets";
import {
  saleHasReceivedWithholding,
} from "@/lib/received-withholding-server";
import { SALE_HAS_WITHHOLDING_MSG } from "@/lib/received-withholdings";
import {
  ANNUL_ONLY_APPROVED_MSG,
  FORM_145_OPTIONS,
  SALE_STAMP_TYPES,
  SALE_TYPES,
  buildSaleJournalLines,
  deriveSaleAmounts,
  normalizeCdc,
  normalizeInvoiceNumber,
  saleAmountsInGuaranies,
  saleMode,
  saleTotal,
  validateSaleInput,
} from "@/lib/sales";
import {
  attachAccountsToProposed,
  normalizeProposedJournal,
  parseProposedJournal,
  proposedFromJournalLines,
  serializeVoucherLines,
  voucherAccountingStatus,
} from "@/lib/voucher-journal";
import { saleStampError } from "@/lib/sale-stamps";
import {
  SALE_HAS_CREDIT_NOTES_MSG,
  saleHasActiveCreditNotes,
} from "@/lib/sale-credit-note-server";
import { SALE_HAS_RECEIPTS_MSG } from "@/lib/sale-receipts";
import { saleHasPostedReceipts } from "@/lib/sale-receipt-server";
import {
  invoiceCreditNotesInclude,
  refreshInvoiceBalance,
  settlementOf,
} from "@/lib/invoice-balance";

const stampCodes = SALE_STAMP_TYPES.map((t) => t.code) as [string, ...string[]];
const saleTypeCodes = SALE_TYPES.map((t) => t.code) as [string, ...string[]];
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

const saleInclude = {
  party: true,
  ...invoiceCreditNotesInclude,
  journals: {
    orderBy: { createdAt: "desc" as const },
    include: journalLinesInclude,
  },
} as const;

function serializeSale(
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
    documentType: row.documentType || "FACTURA",
    saleType: row.saleType || "BIENES_SERVICIOS",
    timbrado: row.timbrado,
    number: row.number,
    series: row.series,
    currency: row.currency,
    exchangeRate: money(row.exchangeRate),
    form145: row.form145,
    base10: money(row.base10),
    vat10: money(row.vat10),
    base5: money(row.base5),
    vat5: money(row.vat5),
    exempt: money(row.exempt),
    rounding: money(row.rounding),
    merchandiseCost: money(row.merchandiseCost),
    total: money(row.total),
    settledAmount: settlementOf(row).settledAmount,
    balance: settlementOf(row).balance,
    balanceAmount: settlementOf(row).balance,
    creditTotal: settlementOf(row).creditTotal,
    cash: row.cash,
    dueDate: row.dueDate ? row.dueDate.toISOString().slice(0, 10) : null,
    installments: row.installments,
    observation: row.observation,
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
      kind: "SALE",
      company: { subscriptionId, active: true },
    },
    include: saleInclude,
  });
}

async function resolvePresetsForCompany(companyId: string, cash: boolean) {
  const mode = saleMode(cash);
  const saved = await prisma.companyPresetLine.findMany({
    where: { companyId, mode },
    include: {
      account: {
        select: { id: true, code: true, name: true, requiresAuxiliary: true },
      },
    },
    orderBy: { sortOrder: "asc" },
  });
  if (saved.length) {
    return saved.map((l) => ({
      role: l.role as CompanyPresetRoleValue,
      accountId: l.accountId,
      account: l.account,
    }));
  }
  const accounts = await prisma.account.findMany({
    where: { companyId, active: true },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
  return salePresetsForMode(resolveSalePresetTemplates(accounts), mode)
    .filter((l) => l.accountId)
    .map((l) => ({
      role: l.role,
      accountId: l.accountId,
      account: accounts.find((a) => a.id === l.accountId) || null,
    }));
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
  stampType: z.enum(stampCodes).optional(),
  saleType: z.enum(saleTypeCodes).optional(),
  timbrado: z.string().min(1).optional(),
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
  merchandiseCost: z.number().nonnegative().optional(),
  cash: z.boolean().optional(),
  dueDate: z.string().nullable().optional(),
  installments: z.number().int().positive().nullable().optional(),
  stampId: z.string().nullable().optional(),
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
  const sale = await loadOwned(id, user.subscriptionId);
  if (!sale) {
    return NextResponse.json({ error: "Venta no encontrada" }, { status: 404 });
  }
  return NextResponse.json({ sale: serializeSale(sale) });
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
    return NextResponse.json({ error: "Venta no encontrada" }, { status: 404 });
  }
  if (voucherAccountingStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      { error: "Solo se puede editar una venta en borrador." },
      { status: 400 },
    );
  }
  const legacyDraftJournal =
    existing.journals.find((j) => j.status === "DRAFT") || null;

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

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
    stampType,
    saleType: body.data.saleType ?? existing.saleType ?? "BIENES_SERVICIOS",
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
    merchandiseCost:
      body.data.merchandiseCost ?? money(existing.merchandiseCost),
    ...amounts,
  };

  const validationError = validateSaleInput(input);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const stampErr = await saleStampError({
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

  let journalLines = body.data.lines?.map((l) => ({
    accountId: l.accountId,
    partyId: l.partyId ?? null,
    debit: l.debit,
    credit: l.credit,
    memo: l.memo || "",
  }));
  if (!journalLines || input.currency !== "PYG") {
    const presets = await resolvePresetsForCompany(
      existing.companyId,
      input.cash,
    );
    const built = buildSaleJournalLines({
      presets,
      amounts: saleAmountsInGuaranies(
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

  const total = saleTotal(input);
  const accountIds = [...new Set(journalLines!.map((l) => l.accountId))];
  const accounts = await prisma.account.findMany({
    where: { companyId: existing.companyId, id: { in: accountIds } },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
  const proposed = attachAccountsToProposed(
    normalizeProposedJournal(journalLines!),
    accounts,
  );

  await prisma.$transaction(async (tx) => {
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
        documentType: "FACTURA",
        saleType: input.saleType,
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
        merchandiseCost: input.merchandiseCost ?? 0,
        total,
        cash: input.cash,
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
        installments: input.cash ? null : input.installments ?? 1,
        observation: input.observation,
        proposedJournal: proposed,
      },
    });
    await refreshInvoiceBalance(tx, id);
  });

  const sale = await loadOwned(id, user.subscriptionId);
  return NextResponse.json({ sale: serializeSale(sale!) });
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
    return NextResponse.json({ error: "Venta no encontrada" }, { status: 404 });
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

  if (body.data.action !== "post" && await hasPostedInvoiceRevaluation(prisma, existing.id)) {
    return NextResponse.json({ error: "La factura está incluida en un revalúo contabilizado. Revisá primero ese registro." }, { status: 409 });
  }

  if (body.data.action === "post") {
    if (status !== "DRAFT") {
      return NextResponse.json(
        { error: "Solo se puede contabilizar una venta en borrador." },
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
          memo: `Venta ${existing.number || ""}`.trim(),
          origin: "VENTAS",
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
    const sale = await loadOwned(id, user.subscriptionId);
    return NextResponse.json({ sale: serializeSale(sale!) });
  }

  if (body.data.action === "unpost") {
    if (await saleHasActiveCreditNotes(existing.id)) {
      return NextResponse.json({ error: SALE_HAS_CREDIT_NOTES_MSG }, { status: 400 });
    }
    if (await saleHasPostedReceipts(existing.id)) {
      return NextResponse.json({ error: SALE_HAS_RECEIPTS_MSG }, { status: 400 });
    }
    if (await saleHasReceivedWithholding(existing.id)) {
      return NextResponse.json({ error: SALE_HAS_WITHHOLDING_MSG }, { status: 400 });
    }
    if (!journal || journal.status !== "POSTED") {
      return NextResponse.json(
        {
          error:
            "Solo se puede descontabilizar una venta contabilizada (aprobada).",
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
    const sale = await loadOwned(id, user.subscriptionId);
    return NextResponse.json({ sale: serializeSale(sale!) });
  }

  if (!journal || journal.status !== "POSTED") {
    return NextResponse.json({ error: ANNUL_ONLY_APPROVED_MSG }, { status: 400 });
  }
  if (await saleHasActiveCreditNotes(existing.id)) {
    return NextResponse.json({ error: SALE_HAS_CREDIT_NOTES_MSG }, { status: 400 });
  }
  if (await saleHasPostedReceipts(existing.id)) {
    return NextResponse.json({ error: SALE_HAS_RECEIPTS_MSG }, { status: 400 });
  }
  if (await saleHasReceivedWithholding(existing.id)) {
    return NextResponse.json({ error: SALE_HAS_WITHHOLDING_MSG }, { status: 400 });
  }
  await prisma.journalEntry.update({
    where: { id: journal.id },
    data: { status: "VOID" },
  });
  const sale = await loadOwned(id, user.subscriptionId);
  return NextResponse.json({ sale: serializeSale(sale!) });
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
    return NextResponse.json({ error: "Venta no encontrada" }, { status: 404 });
  }
  if (voucherAccountingStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      {
        error:
          "Solo se puede eliminar una venta en borrador. Anulá la contabilizada si corresponde.",
      },
      { status: 400 },
    );
  }
  if (await saleHasActiveCreditNotes(existing.id)) {
    return NextResponse.json({ error: SALE_HAS_CREDIT_NOTES_MSG }, { status: 400 });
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
