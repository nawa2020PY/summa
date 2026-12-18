import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { guardMutation } from "@/lib/security";
import { loginMailConfigured, sendRegistrationConfirmation } from "@/lib/login-mail";
import { reserveLoginAttempt } from "@/lib/login-challenge";
import { Prisma } from "@prisma/client";

const schema = z.object({
  name: z.string().trim().min(2).max(150),
  email: z.string().trim().email().max(254),
  password: z.string().min(10).refine((password) => Buffer.byteLength(password) <= 72),
  planCode: z.string().trim().min(1).default("trial"),
});

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;

  const raw = await request.json().catch(() => null);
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
  const error = (message: string, status: number) => NextResponse.json({ error: message }, { status });
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim().slice(0, 64) || null;
  if (!await reserveLoginAttempt(`registro:${email}`, ip)) {
    return error("Demasiados intentos de registro. Probá nuevamente en unos minutos.", 429);
  }
  let confirmUrl: URL;
  try {
    const base = new URL(process.env.SUMMA_PUBLIC_URL || "");
    if (base.protocol !== "https:" && !(process.env.NODE_ENV === "development" && base.protocol === "http:" && ["localhost", "127.0.0.1"].includes(base.hostname))) {
      throw new Error("URL pública inválida");
    }
    confirmUrl = new URL("/confirmar", base);
    if (!loginMailConfigured()) throw new Error("SMTP sin configurar");
  } catch {
    return error("El envío de correos de confirmación no está configurado. Contactá a soporte.", 503);
  }

  const [registered, platformAdmin] = await Promise.all([
    prisma.user.findUnique({ where: { email }, include: { subscription: { include: { plan: true } } } }),
    prisma.platformAdmin.findUnique({ where: { email }, select: { id: true } }),
  ]);
  if (platformAdmin || (registered && (
    !registered.active || registered.kind !== "SUBSCRIBER" || registered.emailConfirmedAt ||
    !registered.emailConfirmToken || !await verifyPassword(body.data.password, registered.passwordHash)
  ))) {
    return error("El correo ya está registrado. Si tu cuenta está pendiente, usá la misma contraseña para reenviar la confirmación.", 409);
  }

  const plan = registered?.subscription.plan ?? await prisma.plan.findUnique({ where: { code: body.data.planCode } });
  if (!plan || (!registered && !plan.active)) {
    return error("El plan elegido no está disponible", 400);
  }

  const token = registered?.emailConfirmToken ?? randomBytes(24).toString("hex");
  let userId = registered?.id;
  if (!registered) {
    const isTrial = plan.code === "trial";
    const setting = isTrial ? await prisma.appSetting.findUnique({ where: { key: "trial_days" } }) : null;
    const trialDays = Number(setting?.value || plan.trialDays || 14);
    try {
      const subscription = await prisma.subscription.create({
        data: {
          planId: plan.id,
          status: isTrial ? "trial" : "active",
          trialEndsAt: isTrial ? new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000) : null,
          billingManual: true,
          users: {
            create: {
              email,
              name: body.data.name,
              passwordHash: await hashPassword(body.data.password),
              kind: "SUBSCRIBER",
              emailConfirmToken: token,
            },
          },
        },
        select: { users: { select: { id: true } } },
      });
      userId = subscription.users[0].id;
    } catch (cause) {
      if (!(cause instanceof Prisma.PrismaClientKnownRequestError) || cause.code !== "P2002") throw cause;
      return error("Ya se inició el registro de este correo. Volvé a intentar con la misma contraseña.", 409);
    }
  }

  confirmUrl.searchParams.set("token", token);
  try {
    await sendRegistrationConfirmation(email, confirmUrl);
  } catch {
    return error("La cuenta quedó pendiente. No se pudo enviar el correo. Volvé a intentar con los mismos datos para reenviarlo.", 503);
  }
  return NextResponse.json({ ok: true, userId, planCode: plan.code, planName: plan.name });
}
