import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { daysInMonth } from "@/lib/currencies";

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.exchangeRatePeriod.findFirst({
    where: { id, company: { subscriptionId, active: true } },
    include: { days: { orderBy: { day: "asc" } } },
  });
}

const daySchema = z.object({
  day: z.number().int().min(1).max(31),
  buy: z.number().nonnegative().nullable().optional(),
  sell: z.number().nonnegative().nullable().optional(),
});

const updateSchema = z.object({
  days: z.array(daySchema).min(1),
});

async function handleGet(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "cotizaciones")) {
    return NextResponse.json({ error: "Sin permiso de cotizaciones" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const period = await loadOwned(id, user.subscriptionId);
  if (!period) return NextResponse.json({ error: "Cotización no encontrada" }, { status: 404 });
  return NextResponse.json({ period });
}

async function handlePatch(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "cotizaciones")) {
    return NextResponse.json({ error: "Sin permiso de cotizaciones" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Cotización no encontrada" }, { status: 404 });

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const maxDay = daysInMonth(existing.year, existing.month);
  for (const d of body.data.days) {
    if (d.day < 1 || d.day > maxDay) {
      return NextResponse.json(
        { error: `Día inválido para ${existing.month}/${existing.year}: ${d.day}` },
        { status: 400 },
      );
    }
  }

  await prisma.$transaction(
    body.data.days.map((d) =>
      prisma.exchangeRateDay.upsert({
        where: { periodId_day: { periodId: id, day: d.day } },
        create: {
          periodId: id,
          day: d.day,
          buy: d.buy ?? null,
          sell: d.sell ?? null,
        },
        update: {
          buy: d.buy ?? null,
          sell: d.sell ?? null,
        },
      }),
    ),
  );

  const period = await loadOwned(id, user.subscriptionId);
  return NextResponse.json({ period });
}

async function handleDelete(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "cotizaciones")) {
    return NextResponse.json({ error: "Sin permiso de cotizaciones" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Cotización no encontrada" }, { status: 404 });

  await prisma.exchangeRatePeriod.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

export const GET = withCompanyAccess(handleGet);
export const PATCH = withCompanyAccess(handlePatch);
export const DELETE = withCompanyAccess(handleDelete);
