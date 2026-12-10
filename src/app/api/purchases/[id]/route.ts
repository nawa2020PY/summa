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
  ANNUL_ONLY_APPROVED_MSG,
  buildPurchaseJournalLines,
  normalizeInvoiceNumber,
  purchaseMode,
  purchaseTotal,
  validatePurchaseInput,
} from "@/lib/purchases";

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

function serializePurchase(
  row: NonNullable<Awaited<ReturnType<typeof loadOwned>>>,
) {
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

const updateSchema = z.object({
  date: z.string().min(1).optional(),
  partyId: z.string().min(1).optional(),
  timbrado: z.string().min(1).optional(),
  number: z.string().min(1).optional(),
  currency: z.string().optional(),
  exchangeRate: z.number().positive().optional(),
  base10: z.number().nonnegative().optional(),
  vat10: z.number().nonnegative().optional(),
  base5: z.number().nonnegative().optional(),
  vat5: z.number().nonnegative().optional(),
  exempt: z.number().nonnegative().optional(),
  cash: z.boolean().optional(),
  observation: z.string().nullable().optional(),
});

const actionSchema = z.object({
  action: z.enum(["post", "void"]),
});

export async function GET(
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

export async function PATCH(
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
  const journal = existing.journals[0];
  if (!journal || journal.status !== "DRAFT") {
    return NextResponse.json(
      { error: "Solo se puede editar una compra en borrador." },
      { status: 400 },
    );
  }

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const numberRaw = body.data.number ?? existing.number ?? "";
  const number = normalizeInvoiceNumber(numberRaw) || numberRaw.trim();
  const input = {
    date: body.data.date ?? existing.date.toISOString().slice(0, 10),
    partyId: body.data.partyId ?? existing.partyId ?? "",
    timbrado: (body.data.timbrado ?? existing.timbrado ?? "").trim(),
    number,
    currency: (body.data.currency ?? existing.currency).trim().toUpperCase(),
    exchangeRate: body.data.exchangeRate ?? money(existing.exchangeRate),
    base10: body.data.base10 ?? money(existing.base10),
    vat10: body.data.vat10 ?? money(existing.vat10),
    base5: body.data.base5 ?? money(existing.base5),
    vat5: body.data.vat5 ?? money(existing.vat5),
    exempt: body.data.exempt ?? money(existing.exempt),
    cash: body.data.cash ?? existing.cash,
    observation:
      body.data.observation !== undefined
        ? body.data.observation?.trim() || null
        : existing.observation,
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

  const presets = await resolvePresetsForParty(
    party.id,
    existing.companyId,
    input.cash,
  );
  const built = buildPurchaseJournalLines({
    presets,
    amounts: input,
    partyId: party.id,
  });
  if ("error" in built) {
    return NextResponse.json({ error: built.error }, { status: 400 });
  }
  const validated = await validateJournalLines(existing.companyId, built.lines);
  if ("error" in validated && validated.error) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const total = purchaseTotal(input);
  const result = await prisma.$transaction(async (tx) => {
    await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
    await tx.journalLine.createMany({
      data: built.lines.map((l) => ({
        journalId: journal.id,
        accountId: l.accountId,
        partyId: l.partyId,
        debit: l.debit,
        credit: l.credit,
        memo: l.memo,
      })),
    });
    await tx.journalEntry.update({
      where: { id: journal.id },
      data: {
        date: new Date(input.date),
        memo: `Compra ${input.number}`.trim(),
        partyId: party.id,
        origin: "COMPRAS",
      },
    });
    return tx.fiscalVoucher.update({
      where: { id },
      data: {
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
      include: purchaseInclude,
    });
  });

  return NextResponse.json({ purchase: serializePurchase(result) });
}

export async function POST(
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
  const journal = existing.journals[0];
  if (!journal) {
    return NextResponse.json(
      { error: "La compra no tiene asiento vinculado." },
      { status: 400 },
    );
  }

  const body = actionSchema.safeParse(await request.json());
  if (!body.success) {
    return NextResponse.json({ error: "Acción inválida" }, { status: 400 });
  }

  if (body.data.action === "post") {
    if (journal.status !== "DRAFT") {
      return NextResponse.json(
        { error: "Solo se puede contabilizar una compra en borrador." },
        { status: 400 },
      );
    }
    const lines = journal.lines.map((l) => ({
      accountId: l.accountId,
      partyId: l.partyId,
      debit: money(l.debit),
      credit: money(l.credit),
      memo: l.memo || undefined,
    }));
    const validated = await validateJournalLines(existing.companyId, lines);
    if ("error" in validated && validated.error) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    const number = journal.number ?? (await nextJournalNumber(existing.companyId));
    await prisma.journalEntry.update({
      where: { id: journal.id },
      data: { status: "POSTED", number },
    });
    const purchase = await loadOwned(id, user.subscriptionId);
    return NextResponse.json({ purchase: serializePurchase(purchase!) });
  }

  // void / anular — solo aprobado (POSTED)
  if (journal.status !== "POSTED") {
    return NextResponse.json({ error: ANNUL_ONLY_APPROVED_MSG }, { status: 400 });
  }
  await prisma.journalEntry.update({
    where: { id: journal.id },
    data: { status: "VOID" },
  });
  const purchase = await loadOwned(id, user.subscriptionId);
  return NextResponse.json({ purchase: serializePurchase(purchase!) });
}

export async function DELETE(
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
  const journal = existing.journals[0];
  if (journal && journal.status !== "DRAFT") {
    return NextResponse.json(
      {
        error:
          "Solo se puede eliminar una compra en borrador. Anulá la contabilizada si corresponde.",
      },
      { status: 400 },
    );
  }

  await prisma.$transaction(async (tx) => {
    if (journal) {
      await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
      await tx.journalEntry.delete({ where: { id: journal.id } });
    }
    await tx.fiscalVoucher.delete({ where: { id } });
  });

  return NextResponse.json({ ok: true });
}
