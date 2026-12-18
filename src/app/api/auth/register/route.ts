import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { hashPassword } from "@/lib/auth";
import { guardMutation } from "@/lib/security";

const schema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(10),
  planCode: z.string().trim().min(1).default("trial"),
});

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;

  const raw = await request.json();
  const body = schema.safeParse({
    ...raw,
    planCode:
      typeof raw?.planCode === "string" && raw.planCode.trim()
        ? raw.planCode.trim().toLowerCase()
        : "trial",
  });
  if (!body.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const email = body.data.email.toLowerCase().trim();
  const [registered, platformAdmin] = await Promise.all([
    prisma.user.findUnique({ where: { email }, select: { id: true } }),
    prisma.platformAdmin.findUnique({ where: { email }, select: { id: true } }),
  ]);
  if (registered || platformAdmin) {
    return NextResponse.json({ error: "El correo ya está registrado" }, { status: 409 });
  }

  const plan = await prisma.plan.findUnique({ where: { code: body.data.planCode } });
  if (!plan?.active) {
    return NextResponse.json({ error: "El plan elegido no está disponible" }, { status: 400 });
  }

  const isTrial = plan.code === "trial";
  const setting = isTrial
    ? await prisma.appSetting.findUnique({ where: { key: "trial_days" } })
    : null;
  const trialDays = Number(setting?.value || plan.trialDays || 14);
  const token = randomBytes(24).toString("hex");

  const subscription = await prisma.subscription.create({
    data: {
      planId: plan.id,
      status: isTrial ? "trial" : "active",
      trialEndsAt: isTrial
        ? new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000)
        : null,
      billingManual: true,
      users: {
        create: {
          email,
          name: body.data.name.trim(),
          passwordHash: await hashPassword(body.data.password),
          kind: "SUBSCRIBER",
          emailConfirmToken: token,
        },
      },
    },
    include: { users: true },
  });

  const user = subscription.users[0];
  const confirmPath = `/confirmar?token=${token}`;

  return NextResponse.json({
    ok: true,
    userId: user.id,
    planCode: plan.code,
    confirmPath,
    message: isTrial
      ? "Cuenta Trial creada. Confirmá el correo con el enlace (en local se muestra aquí; con SMTP irá por email)."
      : `Cuenta creada con el plan ${plan.name}. Confirmá el correo con el enlace (en local se muestra aquí; con SMTP irá por email).`,
  });
}
