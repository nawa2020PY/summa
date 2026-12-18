import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { money } from "@/lib/money";
import { validateJournalLines } from "@/lib/journals";
import {
  resolveSalePresetTemplates,
  salePresetsForMode,
  type CompanyPresetRoleValue,
} from "@/lib/company-presets";
import {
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
  serializeVoucherLines,
} from "@/lib/voucher-journal";
import {
  backfillInvoiceBalances,
  invoiceCreditNotesInclude,
  refreshInvoiceBalance,
  settlementOf,
} from "@/lib/invoice-balance";
import { saleStampError } from "@/lib/sale-stamps";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

const stampCodes = SALE_STAMP_TYPES.map((t) => t.code) as [string, ...string[]];
const saleTypeCodes = SALE_TYPES.map((t) => t.code) as [string, ...string[]];
const form145Codes = FORM_145_OPTIONS.map((t) => t.code) as [string, ...string[]];

function serializeSale(row: {
  id: string;
  companyId: string;
  kind: string;
  date: Date;
  partyId: string | null;
  cdc: string | null;
  stampType: string | null;
  documentType: string | null;
  saleType: string | null;
  timbrado: string | null;
  number: string | null;
  series: string | null;
  currency: string;
  exchangeRate: { toString(): string } | number;
  form145: string | null;
  base10: { toString(): string } | number;
  vat10: { toString(): string } | number;
  base5: { toString(): string } | number;
  vat5: { toString(): string } | number;
  exempt: { toString(): string } | number;
  rounding: { toString(): string } | number;
  merchandiseCost: { toString(): string } | number;
  total: { toString(): string } | number;
  settledAmount?: { toString(): string } | number | null;
  cash: boolean;
  creditNotes?: Array<{
    total: { toString(): string } | number;
    journals: Array<{ status: string }>;
  }>;
  dueDate: Date | null;
  installments: number | null;
  observation: string | null;
  proposedJournal?: unknown;
  createdAt: Date;
  party: {
    id: string;
    name: string;
    document: string;
    docType: string;
    kind: string;
  } | null;
  journals: Array<{
    id: string;
    number: number | null;
    status: string;
    origin: string;
    lines: Array<{
      id: string;
      accountId: string;
      partyId: string | null;
      debit: { toString(): string } | number;
      credit: { toString(): string } | number;
      memo: string | null;
      account: {
        id: string;
        code: string;
        name: string;
        requiresAuxiliary: boolean;
      };
      party: { id: string; name: string; document: string } | null;
    }>;
  }>;
}) {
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
    ...settlementFields(row),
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

function settlementFields(row: {
  total: { toString(): string } | number;
  cash: boolean;
  settledAmount?: { toString(): string } | number | null;
  creditNotes?: Array<{
    total: { toString(): string } | number;
    journals: Array<{ status: string }>;
  }>;
}) {
  const settlement = settlementOf(row);
  return {
    settledAmount: settlement.settledAmount,
    balance: settlement.balance,
    balanceAmount: settlement.balance,
    creditTotal: settlement.creditTotal,
  };
}

const saleInclude = {
  party: true,
  ...invoiceCreditNotesInclude,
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

const lineSchema = z.object({
  accountId: z.string().min(1),
  partyId: z.string().nullable().optional(),
  debit: z.number().nonnegative(),
  credit: z.number().nonnegative(),
  memo: z.string().optional(),
});

const createSchema = z.object({
  companyId: z.string().min(1),
  date: z.string().min(1),
  partyId: z.string().min(1),
  stampType: z.enum(stampCodes).default("ELECTRONICO"),
  saleType: z.enum(saleTypeCodes).default("BIENES_SERVICIOS"),
  timbrado: z.string().min(1),
  number: z.string().min(1),
  series: z.string().nullable().optional(),
  cdc: z.string().nullable().optional(),
  currency: z.string().default("PYG"),
  exchangeRate: z.number().positive().default(1),
  form145: z.enum(form145Codes).default("ORIGINAL"),
  base10: z.number().nonnegative().default(0),
  vat10: z.number().nonnegative().optional(),
  base5: z.number().nonnegative().default(0),
  vat5: z.number().nonnegative().optional(),
  exempt: z.number().nonnegative().default(0),
  rounding: z.number().default(0),
  merchandiseCost: z.number().nonnegative().default(0),
  cash: z.boolean().default(true),
  dueDate: z.string().nullable().optional(),
  installments: z.number().int().positive().nullable().optional(),
  stampId: z.string().nullable().optional(),
  observation: z.string().nullable().optional(),
  lines: z.array(lineSchema).min(2).optional(),
  post: z.boolean().optional(),
  marangatuImport: z.boolean().optional(),
});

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

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) {
    return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  }
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) {
    return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });
  }

  await backfillInvoiceBalances(prisma, company.id);
  const rows = await prisma.fiscalVoucher.findMany({
    where: { companyId, kind: "SALE" },
    include: saleInclude,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  });

  return NextResponse.json({ sales: rows.map(serializeSale) });
}

