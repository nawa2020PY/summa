import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import {
  REVALUATION_YEAR_MAX,
  REVALUATION_YEAR_MIN,
  validateCoefficient,
  validateRevaluationYear,
} from "@/lib/revaluation-coefficients";

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.revaluationCoefficient.findFirst({
    where: { id, company: { subscriptionId, active: true } },
  });
}

function serializeRow(row: NonNullable<Awaited<ReturnType<typeof loadOwned>>>) {
  return {
    id: row.id,
    companyId: row.companyId,
    year: row.year,
    decemberCoefficient: Number(row.decemberCoefficient),
    juneCoefficient: Number(row.juneCoefficient),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

const updateSchema = z.object({
  year: z.number().int().min(REVALUATION_YEAR_MIN).max(REVALUATION_YEAR_MAX).optional(),
  decemberCoefficient: z.number().positive().optional(),
  juneCoefficient: z.number().positive().optional(),
});

async function handleGet(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "coeficientes_revaluo")) {
    return NextResponse.json({ error: "Sin permiso de coeficientes de revalúo" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const row = await loadOwned(id, user.subscriptionId);
  if (!row) return NextResponse.json({ error: "Coeficiente no encontrado" }, { status: 404 });
  return NextResponse.json({ coefficient: serializeRow(row) });
}

async function handlePatch(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "coeficientes_revaluo")) {
    return NextResponse.json({ error: "Sin permiso de coeficientes de revalúo" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Coeficiente no encontrado" }, { status: 404 });

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const nextYear = body.data.year ?? existing.year;
  const nextDec =
    body.data.decemberCoefficient ?? Number(existing.decemberCoefficient);
  const nextJun = body.data.juneCoefficient ?? Number(existing.juneCoefficient);

  const yearError = validateRevaluationYear(nextYear);
  if (yearError) return NextResponse.json({ error: yearError }, { status: 400 });
  const decError = validateCoefficient(nextDec, "Coeficiente diciembre");
  if (decError) return NextResponse.json({ error: decError }, { status: 400 });
  const junError = validateCoefficient(nextJun, "Coeficiente junio");
  if (junError) return NextResponse.json({ error: junError }, { status: 400 });

  if (nextYear !== existing.year) {
    const clash = await prisma.revaluationCoefficient.findUnique({
      where: {
        companyId_year: { companyId: existing.companyId, year: nextYear },
      },
    });
    if (clash) {
      return NextResponse.json(
        { error: `Ya existe un coeficiente de revalúo para el año ${nextYear}.` },
        { status: 409 },
      );
    }
  }

  const row = await prisma.revaluationCoefficient.update({
    where: { id },
    data: {
      year: nextYear,
      decemberCoefficient: nextDec,
      juneCoefficient: nextJun,
    },
  });

  return NextResponse.json({ coefficient: serializeRow(row) });
}

async function handleDelete(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "coeficientes_revaluo")) {
    return NextResponse.json({ error: "Sin permiso de coeficientes de revalúo" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Coeficiente no encontrado" }, { status: 404 });

  await prisma.revaluationCoefficient.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

export const GET = withCompanyAccess(handleGet);
export const PATCH = withCompanyAccess(handlePatch);
export const DELETE = withCompanyAccess(handleDelete);
