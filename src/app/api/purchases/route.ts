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
  PURCHASE_MERCHANDISE_TEMPLATES,
  presetsForMode,
  resolvePresetTemplates,
  type PartyPresetRoleValue,
} from "@/lib/party-presets";
import {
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
  serializeVoucherLines,
} from "@/lib/voucher-journal";
import {
  backfillInvoiceBalances,
  invoiceCreditNotesInclude,
  refreshInvoiceBalance,
  settlementOf,
} from "@/lib/invoice-balance";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

const stampCodes = PURCHASE_STAMP_TYPES.map((t) => t.code) as [string, ...string[]];
const docCodes = PURCHASE_DOCUMENT_TYPES.map((t) => t.code) as [string, ...string[]];
const form120Codes = FORM_120_OPTIONS.map((t) => t.code) as [string, ...string[]];
const form145Codes = FORM_145_OPTIONS.map((t) => t.code) as [string, ...string[]];

function serializePurchase(row: {
  id: string;
  companyId: string;
  kind: string;
  date: Date;
  partyId: string | null;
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
  settledAmount?: { toString(): string } | number | null;
  cash: boolean;
  creditNotes?: Array<{
    total: { toString(): string } | number;
    journals: Array<{ status: string }>;
  }>;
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
      account: { id: string; code: string; name: string; requiresAuxiliary: boolean };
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
    ...settlementFields(row),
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

const purchaseInclude = {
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

const annexSchema = z.object({
  concept: z.string().min(1),
  base10: z.number().nonnegative(),
  base5: z.number().nonnegative(),
  exempt: z.number().nonnegative(),
});

const createSchema = z.object({
  companyId: z.string().min(1),
  date: z.string().min(1),
  partyId: z.string().min(1),
  stampType: z.enum(stampCodes).default("ELECTRONICO"),
  documentType: z.enum(docCodes).default("FACTURA"),
  timbrado: z.string().min(1),
  number: z.string().min(1),
  series: z.string().nullable().optional(),
  cdc: z.string().nullable().optional(),
  currency: z.string().default("PYG"),
  exchangeRate: z.number().positive().default(1),
  form120: z.enum(form120Codes).default("DIRECTO"),
  form145: z.enum(form145Codes).default("ORIGINAL"),
  base10: z.number().nonnegative().default(0),
  vat10: z.number().nonnegative().optional(),
  base5: z.number().nonnegative().default(0),
  vat5: z.number().nonnegative().optional(),
  exempt: z.number().nonnegative().default(0),
  rounding: z.number().default(0),
  cash: z.boolean().default(true),
  dueDate: z.string().nullable().optional(),
  installments: z.number().int().positive().nullable().optional(),
  observation: z.string().nullable().optional(),
  annexF120: z.array(annexSchema).nullable().optional(),
  lines: z.array(lineSchema).min(2).optional(),
  post: z.boolean().optional(),
});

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

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) {
    return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  }
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  await backfillInvoiceBalances(prisma, company.id);
  const rows = await prisma.fiscalVoucher.findMany({
    where: { companyId, kind: "PURCHASE" },
    include: purchaseInclude,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  });

  return NextResponse.json({ purchases: rows.map(serializePurchase) });
}

async function post(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 });
  }

  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const amounts = derivePurchaseAmounts({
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
    documentType: body.data.documentType,
    timbrado: body.data.timbrado.trim(),
    number: number || body.data.number.trim(),
    series: body.data.series?.trim() || null,
    cdc: cdcRaw || null,
    currency: body.data.currency.trim().toUpperCase() || "PYG",
    exchangeRate: body.data.exchangeRate,
    form120: body.data.form120,
    form145: body.data.form145,
    cash: body.data.cash,
    dueDate: body.data.cash ? null : body.data.dueDate || null,
    installments: body.data.cash
      ? null
      : body.data.installments != null
        ? body.data.installments
        : 1,
    observation: body.data.observation?.trim() || null,
    annexF120:
      body.data.form120 === "DISCRIMINADO" ? body.data.annexF120 || [] : null,
    ...amounts,
  };

  const validationError = validatePurchaseInput(input);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const party = await prisma.party.findFirst({
    where: {
      id: input.partyId,
      companyId: company.id,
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

  // En moneda extranjera el asiento se arma siempre en guaraníes
  // con la tasa enviada (la del usuario, no la cotización recuperada).
  if (!journalLines || input.currency !== "PYG") {
    const presets = await resolvePresetsForParty(party.id, company.id, input.cash);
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

  const validated = await validateJournalLines(company.id, journalLines);
  if ("error" in validated && validated.error) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const post = body.data.post === true;
  const total = purchaseTotal(input);

  const result = await prisma.$transaction(async (tx) => {
    const voucher = await tx.fiscalVoucher.create({
      data: {
        companyId: company.id,
        kind: "PURCHASE",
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
          memo: `Compra ${input.number}`.trim(),
          origin: "COMPRAS",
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
      include: purchaseInclude,
    });
  });

  return NextResponse.json({ purchase: serializePurchase(result) });
}

export const POST = withCompanyAccess(withAccountingPeriodError(post));

export const GET = withCompanyAccess(handleGet);
