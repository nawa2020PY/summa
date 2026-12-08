import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { createSession, hashPassword } from "@/lib/auth";
import { guardMutation } from "@/lib/security";

const schema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(10),
  planCode: z.enum(["trial", "profesional", "estudio"]).default("trial"),
});

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;

  const body = schema.safeParse(await request.json());
  if (!body.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const email = body.data.email.toLowerCase().trim();
  const exists = await prisma.user.findUnique({ where: { email } });
  if (exists) {
    return NextResponse.json({ error: "El correo ya está registrado" }, { status: 409 });
  }

  const plan = await prisma.plan.findUnique({ where: { code: body.data.planCode } });
  if (!plan?.active) {
    return NextResponse.json({ error: "Plan no disponible" }, { status: 400 });
  }

  const setting = await prisma.appSetting.findUnique({ where: { key: "trial_days" } });
  const trialDays = Number(setting?.value || plan.trialDays || 14);
  const token = randomBytes(24).toString("hex");

  const subscription = await prisma.subscription.create({
    data: {
      planId: plan.id,
      status: plan.code === "trial" ? "trial" : "active",
      trialEndsAt:
        plan.code === "trial"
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

  // Sin SMTP en MVP: devolvemos el enlace de confirmación (también log).
  console.info("[SUMMA] Confirmación de correo:", confirmPath, "para", email);

  return NextResponse.json({
    ok: true,
    userId: user.id,
    confirmPath,
    message:
      "Cuenta creada. Confirmá el correo con el enlace (en este entorno se muestra aquí; en producción irá por email).",
  });
}
