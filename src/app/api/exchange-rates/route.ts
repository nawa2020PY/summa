import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { QUOTE_CURRENCIES, daysInMonth } from "@/lib/currencies";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

const currencyCodes = QUOTE_CURRENCIES.map((c) => c.code) as [string, ...string[]];

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "cotizaciones")) {
    return NextResponse.json({ error: "Sin permiso de cotizaciones" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const periods = await prisma.exchangeRatePeriod.findMany({
    where: { companyId },
    orderBy: [{ year: "desc" }, { month: "desc" }, { currency: "asc" }],
    include: {
      days: {
        where: {
          OR: [{ buy: { not: null } }, { sell: { not: null } }],
        },
        select: { id: true },
      },
    },
  });

  return NextResponse.json({
    periods: periods.map((p) => ({
      id: p.id,
      year: p.year,
      month: p.month,
      currency: p.currency,
      filledDays: p.days.length,
      dayCount: daysInMonth(p.year, p.month),
      updatedAt: p.updatedAt,
    })),
  });
}

const createSchema = z.object({
  companyId: z.string().min(1),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  currency: z.enum(currencyCodes),
});

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "cotizaciones")) {
    return NextResponse.json({ error: "Sin permiso de cotizaciones" }, { status: 403 });
  }

  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const existing = await prisma.exchangeRatePeriod.findUnique({
    where: {
      companyId_year_month_currency: {
        companyId: company.id,
        year: body.data.year,
        month: body.data.month,
        currency: body.data.currency,
      },
    },
  });
  if (existing) {
    return NextResponse.json(
      { error: "Ya existe una cotización para ese mes, año y moneda." },
      { status: 409 },
    );
  }

  const n = daysInMonth(body.data.year, body.data.month);
  const period = await prisma.exchangeRatePeriod.create({
    data: {
      companyId: company.id,
      year: body.data.year,
      month: body.data.month,
      currency: body.data.currency,
      days: {
        create: Array.from({ length: n }, (_, i) => ({
          day: i + 1,
        })),
      },
    },
    include: { days: { orderBy: { day: "asc" } } },
  });

  return NextResponse.json({ period });
}

export const GET = withCompanyAccess(handleGet);
export const POST = withCompanyAccess(handlePost);
