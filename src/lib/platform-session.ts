import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";
import { signToken } from "@/lib/auth";

const cookieName = "summa_platform";

export async function createPlatformSession(adminId: string, passwordHash: string) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const valid = await prisma.$transaction(async (tx) => {
    const [admin] = await tx.$queryRaw<{ active: boolean; mustChangePassword: boolean; passwordHash: string; totpSecret: string | null }[]>`
      SELECT active, "mustChangePassword", "passwordHash", "totpSecret"
      FROM "PlatformAdmin" WHERE id = ${adminId} FOR SHARE
    `;
    if (!admin?.active || admin.mustChangePassword || !admin.totpSecret || admin.passwordHash !== passwordHash) return false;
    await tx.platformSession.create({ data: { id: signToken(token), adminId, expiresAt } });
    return true;
  });
  if (!valid) return false;
  const jar = await cookies();
  jar.set(cookieName, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", expires: expiresAt });
  return true;
}

export async function getPlatformAdmin() {
  const token = (await cookies()).get(cookieName)?.value;
  if (!token) return null;
  const session = await prisma.platformSession.findFirst({
    where: { id: signToken(token), expiresAt: { gt: new Date() }, admin: { active: true, mustChangePassword: false, totpSecret: { not: null } } },
    select: { admin: { select: { id: true, name: true, email: true } } },
  });
  return session?.admin ?? null;
}

export async function destroyPlatformSession() {
  const jar = await cookies();
  const token = jar.get(cookieName)?.value;
  if (token) await prisma.platformSession.deleteMany({ where: { id: signToken(token) } });
  jar.delete(cookieName);
}
