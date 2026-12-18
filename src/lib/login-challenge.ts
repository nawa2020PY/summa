import { randomInt, randomBytes } from "node:crypto";
import { toDataURL } from "qrcode";
import { prisma } from "@/lib/db";
import { signToken } from "@/lib/auth";
import { sendLoginCode } from "@/lib/login-mail";
import { createTotp } from "@/lib/login-proof";

export type ChallengePurpose = "temporary" | "email" | "enrollEmail" | "enroll" | "totp";
type Account = { id: string; email: string; passwordHash: string };
const windowMs = 5 * 60 * 1000;

export async function reserveLoginAttempt(email: string, ip: string | null) {
  const now = new Date();
  const expires = new Date(now.getTime() + windowMs);
  const keys = [...(ip ? [{ key: `address:${ip}`, limit: 60 }] : []), { key: `account:${email}`, limit: 8 }];
  if (randomInt(100) === 0) {
    await Promise.all([
      prisma.loginThrottle.deleteMany({ where: { resetAt: { lte: now } } }),
      prisma.loginChallenge.deleteMany({ where: { expiresAt: { lte: now } } }),
    ]);
  }
  for (const { key, limit } of keys) {
    const id = signToken(`summa:login:rate:${key}`);
    const [row] = await prisma.$queryRaw<{ attempts: number }[]>`
      INSERT INTO "LoginThrottle" (id, attempts, "resetAt") VALUES (${id}, 1, ${expires})
      ON CONFLICT (id) DO UPDATE SET
        attempts = CASE WHEN "LoginThrottle"."resetAt" <= ${now} THEN 1 ELSE LEAST("LoginThrottle".attempts + 1, 1000) END,
        "resetAt" = CASE WHEN "LoginThrottle"."resetAt" <= ${now} THEN ${expires} ELSE "LoginThrottle"."resetAt" END
      RETURNING attempts
    `;
    if (row.attempts > limit) return false;
  }
  return true;
}

export function challengeProof(token: string, passwordHash: string) {
  return signToken(`summa:login:proof:${token}:${passwordHash}`);
}

export function emailCodeProof(token: string, code: string) {
  return signToken(`summa:login:email:${token}:${code}`);
}

export async function startChallenge(account: Account, platform: boolean, purpose: ChallengePurpose) {
  const token = randomBytes(32).toString("base64url");
  const id = signToken(token);
  const setup = purpose === "enroll" ? createTotp(account.email, account.id) : null;
  const setupQr = setup ? await toDataURL(setup.setupUri, { width: 256, margin: 4, errorCorrectionLevel: "M" }) : null;
  const emailCode = purpose === "email" || purpose === "enrollEmail" ? String(randomInt(1_000_000)).padStart(6, "0") : null;
  const data = {
    id, accountId: account.id, platform, purpose,
    proof: challengeProof(token, account.passwordHash),
    secret: setup?.encrypted ?? (emailCode ? emailCodeProof(token, emailCode) : null),
    expiresAt: new Date(Date.now() + windowMs),
  };
  await prisma.loginChallenge.upsert({ where: { accountId: account.id }, create: data, update: { ...data, attempts: 0 } });
  if (emailCode) {
    try {
      await sendLoginCode(account.email, emailCode);
    } catch {
      await prisma.loginChallenge.deleteMany({ where: { id } });
      return null;
    }
  }
  return {
    challenge: token,
    step: purpose === "enrollEmail" ? "email" as const : purpose,
    ...(setup ? { setupKey: setup.setupKey, setupEmail: account.email, setupQr } : {}),
  };
}
