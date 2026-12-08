import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";

export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const companyId = request.nextUrl.searchParams.get("companyId");
  const imputable = request.nextUrl.searchParams.get("imputable") === "1";
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });

  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const accounts = await prisma.account.findMany({
    where: {
      companyId,
      active: true,
      ...(imputable ? { type: "IMPUTABLE" } : {}),
    },
    orderBy: { code: "asc" },
  });
  return NextResponse.json({ accounts });
}
