import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getSessionUser, isSubscriber, verifyPassword } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { guardMutation } from "@/lib/security";
import { resolveAuthLevel, platformPolicy } from "@/lib/auth-policy";
import { loginMailConfigured } from "@/lib/login-mail";

export async function GET() {
  const user = await getSessionUser();
  if (!user || !isSubscriber(user)) return NextResponse.json({ error: "Acceso administrativo requerido." }, { status: 403 });
  const policy = await platformPolicy();
  return NextResponse.json({
    selected: user.subscription.authLevel,
    effective: resolveAuthLevel(user.subscription.authLevel, policy),
    defaultLevel: policy.defaultAuthLevel,
    allowed: policy.availableAuthLevels.filter((level) => level >= policy.minimumAuthLevel),
    smtpConfigured: loginMailConfigured(),
  });
}

const schema = z.object({ level: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable(), password: z.string().min(1).max(1024) }).strict();

export async function PATCH(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user || !isSubscriber(user)) return NextResponse.json({ error: "Acceso administrativo requerido." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nivel inválido." }, { status: 400 });
  const { level, password } = parsed.data;
  if (!await verifyPassword(password, user.passwordHash)) {
    return NextResponse.json({ error: "Contraseña incorrecta." }, { status: 403 });
  }
  try {
    const saved = await prisma.$transaction(async (tx) => {
      // Use the same serialization boundary as the platform policy edits.
      const policy = await tx.platformSettings.findUnique({ where: { id: "general" } });
      const minimum = policy?.minimumAuthLevel ?? 1;
      const allowed = policy?.availableAuthLevels ?? [1, 2, 3];
      const next = level ?? policy?.defaultAuthLevel ?? 1;
      if (next < minimum || !allowed.includes(next) || (next > 1 && !loginMailConfigured())) return false;
      await tx.subscription.update({ where: { id: user.subscriptionId }, data: { authLevel: level } });
      return true;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return saved
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: "Nivel no disponible o SMTP sin configurar." }, { status: 400 });
  } catch (cause) {
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2034") {
      return NextResponse.json({ error: "La política cambió. Volvé a cargar la pantalla." }, { status: 409 });
    }
    throw cause;
  }
}
