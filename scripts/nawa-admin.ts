import { randomBytes } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { hash } from "bcryptjs";
import { z } from "zod";

const prisma = new PrismaClient();
const args = z.tuple([z.enum(["init", "add", "recover"]), z.string().trim().email().max(254),
  z.string().trim().min(2).max(100).optional()]);

async function main() {
  const parsed = args.safeParse(process.argv.slice(2));
  if (!parsed.success) throw new Error('Uso: npm run nawa:admin -- init correo "Nombre"; acciones disponibles: init, add y recover.');
  const [mode, rawEmail, name] = parsed.data;
  const email = rawEmail.toLowerCase();
  const password = randomBytes(24).toString("base64url");
  const passwordHash = await hash(password, 10);
  const temporaryUntil = new Date(Date.now() + 24 * 60 * 60 * 1000);

  const created = await prisma.$transaction(async (tx) => {
    // Serialize maintenance of platform accounts, including the first account.
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(42078119)) AS lock`;
    const existing = await tx.platformAdmin.findUnique({ where: { email }, select: { id: true, active: true } });
    if (mode === "init" && await tx.platformAdmin.count()) return false;
    if (mode === "recover") {
      if (!existing?.active) throw new Error("No existe un administrador de NAWA activo para ese correo.");
      await tx.platformAdmin.update({
        where: { id: existing.id },
        data: { passwordHash, temporaryUntil, mustChangePassword: true, totpSecret: null, recoveryHashes: [], lastTotpStep: null },
      });
      await tx.platformSession.deleteMany({ where: { adminId: existing.id } });
      await tx.loginChallenge.deleteMany({ where: { accountId: existing.id, platform: true } });
      await tx.platformAudit.create({ data: { adminId: existing.id, action: "recovery_cli", subject: email, after: { temporaryUntil: temporaryUntil.toISOString() } } });
      return true;
    }
    if (existing) return false;
    if (mode === "add" && !await tx.platformAdmin.count()) throw new Error("Creá primero el acceso inicial con init.");
    if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new Error("Ese correo ya pertenece a una cuenta de suscriptor u operador. Usá un correo exclusivo para NAWA.");
    }
    const admin = await tx.platformAdmin.create({
      data: { email, passwordHash, name: name ?? "Administrador NAWA", temporaryUntil, mustChangePassword: true },
    });
    await tx.platformAudit.create({ data: { adminId: admin.id, action: "provision_cli", subject: email } });
    return true;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  if (!created) {
    console.log("El acceso ya existe. No se modificaron credenciales.");
    return;
  }
  console.log(`Usuario NAWA: ${email}\nContraseña temporal: ${password}\nVence: ${temporaryUntil.toISOString()}`);
}

main().catch((cause) => {
  console.error(cause instanceof Prisma.PrismaClientKnownRequestError ? cause.code : cause instanceof Error ? cause.message : "No se pudo preparar el acceso");
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
