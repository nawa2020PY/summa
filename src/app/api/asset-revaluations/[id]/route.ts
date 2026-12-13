import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import {
  buildAssetRevaluation,
  lineCreateData,
  revaluationInclude,
  revaluationStatus,
  serializeRevaluation,
  withRevaluationInputs,
} from "@/lib/asset-revaluation-server";
import { savedRevaluationLines } from "@/lib/asset-revaluation-lines";
import { nextJournalNumber, validateJournalLines } from "@/lib/journals";
import { sumRevaluationLines } from "@/lib/asset-revaluation";

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.assetRevaluation.findFirst({
    where: { id, company: { subscriptionId, active: true } },
    include: revaluationInclude,
  });
}

async function authorize() {
  const user = await getSessionUser();
  if (!user) {
    return { error: NextResponse.json({ error: "No autenticado" }, { status: 401 }) };
  }
  if (!hasPermission(user, "bienes_uso")) {
    return {
      error: NextResponse.json({ error: "Sin permiso de bienes de uso" }, { status: 403 }),
    };
  }
  return { user };
}

const saveSchema = z.object({
  formNumber: z.string().min(1).max(20).optional(),
  orderNumber: z.number().int().positive().optional(),
  startDate: z.string().min(8).optional(),
  endDate: z.string().min(8).optional(),
  lines: z.array(z.record(z.string(), z.unknown())).optional(),
});

export async function GET(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const { id } = await ctx.params;
  const row = await loadOwned(id, auth.user.subscriptionId);
  if (!row) return NextResponse.json({ error: "Cuadro no encontrado" }, { status: 404 });
  return NextResponse.json({
    revaluation: await withRevaluationInputs(serializeRevaluation(row)),
  });
}

export async function PATCH(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const { id } = await ctx.params;
  const existing = await loadOwned(id, auth.user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Cuadro no encontrado" }, { status: 404 });
  if (revaluationStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      { error: "Solo se puede modificar un cuadro en borrador." },
      { status: 400 },
    );
  }
  const body = saveSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const startDate = body.data.startDate || existing.startDate.toISOString().slice(0, 10);
  const endDate = body.data.endDate || existing.endDate.toISOString().slice(0, 10);
  if (endDate < startDate) {
    return NextResponse.json(
      { error: "La fecha final no puede ser anterior a la fecha inicial." },
      { status: 400 },
    );
  }
  const orderNumber = body.data.orderNumber ?? existing.orderNumber;
  const duplicate = await prisma.assetRevaluation.findFirst({
    where: {
      companyId: existing.companyId,
      orderNumber,
      id: { not: existing.id },
    },
  });
  if (duplicate) {
    return NextResponse.json(
      { error: `Ya existe un cuadro con el número de orden ${orderNumber}.` },
      { status: 400 },
    );
  }

  const built = await buildAssetRevaluation({
    companyId: existing.companyId,
    startDate,
    endDate,
    excludeId: existing.id,
  });
  if ("error" in built) {
    return NextResponse.json({ error: built.error }, { status: built.status ?? 400 });
  }

  const edited = savedRevaluationLines(body.data.lines, built.lines);
  if ("error" in edited) {
    return NextResponse.json({ error: edited.error }, { status: 400 });
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.assetRevaluationLine.deleteMany({ where: { revaluationId: id } });
    return tx.assetRevaluation.update({
      where: { id },
      data: {
        formNumber: body.data.formNumber?.trim() || existing.formNumber,
        orderNumber,
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        lines: { create: (edited.lines ?? built.lines).map(lineCreateData) },
      },
      include: revaluationInclude,
    });
  });
  return NextResponse.json({
    revaluation: await withRevaluationInputs(serializeRevaluation(updated)),
  });
}

