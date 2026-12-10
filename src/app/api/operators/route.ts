import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser, hashPassword, isSubscriber } from "@/lib/auth";
import { guardMutation } from "@/lib/security";

const PERMISSION_KEYS = [
  "empresas",
  "personas",
  "plan_cuentas",
  "cotizaciones",
  "grupos_bienes",
  "coeficientes_revaluo",
  "bienes_uso",
  "timbrados",
  "asientos",
  "libros_iva",
] as const;

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!isSubscriber(user)) {
    return NextResponse.json({ error: "Solo el suscriptor gestiona operadores" }, { status: 403 });
  }
  const operators = await prisma.user.findMany({
    where: { subscriptionId: user.subscriptionId, kind: "OPERATOR" },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      email: true,
      active: true,
      permissions: true,
      emailConfirmedAt: true,
      createdAt: true,
    },
  });
  return NextResponse.json({ operators, permissionKeys: PERMISSION_KEYS });
}

const schema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(10),
  permissions: z
    .object({
      empresas: z.boolean().optional(),
      personas: z.boolean().optional(),
      plan_cuentas: z.boolean().optional(),
      cotizaciones: z.boolean().optional(),
      grupos_bienes: z.boolean().optional(),
      coeficientes_revaluo: z.boolean().optional(),
      bienes_uso: z.boolean().optional(),
      timbrados: z.boolean().optional(),
      asientos: z.boolean().optional(),
      libros_iva: z.boolean().optional(),
    })
    .default({}),
});

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!isSubscriber(user)) {
    return NextResponse.json({ error: "Solo el suscriptor puede crear operadores" }, { status: 403 });
  }

  const body = schema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const count = await prisma.user.count({
    where: { subscriptionId: user.subscriptionId, active: true },
  });
  if (count >= user.subscription.plan.maxUsers) {
    return NextResponse.json(
      { error: `El plan permite hasta ${user.subscription.plan.maxUsers} usuarios` },
      { status: 400 },
    );
  }

  const email = body.data.email.toLowerCase().trim();
  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) {
    return NextResponse.json({ error: "El correo ya está registrado" }, { status: 409 });
  }

  const permissions = Object.fromEntries(
    PERMISSION_KEYS.map((k) => [k, Boolean(body.data.permissions[k])]),
  );

  const operator = await prisma.user.create({
    data: {
      subscriptionId: user.subscriptionId,
      email,
      name: body.data.name.trim(),
      passwordHash: await hashPassword(body.data.password),
      kind: "OPERATOR",
      permissions,
      emailConfirmedAt: new Date(),
      active: true,
    },
    select: {
      id: true,
      name: true,
      email: true,
      permissions: true,
      active: true,
    },
  });

  return NextResponse.json({ operator });
}
