import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";

const patchSchema = z.object({
  name: z.string().trim().min(1).max(180).optional(),
  requiresAuxiliary: z.boolean().optional(),
  active: z.boolean().optional(),
  originCurrency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  revalueBalance: z.boolean().optional(),
  imputable: z.boolean().optional(),
});

async function handlePatch(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "plan_cuentas")) {
    return NextResponse.json({ error: "Sin permiso de plan de cuentas" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const body = patchSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Account" WHERE id = ${id} FOR UPDATE`;
    const existing = await tx.account.findFirst({
      where: {
        id,
        company: { subscriptionId: user.subscriptionId, active: true },
      },
    });
    if (!existing) return NextResponse.json({ error: "Cuenta no encontrada" }, { status: 404 });
    if (body.data.imputable !== undefined && existing.type === "FORMULADO") {
      return NextResponse.json({ error: "La imputabilidad de un rubro formulado se define en el modelo fiscal." }, { status: 400 });
    }
    const type = body.data.imputable === undefined ? existing.type : body.data.imputable ? "IMPUTABLE" : "MAYORIZADOR";
    if (type === "IMPUTABLE" && existing.type !== type && await tx.account.findFirst({
      where: { companyId: existing.companyId, OR: [{ parentCode: existing.code }, { code: { startsWith: `${existing.code}.` } }] },
      select: { id: true },
    })) {
      return NextResponse.json({ error: "La cuenta tiene subcuentas y debe seguir como mayorizadora." }, { status: 409 });
    }
    const originCurrency = body.data.originCurrency === undefined ? existing.originCurrency : body.data.originCurrency;
    const revalueBalance = body.data.revalueBalance ?? existing.revalueBalance;
    if (type === "IMPUTABLE" && revalueBalance && (!originCurrency || originCurrency === "PYG")) {
      return NextResponse.json({ error: "El revalúo por saldo requiere una cuenta imputable con moneda extranjera." }, { status: 400 });
    }

    const account = await tx.account.update({
      where: { id: existing.id },
      data: {
        type,
        ...(body.data.name !== undefined ? { name: body.data.name } : {}),
        ...(body.data.requiresAuxiliary !== undefined
          ? { requiresAuxiliary: body.data.requiresAuxiliary }
          : {}),
        ...(body.data.active !== undefined ? { active: body.data.active } : {}),
        ...(type === "IMPUTABLE" ? { originCurrency, revalueBalance } : {
          originCurrency: null, revalueBalance: false, requiresAuxiliary: false,
        }),
      },
    });

    return NextResponse.json({ account });
  });
}

export const PATCH = withCompanyAccess(handlePatch);
