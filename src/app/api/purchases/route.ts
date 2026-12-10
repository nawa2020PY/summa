import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { money } from "@/lib/money";
import { nextJournalNumber, validateJournalLines } from "@/lib/journals";
import {
  presetsForMode,
  resolvePresetTemplates,
  type PartyPresetRoleValue,
} from "@/lib/party-presets";
import {
  buildPurchaseJournalLines,
  normalizeInvoiceNumber,
  purchaseMode,
  purchaseTotal,
  validatePurchaseInput,
} from "@/lib/purchases";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

function serializePurchase(row: {
  id: string;
  companyId: string;
  kind: string;
  date: Date;
  partyId: string | null;
  timbrado: string | null;
  number: string | null;
  currency: string;
  exchangeRate: { toString(): string } | number;
  base10: { toString(): string } | number;
  vat10: { toString(): string } | number;
  base5: { toString(): string } | number;
  vat5: { toString(): string } | number;
  exempt: { toString(): string } | number;
  total: { toString(): string } | number;
  cash: boolean;
  observation: string | null;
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
  const journal = row.journals[0] || null;
  return {
    id: row.id,
    companyId: row.companyId,
    kind: row.kind,
    date: row.date.toISOString().slice(0, 10),
    partyId: row.partyId,
    party: row.party,
    timbrado: row.timbrado,
    number: row.number,
    currency: row.currency,
    exchangeRate: money(row.exchangeRate),
    base10: money(row.base10),
    vat10: money(row.vat10),
    base5: money(row.base5),
    vat5: money(row.vat5),
    exempt: money(row.exempt),
    total: money(row.total),
    cash: row.cash,
    observation: row.observation,
    createdAt: row.createdAt.toISOString(),
    status: journal?.status || "DRAFT",
    journalId: journal?.id || null,
    journalNumber: journal?.number ?? null,
    lines: (journal?.lines || []).map((l) => ({
      id: l.id,
      accountId: l.accountId,
      partyId: l.partyId,
      debit: money(l.debit),
      credit: money(l.credit),
      memo: l.memo,
      account: l.account,
      party: l.party,
    })),
  };
}

const purchaseInclude = {
  party: true,
  journals: {
    orderBy: { createdAt: "desc" as const },
    take: 1,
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

const createSchema = z.object({
  companyId: z.string().min(1),
  date: z.string().min(1),
  partyId: z.string().min(1),
  timbrado: z.string().min(1),
  number: z.string().min(1),
  currency: z.string().default("PYG"),
  exchangeRate: z.number().positive().default(1),
  base10: z.number().nonnegative().default(0),
  vat10: z.number().nonnegative().default(0),
  base5: z.number().nonnegative().default(0),
  vat5: z.number().nonnegative().default(0),
  exempt: z.number().nonnegative().default(0),
  cash: z.boolean().default(true),
  observation: z.string().nullable().optional(),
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
    }));
  }

  const accounts = await prisma.account.findMany({
    where: { companyId, active: true },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
  return presetsForMode(resolvePresetTemplates(accounts), mode)
    .filter((l) => l.accountId)
    .map((l) => ({
      role: l.role,
      accountId: l.accountId,
      account: accounts.find((a) => a.id === l.accountId) || null,
    }));
}

export async function GET(request: NextRequest) {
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

  const rows = await prisma.fiscalVoucher.findMany({
    where: { companyId, kind: "PURCHASE" },
    include: purchaseInclude,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  });

  return NextResponse.json({ purchases: rows.map(serializePurchase) });
}

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 });
  }

  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const number = normalizeInvoiceNumber(body.data.number);
  const input = {
    date: body.data.date,
    partyId: body.data.partyId,
    timbrado: body.data.timbrado.trim(),
    number: number || body.data.number.trim(),
    currency: body.data.currency.trim().toUpperCase() || "PYG",
    exchangeRate: body.data.exchangeRate,
    base10: body.data.base10,
    vat10: body.data.vat10,
    base5: body.data.base5,
    vat5: body.data.vat5,
    exempt: body.data.exempt,
    cash: body.data.cash,
    observation: body.data.observation?.trim() || null,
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

  const presets = await resolvePresetsForParty(party.id, company.id, input.cash);
  const built = buildPurchaseJournalLines({
    presets,
    amounts: input,
    partyId: party.id,
  });
  if ("error" in built) {
    return NextResponse.json({ error: built.error }, { status: 400 });
  }

  const validated = await validateJournalLines(company.id, built.lines);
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
        timbrado: input.timbrado,
        number: input.number,
        currency: input.currency,
        exchangeRate: input.exchangeRate,
        base10: input.base10,
        vat10: input.vat10,
        base5: input.base5,
        vat5: input.vat5,
        exempt: input.exempt,
        total,
        cash: input.cash,
        observation: input.observation,
      },
    });

    const journalNumber = post ? await nextJournalNumber(company.id) : null;
    await tx.journalEntry.create({
      data: {
        companyId: company.id,
        voucherId: voucher.id,
        date: new Date(input.date),
        memo: `Compra ${input.number}`.trim(),
        origin: "COMPRAS",
        status: post ? "POSTED" : "DRAFT",
        number: journalNumber,
        partyId: party.id,
        authorId: user.id,
        lines: {
          create: built.lines.map((l) => ({
            accountId: l.accountId,
            partyId: l.partyId,
            debit: l.debit,
            credit: l.credit,
            memo: l.memo,
          })),
        },
      },
    });

    return tx.fiscalVoucher.findUniqueOrThrow({
      where: { id: voucher.id },
      include: purchaseInclude,
    });
  });

  return NextResponse.json({ purchase: serializePurchase(result) });
}
