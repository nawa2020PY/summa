import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser, hashPassword, isSubscriber } from "@/lib/auth";
import { ACCESS_LEVELS, ACCESS_OPTIONS, companyPermissions, isOperatorAccess } from "@/lib/operator-access";
import { guardMutation } from "@/lib/security";

const operatorSelect = {
  id: true, name: true, email: true, active: true, permissions: true, createdAt: true,
} satisfies Prisma.UserSelect;

const keys = ACCESS_OPTIONS.map(([key]) => key);
const accessSchema = z.object({
  level: z.enum(ACCESS_LEVELS),
  allCompanies: z.boolean(),
  companyIds: z.array(z.string().min(1)),
  grants: z.record(z.string(), z.array(z.enum(keys))),
});
const formSchema = z.object({
  name: z.string().trim().min(2),
  email: z.email().trim().toLowerCase(),
  password: z.string().min(10).optional(),
  active: z.boolean(),
  access: accessSchema,
});

async function authorize() {
  const user = await getSessionUser();
  if (!user) return { error: NextResponse.json({ error: "No autenticado." }, { status: 401 }) };
  if (!isSubscriber(user)) {
    return { error: NextResponse.json({ error: "Sin permiso para administrar operadores." }, { status: 403 }) };
  }
  return { user };
}

export async function GET() {
  const auth = await authorize();
  if (auth.error) return auth.error;
  const { subscriptionId } = auth.user;
  const [records, companies] = await Promise.all([
    prisma.user.findMany({
      where: { subscriptionId, kind: "OPERATOR" },
      orderBy: { name: "asc" },
      select: operatorSelect,
    }),
    prisma.company.findMany({
      where: { subscriptionId },
      orderBy: { legalName: "asc" },
      select: { id: true, legalName: true, ruc: true, active: true },
    }),
  ]);
  const operators = records.map(({ permissions, ...operator }) => ({
    ...operator,
    access: isOperatorAccess(permissions) ? permissions : {
      level: "RESTRICTED",
      allCompanies: true,
      companyIds: [],
      grants: Object.fromEntries(companies.map(({ id }) => [id, companyPermissions({ kind: "OPERATOR", permissions }, id)])),
    },
  }));
  return NextResponse.json({ operators, companies });
}

async function save(request: NextRequest, editing: boolean) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const auth = await authorize();
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const input = formSchema.safeParse(body);
  const id = editing && typeof body?.id === "string" ? body.id : undefined;
  if (!input.success || (editing ? !id : !input.data.password)) {
    return NextResponse.json({ error: "Revisá el nombre, el correo y la contraseña de al menos 10 caracteres." }, { status: 400 });
  }
  const { subscriptionId } = auth.user;
  const { access, active, email, name, password } = input.data;
  const passwordHash = password ? await hashPassword(password) : undefined;

  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Subscription" WHERE id = ${subscriptionId} FOR NO KEY UPDATE`;
      const actor = await tx.user.findUnique({ where: { id: auth.user.id } });
      if (!actor?.active || !isSubscriber(actor)) {
        return NextResponse.json({ error: "Sin permiso para administrar operadores." }, { status: 403 });
      }
      if (await tx.platformAdmin.findUnique({ where: { email }, select: { id: true } })) {
        return NextResponse.json({ error: "El correo ya está registrado." }, { status: 409 });
      }
      const existing = id ? await tx.user.findFirst({ where: { id, subscriptionId, kind: "OPERATOR" } }) : null;
      if (editing && !existing) {
        return NextResponse.json({ error: "Operador no encontrado." }, { status: 404 });
      }

      const allCompanies = access.level === "ADMIN" || access.allCompanies;
      const companyIds = allCompanies ? [] : [...new Set(access.companyIds)];
      if (!allCompanies && !companyIds.length) {
        return NextResponse.json({ error: "Asigná al menos una empresa." }, { status: 400 });
      }
      const grants = access.level === "RESTRICTED"
        ? Object.fromEntries(Object.entries(access.grants).filter(([id]) => allCompanies || companyIds.includes(id)))
        : {};
      const assigned = [...new Set([...companyIds, ...Object.keys(grants)])];
      if (assigned.length !== await tx.company.count({ where: { subscriptionId, id: { in: assigned } } })) {
        return NextResponse.json({ error: "Hay empresas que no pertenecen a la suscripción." }, { status: 400 });
      }

      if (active && !existing?.active) {
        const count = await tx.user.count({ where: { subscriptionId, active: true } });
        if (count >= auth.user.subscription.plan.maxUsers) {
          return NextResponse.json({ error: `El plan permite hasta ${auth.user.subscription.plan.maxUsers} usuarios activos.` }, { status: 409 });
        }
      }
      const permissions = { level: access.level, allCompanies, companyIds, grants };
      const operator = existing
        ? await tx.user.update({
          where: { id: existing.id },
          data: { name, email, active, permissions, passwordHash },
          select: operatorSelect,
        })
        : await tx.user.create({
          data: {
            subscriptionId, name, email, active, permissions, passwordHash: passwordHash!,
            kind: "OPERATOR", emailConfirmedAt: new Date(),
          },
          select: operatorSelect,
        });

      if (existing && (!active || passwordHash || email !== existing.email)) {
        await tx.session.deleteMany({ where: { userId: existing.id } });
      }
      const { permissions: saved, ...record } = operator;
      return NextResponse.json({ operator: { ...record, access: saved } });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "El correo ya está registrado." }, { status: 409 });
    }
    throw error;
  }
}

export async function POST(request: NextRequest) {
  return save(request, false);
}

export async function PATCH(request: NextRequest) {
  return save(request, true);
}
