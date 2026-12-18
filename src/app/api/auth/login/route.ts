import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getActiveCompany } from "@/lib/company";
import { createSession, hashPassword, safeEqual, signToken, verifyPassword } from "@/lib/auth";
import { guardMutation } from "@/lib/security";
import { requiredAuthLevel } from "@/lib/auth-policy";
import { createPlatformSession, destroyPlatformSession } from "@/lib/platform-session";
import { challengeProof, emailCodeProof, reserveLoginAttempt, startChallenge, type ChallengePurpose } from "@/lib/login-challenge";
import { newRecoveryCodes, recoveryHash, validatedTotpStep } from "@/lib/login-proof";
import type { User, LoginChallenge, PlatformAdmin } from "@prisma/client";

const credentials = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(1024),
});
const response = z.object({
  challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code: z.string().trim().max(32).optional(),
  newPassword: z.string().min(14).refine((password) => Buffer.byteLength(password) <= 72).optional(),
});
type ChallengeResponse = z.infer<typeof response>;
const dummyHash = "$2b$10$wO4KpMTxJRC9YJ0lPaVjJueM9rrmyFWL4oo9JCE5fsPoQfEOPm7DO";

function error(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

async function challenge(account: User | PlatformAdmin, platform: boolean, purpose: ChallengePurpose) {
  const step = await startChallenge(account, platform, purpose);
  return step
    ? NextResponse.json(step, { headers: { "Cache-Control": "no-store" } })
    : error("No se pudo enviar el código. Contactá al administrador.", 503);
}

async function finishTenant(user: User, level: number, recoveryCodes?: string[]) {
  if (!await createSession(user.id, level, user.passwordHash)) return error("Volvé a iniciar sesión.", 401);
  await destroyPlatformSession();
  const company = await getActiveCompany(user);
  const jar = await cookies();
  if (!company) {
    jar.delete("summa_company");
  } else {
    jar.set("summa_company", company.id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" });
  }
  return NextResponse.json({ ok: true, next: company ? "/app" : "/app/seleccionar-empresa", recoveryCodes });
}

async function passwordStep(request: NextRequest, body: z.infer<typeof credentials>) {
  const email = body.email.toLowerCase();
  // The production reverse proxy supplies this header and the app port is loopback-only.
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim().slice(0, 64) || null;
  if (!await reserveLoginAttempt(email, ip)) return error("Demasiados intentos. Probá nuevamente en unos minutos.", 429);

  const admin = await prisma.platformAdmin.findUnique({ where: { email } });
  const user = admin ? null : await prisma.user.findUnique({ where: { email }, include: { subscription: true } });
  const valid = await verifyPassword(body.password, admin?.passwordHash ?? user?.passwordHash ?? dummyHash);
  if (!valid || (!admin && !user)) return error("Correo o clave incorrectos", 401);

  if (admin) {
    if (!admin.active || (admin.mustChangePassword && (!admin.temporaryUntil || admin.temporaryUntil <= new Date()))) {
      return error("Acceso administrativo inactivo o vencido.", 403);
    }
    return challenge(admin, true, admin.mustChangePassword ? "temporary" : admin.totpSecret ? "totp" : "enroll");
  }

  if (!user?.emailConfirmedAt) return error("Confirmá tu correo antes de ingresar", 403);
  if (!user.active) return error("Usuario inactivo", 403);
  const level = await requiredAuthLevel(user.subscription.authLevel);
  if (level === 1) return finishTenant(user, 1);
  return challenge(user, false, level === 2 ? "email" : user.totpSecret ? "totp" : "enrollEmail");
}

async function finishTotp(row: LoginChallenge, account: User | PlatformAdmin, code: string) {
  const isEnrollment = row.purpose === "enroll";
  const secret = isEnrollment ? row.secret : account.totpSecret;
  const step = secret ? validatedTotpStep(secret, account.id, account.email, code) : null;
  if (step !== null && account.lastTotpStep !== null && step <= account.lastTotpStep) {
    return error("Ese código ya fue usado. Esperá el siguiente código de la app.", 401);
  }
  const usedRecovery = !isEnrollment && step === null ? recoveryHash(account.id, code) : null;
  if (step === null && (!usedRecovery || !account.recoveryHashes.includes(usedRecovery))) return error("Código incorrecto.", 401);

  const recovery = isEnrollment ? newRecoveryCodes(account.id) : null;
  const saved = await prisma.$transaction(async (tx) => {
    const removed = await tx.loginChallenge.deleteMany({ where: { id: row.id, expiresAt: { gt: new Date() } } });
    if (removed.count !== 1) return false;
    const where = {
      id: account.id, active: true, passwordHash: account.passwordHash,
      totpSecret: isEnrollment ? null : account.totpSecret,
      ...(step !== null ? { OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: step } }] } : {}),
      ...(usedRecovery ? { recoveryHashes: { equals: account.recoveryHashes } } : {}),
    };
    const data = {
      ...(recovery && secret ? { totpSecret: secret, recoveryHashes: recovery.hashes } : {}),
      ...(step !== null ? { lastTotpStep: step } : {}),
      ...(usedRecovery ? { recoveryHashes: account.recoveryHashes.filter((item) => item !== usedRecovery) } : {}),
    };
    const result = row.platform
      ? await tx.platformAdmin.updateMany({ where: { ...where, mustChangePassword: false }, data })
      : await tx.user.updateMany({ where, data });
    return result.count === 1;
  });
  if (!saved) return error("El código ya fue usado o el acceso cambió. Iniciá sesión de nuevo.", 401);

  if (!row.platform) return finishTenant(account as User, 3, recovery?.codes);
  if (!await createPlatformSession(account.id, account.passwordHash)) return error("Volvé a iniciar sesión.", 401);
  return NextResponse.json({ ok: true, next: "/administracion-nawa", recoveryCodes: recovery?.codes });
}

