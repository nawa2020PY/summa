import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";

const patchSchema = z.object({
  requiresAuxiliary: z.boolean().optional(),
  active: z.boolean().optional(),
  originCurrency: z.string().regex(/^[A-Z]{3}$/).nullable().optional(),
  revalueBalance: z.boolean().optional(),
});

export async function PATCH(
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

  const existing = await prisma.account.findFirst({
    where: {
      id,
      company: { subscriptionId: user.subscriptionId, active: true },
    },
  });
  if (!existing) return NextResponse.json({ error: "Cuenta no encontrada" }, { status: 404 });
  const originCurrency = body.data.originCurrency === undefined ? existing.originCurrency : body.data.originCurrency;
  const revalueBalance = body.data.revalueBalance ?? existing.revalueBalance;
  if (((originCurrency || revalueBalance) && existing.type !== "IMPUTABLE") ||
      (revalueBalance && (!originCurrency || originCurrency === "PYG"))) {
    return NextResponse.json({ error: "El revalúo por saldo requiere una cuenta imputable con moneda extranjera." }, { status: 400 });
  }

  const account = await prisma.account.update({
    where: { id: existing.id },
    data: {
      ...(body.data.requiresAuxiliary !== undefined
        ? { requiresAuxiliary: body.data.requiresAuxiliary }
        : {}),
      ...(body.data.active !== undefined ? { active: body.data.active } : {}),
      originCurrency,
      revalueBalance,
    },
  });

  return NextResponse.json({ account });
}
