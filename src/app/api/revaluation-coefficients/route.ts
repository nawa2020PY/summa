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

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

function serializeRow(row: {
  id: string;
  companyId: string;
  year: number;
  decemberCoefficient: unknown;
  juneCoefficient: unknown;
  createdAt: Date;
  updatedAt: Date;
}) {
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

const createSchema = z.object({
  companyId: z.string().min(1),
  year: z.number().int().min(REVALUATION_YEAR_MIN).max(REVALUATION_YEAR_MAX),
  decemberCoefficient: z.number().positive(),
  juneCoefficient: z.number().positive(),
});

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "coeficientes_revaluo")) {
    return NextResponse.json({ error: "Sin permiso de coeficientes de revalúo" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const rows = await prisma.revaluationCoefficient.findMany({
    where: { companyId },
    orderBy: [{ year: "desc" }],
  });

  return NextResponse.json({ coefficients: rows.map(serializeRow) });
}

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "coeficientes_revaluo")) {
    return NextResponse.json({ error: "Sin permiso de coeficientes de revalúo" }, { status: 403 });
  }

  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const yearError = validateRevaluationYear(body.data.year);
  if (yearError) return NextResponse.json({ error: yearError }, { status: 400 });
  const decError = validateCoefficient(body.data.decemberCoefficient, "Coeficiente diciembre");
  if (decError) return NextResponse.json({ error: decError }, { status: 400 });
  const junError = validateCoefficient(body.data.juneCoefficient, "Coeficiente junio");
  if (junError) return NextResponse.json({ error: junError }, { status: 400 });

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const exists = await prisma.revaluationCoefficient.findUnique({
    where: {
      companyId_year: { companyId: company.id, year: body.data.year },
    },
  });
  if (exists) {
    return NextResponse.json(
      { error: `Ya existe un coeficiente de revalúo para el año ${body.data.year}.` },
      { status: 409 },
    );
  }

  const row = await prisma.revaluationCoefficient.create({
    data: {
      companyId: company.id,
      year: body.data.year,
      decemberCoefficient: body.data.decemberCoefficient,
      juneCoefficient: body.data.juneCoefficient,
    },
  });

  return NextResponse.json({ coefficient: serializeRow(row) });
}

export const GET = withCompanyAccess(handleGet);
export const POST = withCompanyAccess(handlePost);
