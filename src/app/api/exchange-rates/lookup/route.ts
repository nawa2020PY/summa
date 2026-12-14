import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { QUOTE_CURRENCIES } from "@/lib/currencies";
import { money } from "@/lib/money";
import {
  parseIsoDate,
  pickNearestExchangeRate,
  type ExchangeRateSide,
} from "@/lib/exchange-rate-lookup";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

const quoteCodes = new Set(QUOTE_CURRENCIES.map((c) => c.code));

/**
 * GET ?companyId=&currency=&date=AAAA-MM-DD&side=buy|sell
 * Devuelve la tasa del día o, si falta, la anterior inmediata con valor.
 */
async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva") && !hasPermission(user, "cotizaciones") && !hasPermission(user, "asientos")) {
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  }

  const companyId = request.nextUrl.searchParams.get("companyId");
  const currency = (request.nextUrl.searchParams.get("currency") || "")
    .trim()
    .toUpperCase();
  const date = request.nextUrl.searchParams.get("date") || "";
  const sideRaw = (request.nextUrl.searchParams.get("side") || "").trim();
  const side = sideRaw as ExchangeRateSide;

  if (!companyId) {
    return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  }
  if (!quoteCodes.has(currency as (typeof QUOTE_CURRENCIES)[number]["code"])) {
    return NextResponse.json(
      { error: "Moneda sin cotización (usá USD, EUR, BRL o ARS)." },
      { status: 400 },
    );
  }
  const asOf = parseIsoDate(date);
  if (!asOf) {
    return NextResponse.json(
      { error: "Fecha inválida (AAAA-MM-DD)." },
      { status: 400 },
    );
  }
  if (side !== "buy" && side !== "sell") {
    return NextResponse.json(
      { error: "side debe ser buy (compra) o sell (venta)." },
      { status: 400 },
    );
  }

  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) {
    return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });
  }

  const periods = await prisma.exchangeRatePeriod.findMany({
    where: {
      companyId: company.id,
      currency,
      OR: [
        { year: { lt: asOf.year } },
        { year: asOf.year, month: { lte: asOf.month } },
      ],
    },
    include: {
      days: {
        where:
          side === "buy"
            ? { buy: { not: null } }
            : { sell: { not: null } },
        select: { day: true, buy: true, sell: true },
      },
    },
    orderBy: [{ year: "desc" }, { month: "desc" }],
  });

  const candidates = periods.flatMap((p) =>
    p.days.map((d) => ({
      year: p.year,
      month: p.month,
      day: d.day,
      buy: d.buy == null ? null : money(d.buy),
      sell: d.sell == null ? null : money(d.sell),
    })),
  );

  const picked = pickNearestExchangeRate(candidates, asOf, side);
  if (!picked) {
    return NextResponse.json({
      rate: null,
      fallback: false,
      asOfDate: null,
      side,
      currency,
      error: `No hay tasa de ${side === "buy" ? "compra" : "venta"} para ${currency} hasta ${date}.`,
    });
  }

  return NextResponse.json({
    rate: picked.rate,
    fallback: picked.fallback,
    asOfDate: picked.asOfDate,
    side,
    currency,
    error: null,
  });
}

export const GET = withCompanyAccess(handleGet);