export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const { id } = await ctx.params;
  const existing = await loadOwned(id, auth.user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Cuadro no encontrado" }, { status: 404 });

  const body = z.object({ action: z.enum(["post", "unpost", "void"]) }).safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Acción inválida" }, { status: 400 });

  const status = revaluationStatus(existing.journals);
  const journal =
    existing.journals.find((item) => item.status === "POSTED" || item.status === "VOID") || null;

  if (body.data.action === "post") {
    if (status !== "DRAFT") {
      return NextResponse.json(
        { error: "Solo se puede contabilizar un cuadro en borrador." },
        { status: 400 },
      );
    }
    const totals = sumRevaluationLines(
      existing.lines.map((line) => ({
        netInitialFiscal: Number(line.netInitialFiscal),
        netInitialAccounting: Number(line.netInitialAccounting),
        revaluedFiscal: Number(line.revaluedFiscal),
        revaluedAccounting: Number(line.revaluedAccounting),
        depreciationFiscal: Number(line.depreciationFiscal),
        depreciationAccounting: Number(line.depreciationAccounting),
        netFinalFiscal: Number(line.netFinalFiscal),
        netFinalAccounting: Number(line.netFinalAccounting),
      })),
    );
    const amount = Math.round(totals.depreciationAccounting);
    if (amount <= 0) {
      return NextResponse.json(
        { error: "El cuadro no tiene depreciación contable para contabilizar." },
        { status: 400 },
      );
    }
    const accounts = await prisma.account.findMany({
      where: {
        companyId: existing.companyId,
        code: { in: ["15.01", "01.02.04.99"] },
        active: true,
      },
    });
    const expense = accounts.find((account) => account.code === "15.01");
    const accumulated = accounts.find((account) => account.code === "01.02.04.99");
    if (!expense || !accumulated) {
      return NextResponse.json(
        {
          error:
            "Faltan las cuentas 15.01 Depreciaciones del ejercicio o 01.02.04.99 (−) Depreciación acumulada.",
        },
        { status: 400 },
      );
    }
    const lines = [
      {
        accountId: expense.id,
        debit: amount,
        credit: 0,
        memo: "Depreciaciones del ejercicio",
      },
      {
        accountId: accumulated.id,
        debit: 0,
        credit: amount,
        memo: "(−) Depreciación acumulada",
      },
    ];
    const validated = await validateJournalLines(existing.companyId, lines);
    if ("error" in validated && validated.error) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    const number = await nextJournalNumber(existing.companyId);
    await prisma.journalEntry.create({
      data: {
        companyId: existing.companyId,
        revaluationId: existing.id,
        date: existing.endDate,
        memo: `Revalúo y depreciación ${existing.formNumber}-${existing.orderNumber}`,
        origin: "REVALUO_DEPRECIACION",
        status: "POSTED",
        number,
        authorId: auth.user.id,
        lines: { create: lines },
      },
    });
  } else if (body.data.action === "unpost") {
    if (!journal || journal.status !== "POSTED") {
      return NextResponse.json(
        { error: "Solo se puede descontabilizar un cuadro contabilizado." },
        { status: 400 },
      );
    }
    await prisma.$transaction(async (tx) => {
      await tx.journalLine.deleteMany({ where: { journalId: journal.id } });
      await tx.journalEntry.delete({ where: { id: journal.id } });
    });
  } else {
    if (!journal || journal.status !== "POSTED") {
      return NextResponse.json(
        { error: "Solo se puede anular un cuadro contabilizado." },
        { status: 400 },
      );
    }
    await prisma.journalEntry.update({
      where: { id: journal.id },
      data: { status: "VOID" },
    });
  }

  const row = await loadOwned(id, auth.user.subscriptionId);
  return NextResponse.json({
    revaluation: await withRevaluationInputs(serializeRevaluation(row!)),
  });
}

export async function DELETE(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const auth = await authorize();
  if ("error" in auth) return auth.error;
  const { id } = await ctx.params;
  const existing = await loadOwned(id, auth.user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Cuadro no encontrado" }, { status: 404 });
  if (revaluationStatus(existing.journals) !== "DRAFT") {
    return NextResponse.json(
      { error: "Solo se puede eliminar un cuadro en borrador." },
      { status: 400 },
    );
  }
  await prisma.assetRevaluation.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