async function post(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
  }

  const body = createSchema.safeParse(await request.json());
  if (!body.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const amounts = deriveSaleAmounts({
    base10: body.data.base10,
    base5: body.data.base5,
    exempt: body.data.exempt,
    rounding: body.data.rounding,
    vat10: body.data.vat10,
    vat5: body.data.vat5,
  });

  const number = normalizeInvoiceNumber(body.data.number);
  const cdcRaw = body.data.cdc ? normalizeCdc(body.data.cdc) : "";
  const input = {
    date: body.data.date,
    partyId: body.data.partyId,
    stampType: body.data.stampType,
    saleType: body.data.saleType,
    timbrado: body.data.timbrado.trim(),
    number: number || body.data.number.trim(),
    series: body.data.series?.trim() || null,
    cdc: cdcRaw || null,
    currency: body.data.currency.trim().toUpperCase() || "PYG",
    exchangeRate: body.data.exchangeRate,
    form145: body.data.form145,
    cash: body.data.cash,
    dueDate: body.data.cash ? null : body.data.dueDate || null,
    installments: body.data.cash ? null : body.data.installments ?? 1,
    observation: body.data.observation?.trim() || null,
    merchandiseCost: body.data.merchandiseCost,
    ...amounts,
  };

  const validationError = validateSaleInput(input);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) {
    return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });
  }

  const stampErr = await saleStampError({
    companyId: company.id,
    stampType: input.stampType,
    timbrado: input.timbrado,
    number: input.number,
    date: input.date,
    stampId: body.data.stampId,
    requireStampRange: body.data.marangatuImport,
  });
  if (stampErr) {
    return NextResponse.json({ error: stampErr }, { status: 400 });
  }

  const party = await prisma.party.findFirst({
    where: {
      id: input.partyId,
      companyId: company.id,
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

  // En moneda extranjera el asiento se arma siempre en guaraníes
  // con la tasa enviada (la del usuario, no la cotización recuperada).
  if (!journalLines || input.currency !== "PYG") {
    const presets = await resolvePresetsForCompany(company.id, input.cash);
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

  const validated = await validateJournalLines(company.id, journalLines);
  if ("error" in validated && validated.error) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const post = body.data.post === true;
  const total = saleTotal(input);

  const result = await prisma.$transaction(async (tx) => {
    if (body.data.marangatuImport) {
      const key = `marangatu-sales:${company.id}`;
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${key}))) AS locked`;
      const duplicate = await tx.fiscalVoucher.findFirst({
        where: { companyId: company.id, kind: "SALE", OR: [
          { timbrado: input.timbrado, number: input.number },
          ...(input.cdc ? [{ cdc: input.cdc }] : []),
        ] },
        select: { id: true },
      });
      if (duplicate) return null;
    }
    const voucher = await tx.fiscalVoucher.create({
      data: {
        companyId: company.id,
        kind: "SALE",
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
      },
    });

    if (post) {
      const last = await tx.journalEntry.findFirst({
        where: { companyId: company.id, number: { not: null } },
        orderBy: { number: "desc" },
      });
      const journalNumber = (last?.number || 0) + 1;
      await tx.journalEntry.create({
        data: {
          companyId: company.id,
          voucherId: voucher.id,
          date: new Date(input.date),
          memo: `Venta ${input.number}`.trim(),
          origin: "VENTAS",
          status: "POSTED",
          number: journalNumber,
          partyId: party.id,
          authorId: user.id,
          lines: {
            create: journalLines!.map((l) => ({
              accountId: l.accountId,
              partyId: l.partyId,
              debit: l.debit,
              credit: l.credit,
              memo: l.memo || null,
            })),
          },
        },
      });
    } else {
      const accountIds = [...new Set(journalLines!.map((l) => l.accountId))];
      const accounts = await tx.account.findMany({
        where: { companyId: company.id, id: { in: accountIds } },
        select: {
          id: true,
          code: true,
          name: true,
          requiresAuxiliary: true,
        },
      });
      const proposed = attachAccountsToProposed(
        normalizeProposedJournal(journalLines!),
        accounts,
      );
      await tx.fiscalVoucher.update({
        where: { id: voucher.id },
        data: { proposedJournal: proposed },
      });
    }

    await refreshInvoiceBalance(tx, voucher.id);
    return tx.fiscalVoucher.findUniqueOrThrow({
      where: { id: voucher.id },
      include: saleInclude,
    });
  });

  if (!result) return NextResponse.json({ error: "La factura ya está registrada." }, { status: 409 });
  return NextResponse.json({ sale: serializeSale(result) });
}

export const POST = withCompanyAccess(withAccountingPeriodError(post));

export const GET = withCompanyAccess(handleGet);
