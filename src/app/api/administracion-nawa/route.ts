import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getPlatformAdmin } from "@/lib/platform-session";
import { defaultPolicy, platformPolicy, platformSettingsId } from "@/lib/auth-policy";
import { loginMailConfigured } from "@/lib/login-mail";
import { guardMutation } from "@/lib/security";
import { billingCycles, paymentOptions } from "@/lib/platform-options";
import { internationalWhatsAppNumber, supportWhatsAppKey } from "@/lib/support-contact";

const paymentCodes = paymentOptions.map(([code]) => code);
const cycles = billingCycles.map(([code]) => code);
const methods = z.array(z.enum(paymentCodes)).max(paymentCodes.length).transform((items) => [...new Set(items)]);
const authLevel = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const planCode = z.string().trim().regex(/^[a-z0-9_-]{2,32}$/);

const supportNumber = z.string().trim().max(32)
  .transform((value) => value.replace(/[\s()-]/g, "").replace(/^\+/, ""))
  .refine((value) => !value || internationalWhatsAppNumber.test(value), {
    message: "Ingresá un número de WhatsApp en formato internacional, con código de país.",
  });

const changes = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("policy"), minimumAuthLevel: authLevel, defaultAuthLevel: authLevel,
    availableAuthLevels: z.array(authLevel).min(1).max(3), paymentMethods: methods,
    supportWhatsApp: supportNumber.optional(),
  }),
  z.object({
    action: z.literal("plan"), code: planCode, name: z.string().trim().min(2).max(100),
    maxCompanies: z.number().int().min(1).max(10_000), maxUsers: z.number().int().min(1).max(10_000),
    trialDays: z.number().int().min(0).max(365), active: z.boolean(),
    price: z.string().regex(/^\d{1,14}(\.\d{1,2})?$/).nullable(),
    currency: z.enum(["PYG", "USD"]), billingCycle: z.enum(cycles), paymentMethods: methods,
  }),
  z.object({
    action: z.literal("subscription"), id: z.string().min(1).max(40), planCode,
    status: z.enum(["trial", "active", "expired"]), trialEndsAt: z.iso.date().nullable(), billingManual: z.boolean(),
    authLevel: authLevel.nullable(),
  }),
]);

class InvalidChange extends Error {}

function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

const planFields = {
  code: true, name: true, maxCompanies: true, maxUsers: true, trialDays: true, active: true,
  price: true, currency: true, billingCycle: true, paymentMethods: true,
} as const;

export async function GET(request: NextRequest) {
  if (!await getPlatformAdmin()) return fail("Acceso exclusivo de NAWA.", 403);
  const state = request.nextUrl.searchParams.get("status") || "current";
  const status = state === "current" ? { in: ["active", "trial"] } : ["active", "trial", "expired"].includes(state) ? state : undefined;
  const query = request.nextUrl.searchParams.get("q")?.trim().slice(0, 100) || "";
  const id = request.nextUrl.searchParams.get("id");
  const page = Math.max(1, Math.min(10_000, Number.parseInt(request.nextUrl.searchParams.get("page") || "1", 10) || 1));
  const where: Prisma.SubscriptionWhereInput = {
    ...(id ? { id } : { status }),
    ...(!id && state === "current" ? { OR: [{ status: "active" }, { status: "trial", trialEndsAt: { gt: new Date() } }] } : {}),
    ...(!id && query ? { AND: [{ OR: [
      { users: { some: { OR: [{ name: { contains: query, mode: "insensitive" } }, { email: { contains: query, mode: "insensitive" } }] } } },
      { companies: { some: { OR: [{ legalName: { contains: query, mode: "insensitive" } }, { ruc: { contains: query } }] } } },
    ] }] } : {}),
  };
  const [subscriptions, total, plans, policy, audit, support] = await Promise.all([
    prisma.subscription.findMany({
      where, take: id ? 1 : 25, skip: id ? 0 : (page - 1) * 25,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true, createdAt: true, status: true, trialEndsAt: true, billingManual: true, authLevel: true,
        plan: { select: { code: true, name: true } },
        users: {
          where: id ? undefined : { kind: "SUBSCRIBER" },
          orderBy: [{ kind: "asc" }, { name: "asc" }],
          select: { name: true, email: true, active: true, kind: true, emailConfirmedAt: true, createdAt: true },
        },
        companies: {
          orderBy: { legalName: "asc" },
          select: { legalName: true, tradeName: true, ruc: true, address: true, city: true, activity: true, active: true },
        },
        _count: { select: { users: true, companies: true } },
      },
    }),
    prisma.subscription.count({ where }),
    prisma.plan.findMany({ orderBy: { name: "asc" }, select: planFields }),
    platformPolicy(),
    prisma.platformAudit.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
      select: { id: true, action: true, subject: true, before: true, after: true, createdAt: true, admin: { select: { email: true } } },
    }),
    prisma.appSetting.findUnique({ where: { key: supportWhatsAppKey }, select: { value: true } }),
  ]);
  return NextResponse.json({
    subscriptions, total, plans, policy: { ...policy, supportWhatsApp: support?.value ?? "" },
    audit, page, smtpConfigured: loginMailConfigured(),
  });
}

