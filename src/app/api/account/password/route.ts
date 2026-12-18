import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { destroySession, getSessionUser, hashPassword, verifyPassword } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { reserveLoginAttempt } from "@/lib/login-challenge";
import { guardMutation } from "@/lib/security";

const schema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(14).refine((password) => Buffer.byteLength(password) <= 72),
}).strict();

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;

  const user = await getSessionUser();
  if (!user) return error("Volvé a iniciar sesión.", 401);

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Ingresá tu contraseña actual y una nueva de al menos 14 caracteres y un máximo de 72 bytes.", 400);

  if (!await reserveLoginAttempt(`password-change:${user.id}`, null)) {
    return error("Demasiados intentos. Probá nuevamente en unos minutos.", 429);
  }

  const { currentPassword, newPassword } = parsed.data;
  if (!await verifyPassword(currentPassword, user.passwordHash)) {
    return error("La contraseña actual es incorrecta.", 403);
  }
  if (await verifyPassword(newPassword, user.passwordHash)) {
    return error("Elegí una contraseña distinta a la actual.", 400);
  }

  const passwordHash = await hashPassword(newPassword);
  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.user.updateMany({
      where: { id: user.id, active: true, passwordHash: user.passwordHash },
      data: { passwordHash },
    });
    if (result.count !== 1) return false;
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.loginChallenge.deleteMany({ where: { accountId: user.id, platform: false } });
    return true;
  });

  if (!updated) return error("La cuenta cambió. Volvé a iniciar sesión.", 409);
  await destroySession();
  return NextResponse.json({ ok: true });
}
