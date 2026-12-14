import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { parentCodeOf } from "@/lib/account-tree";
import { Prisma } from "@prisma/client";
import { z } from "zod";

const createSchema = z.object({
  companyId: z.string().min(1),
  code: z.string().trim().max(60).regex(/^\d{2}(?:\.\d{2})+$/),
  name: z.string().trim().min(1).max(180),
  imputable: z.boolean(),
  requiresAuxiliary: z.boolean(),
  originCurrency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  revalueBalance: z.boolean(),
});

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "plan_cuentas")) return NextResponse.json({ error: "Sin permiso de plan de cuentas" }, { status: 403 });
  const input = createSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Completá el nombre y un código de subcuenta con grupos de dos dígitos." }, { status: 400 });
  const { companyId, code, name, imputable, requiresAuxiliary, originCurrency, revalueBalance } = input.data;
  if (imputable && revalueBalance && (!originCurrency || originCurrency === "PYG")) {
    return NextResponse.json({ error: "El revalúo por saldo requiere una moneda extranjera." }, { status: 400 });
  }
  const parentCode = parentCodeOf(code)!;
  try {
    const account = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Account" WHERE "companyId" = ${companyId} AND code = ${parentCode} FOR UPDATE`;
      const parent = await tx.account.findFirst({
        where: { companyId, code: parentCode, active: true, type: "MAYORIZADOR",
          company: { subscriptionId: user.subscriptionId, active: true } },
        select: { id: true },
      });
      if (!parent) return null;
      return tx.account.create({ data: {
        companyId, code, name, parentCode, type: imputable ? "IMPUTABLE" : "MAYORIZADOR",
        requiresAuxiliary: imputable && requiresAuxiliary,
        originCurrency: imputable ? originCurrency : null,
        revalueBalance: imputable && revalueBalance,
      } });
    });
    if (!account) return NextResponse.json({ error: "La cuenta padre debe estar activa y ser mayorizadora." }, { status: 409 });
    return NextResponse.json({ account }, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002", "P2034"].includes(error.code)) {
      return NextResponse.json({ error: "El código ya existe o el plan cambió. Verificá los datos y volvé a guardar." }, { status: 409 });
    }
    throw error;
  }
}

async function handleGet(request: NextRequest) {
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

export const POST = withCompanyAccess(handlePost);
export const GET = withCompanyAccess(handleGet);