function auditValue(data: object) {
  return JSON.parse(JSON.stringify(data)) as Prisma.InputJsonValue;
}

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const admin = await getPlatformAdmin();
  if (!admin) return fail("Acceso exclusivo de NAWA.", 403);
  const parsed = changes.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const phoneIssue = parsed.error.issues.find((issue) => issue.path[0] === "supportWhatsApp");
    return fail(phoneIssue?.message ?? "Revisá los datos ingresados.");
  }
  const input = parsed.data;

  try {
    const savedPolicy = await prisma.$transaction(async (tx) => {
      const policy = await tx.platformSettings.findUnique({ where: { id: platformSettingsId } });
      const log = (subject: string, before: object | null, after: object) => tx.platformAudit.create({
        data: { adminId: admin.id, action: input.action, subject, before: before ? auditValue(before) : Prisma.DbNull, after: auditValue(after) },
      });

      if (input.action === "policy") {
        const { action: _, supportWhatsApp, ...values } = input;
        values.availableAuthLevels = [...new Set(values.availableAuthLevels)].sort();
        if (!values.availableAuthLevels.includes(values.minimumAuthLevel) ||
          !values.availableAuthLevels.includes(values.defaultAuthLevel) ||
          values.defaultAuthLevel < values.minimumAuthLevel) {
          throw new InvalidChange("El nivel predeterminado debe estar habilitado y ser igual o superior al mínimo.");
        }
        if (values.defaultAuthLevel > 1 && !loginMailConfigured()) {
          throw new InvalidChange("Configurá SMTP antes de exigir códigos o vinculación inicial de la app.");
        }
        if (values.availableAuthLevels.some((level) => level > 1) && !loginMailConfigured()) {
          const configured = await tx.subscription.count({ where: { authLevel: { gt: 1 } } });
          if (configured) throw new InvalidChange("Hay suscriptores con verificación activa y SMTP sin configurar.");
        }
        const assigned = await tx.subscription.findMany({ distinct: ["authLevel"], where: { authLevel: { not: null } }, select: { authLevel: true } });
        if (assigned.some(({ authLevel: level }) => level !== null && !values.availableAuthLevels.some((item) => item === level))) {
          throw new InvalidChange("Cambiá primero los suscriptores que usan un nivel que querés deshabilitar.");
        }
        const saved = await tx.platformSettings.upsert({
          where: { id: platformSettingsId },
          create: { id: platformSettingsId, ...values },
          update: values,
          select: { minimumAuthLevel: true, defaultAuthLevel: true, availableAuthLevels: true, paymentMethods: true },
        });
        const previousSupport = await tx.appSetting.findUnique({
          where: { key: supportWhatsAppKey }, select: { value: true },
        });
        const previousNumber = previousSupport?.value ?? "";
        const nextNumber = supportWhatsApp ?? previousNumber;
        if (nextNumber !== previousNumber) {
          await tx.appSetting.upsert({
            where: { key: supportWhatsAppKey },
            create: { key: supportWhatsAppKey, value: nextNumber },
            update: { value: nextNumber },
          });
        }
        const savedOptions = { ...saved, supportWhatsApp: nextNumber };
        await log("Opciones generales", { ...(policy ?? defaultPolicy), supportWhatsApp: previousNumber }, savedOptions);
        return savedOptions;
      } else if (input.action === "plan") {
        const { action: _, code, ...values } = input;
        if (code === "trial" && !values.trialDays) throw new InvalidChange("El plan Trial necesita al menos un día.");
        if (values.paymentMethods.some((method) => !(policy?.paymentMethods ?? []).includes(method))) {
          throw new InvalidChange("Seleccioná medios habilitados en Opciones generales.");
        }
        const before = await tx.plan.findUnique({ where: { code }, select: planFields });
        const saved = await tx.plan.upsert({
          where: { code }, create: { code, ...values }, update: values, select: planFields,
        });
        if (code === "trial") {
          const value = String(saved.trialDays);
          await tx.appSetting.upsert({ where: { key: "trial_days" }, create: { key: "trial_days", value }, update: { value } });
        }
        await log(code, before, saved);
      } else {
        const before = await tx.subscription.findUnique({ where: { id: input.id } });
        const plan = await tx.plan.findUnique({ where: { code: input.planCode } });
        if (!before || !plan || (!plan.active && before.planId !== plan.id)) throw new InvalidChange("Suscripción o plan no disponible.");
        if (input.status === "trial" && !input.trialEndsAt) throw new InvalidChange("Indicá el vencimiento del período de prueba.");
        const settings = policy ?? defaultPolicy;
        if (input.authLevel !== null &&
            (!settings.availableAuthLevels.includes(input.authLevel) || input.authLevel < settings.minimumAuthLevel ||
              (input.authLevel > 1 && !loginMailConfigured()))) {
          throw new InvalidChange("El nivel elegido requiere estar habilitado y tener SMTP configurado.");
        }
        const saved = await tx.subscription.update({
          where: { id: input.id },
          data: {
            planId: plan.id, status: input.status, billingManual: input.billingManual, authLevel: input.authLevel,
            trialEndsAt: input.trialEndsAt ? new Date(`${input.trialEndsAt}T23:59:59.999-03:00`) : null,
          },
        });
        await log(input.id, before, saved);
      }
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    return NextResponse.json({ ok: true, ...(savedPolicy ? { policy: savedPolicy } : {}) });
  } catch (cause) {
    if (cause instanceof InvalidChange) return fail(cause.message);
    if (cause instanceof Prisma.PrismaClientKnownRequestError && cause.code === "P2034") {
      return fail("Otro administrador guardó cambios al mismo tiempo. Volvé a cargar e intentá de nuevo.", 409);
    }
    throw cause;
  }
}
