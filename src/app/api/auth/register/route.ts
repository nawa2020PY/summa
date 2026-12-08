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
  // Autoregistro solo Trial; planes pagos se asignan manualmente después.
  planCode: z.literal("trial").default("trial"),
});

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;

  const raw = await request.json();
  // Ignorar cualquier planCode distinto de trial enviado por el cliente.
  const body = schema.safeParse({ ...raw, planCode: "trial" });
  if (!body.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const email = body.data.email.toLowerCase().trim();
  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) {
    return NextResponse.json({ error: "El correo ya está registrado" }, { status: 409 });
  }

  const plan = await prisma.plan.findUnique({ where: { code: "trial" } });
  if (!plan?.active) {
    return NextResponse.json({ error: "Plan Trial no disponible" }, { status: 400 });
  }

  const setting = await prisma.appSetting.findUnique({ where: { key: "trial_days" } });
  const trialDays = Number(setting?.value || plan.trialDays || 14);
  const token = randomBytes(24).toString("hex");

  const subscription = await prisma.subscription.create({
    data: {
      planId: plan.id,
      status: "trial",
      trialEndsAt: new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000),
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
  // Sin SMTP en desarrollo local: devolvemos el enlace solo en la respuesta HTTP
  // (no se registra en logs).
  const confirmPath = `/confirmar?token=${token}`;

  return NextResponse.json({
    ok: true,
    userId: user.id,
    confirmPath,
    message:
      "Cuenta Trial creada. Confirmá el correo con el enlace (en local se muestra aquí; con SMTP irá por email).",
  });
}
