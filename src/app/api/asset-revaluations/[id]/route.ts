import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import {
  buildAssetRevaluation,
  lineCreateData,
  serializeRevaluation,
} from "@/lib/asset-revaluation-server";

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.assetRevaluation.findFirst({
    where: { id, company: { subscriptionId, active: true } },
    include: { lines: true },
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
  return NextResponse.json({ revaluation: serializeRevaluation(row) });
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

  const updated = await prisma.$transaction(async (tx) => {
    await tx.assetRevaluationLine.deleteMany({ where: { revaluationId: id } });
    return tx.assetRevaluation.update({
      where: { id },
      data: {
        formNumber: body.data.formNumber?.trim() || existing.formNumber,
        orderNumber,
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        lines: { create: built.lines.map(lineCreateData) },
      },
      include: { lines: true },
    });
  });
  return NextResponse.json({ revaluation: serializeRevaluation(updated) });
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
  await prisma.assetRevaluation.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
