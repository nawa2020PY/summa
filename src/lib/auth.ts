import { cookies } from "next/headers";
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { requiredAuthLevel } from "@/lib/auth-policy";
import type { User } from "@prisma/client";
import { isSubscriptionAdmin } from "@/lib/operator-access";

const COOKIE = "summa_session";
const DAY_MS = 24 * 60 * 60 * 1000;

function secret() {
  const fromEnv = process.env.SUMMA_SESSION_SECRET?.trim();
  if (fromEnv) return fromEnv;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SUMMA_SESSION_SECRET es obligatorio en producción");
  }
  // Solo desarrollo local.
  return "dev-summa-session-secret-local-only";
}

export function hashPassword(password: string) {
  return bcrypt.hash(password, 10);
}

export function verifyPassword(password: string, hash: string) {
  return bcrypt.compare(password, hash);
}

export function signToken(value: string) {
  return createHmac("sha256", secret()).update(value).digest("hex");
}

export async function createSession(userId: string, authLevel = 1, expectedPassword?: string) {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 14 * DAY_MS);
  const created = await prisma.$transaction(async (tx) => {
    const [user] = await tx.$queryRaw<{ active: boolean; passwordHash: string }[]>`
      SELECT active, "passwordHash" FROM "User" WHERE id = ${userId} FOR SHARE
    `;
    if (!user?.active || (expectedPassword && user.passwordHash !== expectedPassword)) return false;
    await tx.session.create({ data: { token, userId, expiresAt, authLevel } });
    return true;
  });
  if (!created) return null;
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
  return token;
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) {
    await prisma.session.deleteMany({ where: { token } });
    jar.delete(COOKIE);
  }
  jar.delete("summa_company");
}

export type SessionUser = User & {
  subscription: {
    id: string;
    status: string;
    trialEndsAt: Date | null;
    billingManual: boolean;
    authLevel: number | null;
    plan: { code: string; name: string; maxCompanies: number; maxUsers: number; paymentMethods: string[] };
  };
};

export async function getSessionUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { token },
    include: {
      user: {
        include: {
          subscription: { include: { plan: true } },
        },
      },
    },
  });
  if (!session || session.expiresAt < new Date() || !session.user.active) return null;
  if (!session.user.emailConfirmedAt) return null;
  if (session.authLevel < await requiredAuthLevel(session.user.subscription.authLevel)) return null;
  return session.user as SessionUser;
}

export const isSubscriber = isSubscriptionAdmin;

export function safeEqual(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}