async function challengeStep(body: ChallengeResponse) {
  const id = signToken(body.challenge);
  const attempt = await prisma.loginChallenge.updateMany({
    where: { id, attempts: { lt: 5 }, expiresAt: { gt: new Date() } },
    data: { attempts: { increment: 1 } },
  });
  if (!attempt.count) return error("El desafío venció o agotó los intentos. Volvé a ingresar.", 401);
  const row = await prisma.loginChallenge.findUnique({ where: { id } });
  if (!row) return error("Volvé a iniciar sesión.", 401);

  const admin = row.platform ? await prisma.platformAdmin.findUnique({ where: { id: row.accountId } }) : null;
  const user = row.platform ? null : await prisma.user.findUnique({
    where: { id: row.accountId }, include: { subscription: true },
  });
  const account = admin ?? user;
  if (!account?.active || (user && !user.emailConfirmedAt) ||
      !safeEqual(row.proof, challengeProof(body.challenge, account.passwordHash))) {
    return error("Volvé a iniciar sesión.", 401);
  }
  if (row.purpose === "temporary") {
    if (!admin?.mustChangePassword || !admin.temporaryUntil || admin.temporaryUntil <= new Date()) {
      return error("La clave temporal venció.", 403);
    }
    if (!body.newPassword || await verifyPassword(body.newPassword, admin.passwordHash)) {
      return error("Elegí una clave nueva de 14 caracteres como mínimo, con un máximo de 72 bytes.");
    }
    const passwordHash = await hashPassword(body.newPassword);
    const updated = await prisma.$transaction(async (tx) => {
      const removed = await tx.loginChallenge.deleteMany({ where: { id, expiresAt: { gt: new Date() } } });
      if (removed.count !== 1) return false;
      const result = await tx.platformAdmin.updateMany({
        where: { id: admin.id, active: true, passwordHash: admin.passwordHash, mustChangePassword: true, temporaryUntil: { gt: new Date() } },
        data: { passwordHash, mustChangePassword: false, temporaryUntil: null },
      });
      return result.count === 1;
    });
    return updated
      ? challenge({ ...admin, passwordHash }, true, admin.totpSecret ? "totp" : "enroll")
      : error("Volvé a iniciar sesión.", 401);
  }
  if (admin?.mustChangePassword || !body.code) return error("Ingresá el código.");
  const authLevel = user ? await requiredAuthLevel(user.subscription.authLevel) : 3;
  if (row.purpose === "email" || row.purpose === "enrollEmail") {
    if (!user || authLevel !== (row.purpose === "email" ? 2 : 3)) return error("La política cambió. Volvé a ingresar.", 401);
    if (!row.secret || !safeEqual(row.secret, emailCodeProof(body.challenge, body.code))) return error("Código incorrecto.", 401);
    const removed = await prisma.loginChallenge.deleteMany({ where: { id, expiresAt: { gt: new Date() } } });
    if (removed.count !== 1) return error("El código ya fue usado. Volvé a iniciar sesión.", 401);
    return row.purpose === "email" ? finishTenant(user, 2) : challenge(user, false, "enroll");
  }
  if (authLevel !== 3 || (row.purpose !== "totp" && row.purpose !== "enroll")) {
    return error("La política cambió. Volvé a ingresar.", 401);
  }
  return finishTotp(row, account, body.code);
}

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const raw: unknown = await request.json().catch(() => null);
  const login = credentials.safeParse(raw);
  if (login.success) return passwordStep(request, login.data);
  const continuation = response.safeParse(raw);
  if (continuation.success) return challengeStep(continuation.data);
  return error("Datos de ingreso inválidos.");
}
