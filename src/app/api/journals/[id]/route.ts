import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { nextJournalNumber, validateJournalLines } from "@/lib/journals";

const journalInclude = {
  lines: { include: { account: true, party: true } },
  party: true,
  voucher: true,
} as const;

async function loadOwnedJournal(id: string, subscriptionId: string) {
  return prisma.journalEntry.findFirst({
    where: { id, company: { subscriptionId, active: true } },
    include: journalInclude,
  });
}

const lineSchema = z.object({
  accountId: z.string().min(1),
  partyId: z.string().optional().nullable(),
  memo: z.string().optional(),
  debit: z.number().nonnegative(),
  credit: z.number().nonnegative(),
});

const updateSchema = z.object({
  date: z.string().optional(),
  memo: z.string().optional().nullable(),
  kind: z.enum(["NORMAL", "APERTURA", "CIERRE"]).optional(),
  partyId: z.string().optional().nullable(),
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
  if (!hasPermission(user, "asientos")) {
    return NextResponse.json({ error: "Sin permiso de asientos" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const journal = await loadOwnedJournal(id, user.subscriptionId);
  if (!journal) return NextResponse.json({ error: "Asiento no encontrado" }, { status: 404 });
  return NextResponse.json({ journal });
}

async function patch(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "asientos")) {
    return NextResponse.json({ error: "Sin permiso de asientos" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwnedJournal(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Asiento no encontrado" }, { status: 404 });
  if (existing.origin === "REVALUO_MONEDA_EXTRANJERA") {
    return NextResponse.json({ error: "Gestioná este asiento desde el registro de revalúo." }, { status: 409 });
  }
  if (existing.status !== "DRAFT") {
    return NextResponse.json(
      { error: "Solo se puede editar un asiento en borrador. Descontabilizalo primero." },
      { status: 400 },
    );
  }

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  if (body.data.partyId) {
    const party = await prisma.party.findFirst({
      where: {
        id: body.data.partyId,
        companyId: existing.companyId,
        active: true,
      },
    });
    if (!party) {
      return NextResponse.json({ error: "Persona de encabezado inválida" }, { status: 400 });
    }
  }

  if (body.data.lines) {
    const validated = await validateJournalLines(existing.companyId, body.data.lines);
    if ("error" in validated && validated.error) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
  }

  const journal = await prisma.$transaction(async (tx) => {
    if (body.data.lines) {
      await tx.journalLine.deleteMany({ where: { journalId: existing.id } });
      await tx.journalLine.createMany({
        data: body.data.lines.map((l) => ({
          journalId: existing.id,
          accountId: l.accountId,
          partyId: l.partyId || null,
          memo: l.memo || null,
          debit: l.debit,
          credit: l.credit,
        })),
      });
    }
    return tx.journalEntry.update({
      where: { id: existing.id },
      data: {
        ...(body.data.date ? { date: new Date(body.data.date) } : {}),
        ...(body.data.memo !== undefined
          ? { memo: body.data.memo?.trim() || null }
          : {}),
        ...(body.data.kind ? { kind: body.data.kind } : {}),
        ...(body.data.partyId !== undefined
          ? { partyId: body.data.partyId || null }
          : {}),
      },
      include: journalInclude,
    });
  });

  return NextResponse.json({ journal });
}

async function post(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "asientos")) {
    return NextResponse.json({ error: "Sin permiso de asientos" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwnedJournal(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Asiento no encontrado" }, { status: 404 });
  if (existing.origin === "REVALUO_MONEDA_EXTRANJERA") {
    return NextResponse.json({ error: "Gestioná este asiento desde el registro de revalúo." }, { status: 409 });
  }

  const body = actionSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Acción inválida" }, { status: 400 });

  if (body.data.action === "post") {
    if (existing.status !== "DRAFT") {
      return NextResponse.json(
        { error: "Solo se puede contabilizar un asiento en borrador." },
        { status: 400 },
      );
    }
    const lines = existing.lines.map((l) => ({
      accountId: l.accountId,
      partyId: l.partyId,
      debit: Number(l.debit),
      credit: Number(l.credit),
      memo: l.memo || undefined,
    }));
    const validated = await validateJournalLines(existing.companyId, lines);
    if ("error" in validated && validated.error) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    const number = existing.number ?? (await nextJournalNumber(existing.companyId));
    const journal = await prisma.journalEntry.update({
      where: { id: existing.id },
      data: { status: "POSTED", number },
      include: journalInclude,
    });
    return NextResponse.json({ journal });
  }

  if (body.data.action === "unpost") {
    if (existing.status !== "POSTED") {
      return NextResponse.json(
        { error: "Solo se puede descontabilizar un asiento contabilizado." },
        { status: 400 },
      );
    }
    if (existing.voucherId) {
      return NextResponse.json(
        {
          error:
            "Este asiento está vinculado a un comprobante. No se puede descontabilizar desde aquí.",
        },
        { status: 400 },
      );
    }
    const journal = await prisma.journalEntry.update({
      where: { id: existing.id },
      data: { status: "DRAFT" },
      include: journalInclude,
    });
    return NextResponse.json({ journal });
  }

  // void / anular
  if (existing.status !== "POSTED") {
    return NextResponse.json(
      {
        error:
          "Solo se puede anular un asiento contabilizado. Contabilizalo primero o eliminá el borrador.",
      },
      { status: 400 },
    );
  }
  if (existing.voucherId) {
    return NextResponse.json(
      {
        error:
          "Este asiento está vinculado a un comprobante. Primero revertí esa transacción.",
      },
      { status: 400 },
    );
  }
  const journal = await prisma.journalEntry.update({
    where: { id: existing.id },
    data: { status: "VOID" },
    include: journalInclude,
  });
  return NextResponse.json({ journal });
}

export const PATCH = withCompanyAccess(withAccountingPeriodError(patch));
export const POST = withCompanyAccess(withAccountingPeriodError(post));

export const GET = withCompanyAccess(handleGet);
