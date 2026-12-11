import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";

export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  // Plan completo o catálogo imputable para ventanas de carga (empresa, persona, asientos…).
  if (
    !hasPermission(user, "plan_cuentas") &&
    !hasPermission(user, "asientos") &&
    !hasPermission(user, "libros_iva") &&
    !hasPermission(user, "grupos_bienes") &&
    !hasPermission(user, "empresas") &&
    !hasPermission(user, "personas")
  ) {
    return NextResponse.json({ error: "Sin permiso de plan de cuentas" }, { status: 403 });
  }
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
