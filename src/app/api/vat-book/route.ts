import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { money } from "@/lib/money";
import { hasPermission } from "@/lib/permissions";

export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de libros IVA" }, { status: 403 });
  }

  const companyId = request.nextUrl.searchParams.get("companyId");
  const section = request.nextUrl.searchParams.get("section"); // compras | ventas
  const desde = request.nextUrl.searchParams.get("desde");
  const hasta = request.nextUrl.searchParams.get("hasta");
  if (!companyId || !section || !desde || !hasta) {
    return NextResponse.json({ error: "Parámetros incompletos" }, { status: 400 });
  }

  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const kinds =
    section === "compras"
      ? (["PURCHASE", "PURCHASE_CREDIT_NOTE"] as const)
      : (["SALE", "SALE_CREDIT_NOTE"] as const);

  const rows = await prisma.fiscalVoucher.findMany({
    where: {
      companyId,
      kind: { in: [...kinds] },
      date: { gte: new Date(desde), lte: new Date(hasta) },
      // Solo comprobantes contabilizados (excluye borrador y anulado).
      journals: { some: { status: "POSTED" } },
    },
    include: { party: true },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });

  const records = rows.map((r) => {
    const sign =
      r.kind === "PURCHASE_CREDIT_NOTE" || r.kind === "SALE_CREDIT_NOTE" ? -1 : 1;
    return {
      id: r.id,
      date: r.date,
      kind: r.kind,
      timbrado: r.timbrado,
      number: r.number,
      document: r.party?.document || null,
      partyName: r.party?.name || null,
      base10: money(r.base10) * sign,
      vat10: money(r.vat10) * sign,
      base5: money(r.base5) * sign,
      vat5: money(r.vat5) * sign,
      exempt: money(r.exempt) * sign,
      total: money(r.total) * sign,
      currency: r.currency,
    };
  });

  const totals = records.reduce(
    (acc, r) => {
      acc.base10 += r.base10;
      acc.vat10 += r.vat10;
      acc.base5 += r.base5;
      acc.vat5 += r.vat5;
      acc.exempt += r.exempt;
      acc.total += r.total;
      return acc;
    },
    { base10: 0, vat10: 0, base5: 0, vat5: 0, exempt: 0, total: 0 },
  );

  return NextResponse.json({
    company: company.legalName,
    section,
    desde,
    hasta,
    records,
    totals,
  });
}
