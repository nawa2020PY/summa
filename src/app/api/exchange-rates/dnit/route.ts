import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { QUOTE_CURRENCIES, type QuoteCurrencyCode } from "@/lib/currencies";
import { fetchDnitRates } from "@/lib/dnit-cotizaciones";

const currencyCodes = QUOTE_CURRENCIES.map((c) => c.code) as [
  QuoteCurrencyCode,
  ...QuoteCurrencyCode[],
];

const querySchema = z.object({
  year: z.coerce.number().int().min(2010).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  currency: z.enum(currencyCodes),
  companyId: z.string().min(1).optional(),
  force: z
    .enum(["0", "1", "true", "false"])
    .optional()
    .transform((v) => v === "1" || v === "true"),
});

/** Lee compra/venta publicadas por la DNIT para un mes/moneda. */
async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "cotizaciones")) {
    return NextResponse.json({ error: "Sin permiso de cotizaciones" }, { status: 403 });
  }

  const parsed = querySchema.safeParse({
    year: request.nextUrl.searchParams.get("year"),
    month: request.nextUrl.searchParams.get("month"),
    currency: request.nextUrl.searchParams.get("currency"),
    companyId: request.nextUrl.searchParams.get("companyId") || undefined,
    force: request.nextUrl.searchParams.get("force") || undefined,
  });
  if (!parsed.success) {
    return NextResponse.json({ error: "Parámetros inválidos (año, mes, moneda)" }, { status: 400 });
  }

  let companyUrl: string | null = null;
  if (parsed.data.companyId) {
    const company = await prisma.company.findFirst({
      where: {
        id: parsed.data.companyId,
        subscriptionId: user.subscriptionId,
        active: true,
      },
      select: { dnitCotizacionesUrl: true },
    });
    if (!company) {
      return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });
    }
    companyUrl = company.dnitCotizacionesUrl;
  }

  try {
    const result = await fetchDnitRates(
      parsed.data.year,
      parsed.data.month,
      parsed.data.currency,
      { force: parsed.data.force, companyUrl },
    );
    if (result.filledDays === 0) {
      return NextResponse.json(
        {
          error: `No hay cotizaciones DNIT publicadas para ${String(parsed.data.month).padStart(2, "0")}/${parsed.data.year} · ${parsed.data.currency}.`,
          result,
        },
        { status: 404 },
      );
    }
    return NextResponse.json({
      message: "Se cargaron las cotizaciones de DNIT disponibles.",
      result,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "No se pudo consultar la DNIT";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}

export const GET = withCompanyAccess(handleGet);
