import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { money } from "@/lib/money";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "asientos")) {
    return NextResponse.json({ error: "Sin permiso de asientos" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const journals = await prisma.journalEntry.findMany({
    where: { companyId },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    include: {
      lines: { include: { account: true } },
      voucher: true,
    },
    take: 200,
  });
  return NextResponse.json({ journals });
}

const lineSchema = z.object({
  accountId: z.string().min(1),
  memo: z.string().optional(),
  debit: z.number().nonnegative(),
  credit: z.number().nonnegative(),
});

const schema = z.object({
  companyId: z.string(),
  date: z.string(),
  memo: z.string().optional(),
  post: z.boolean().optional(),
  lines: z.array(lineSchema).min(2),
});

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "asientos")) {
    return NextResponse.json({ error: "Sin permiso de asientos" }, { status: 403 });
  }

  const body = schema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const debit = body.data.lines.reduce((s, l) => s + money(l.debit), 0);
  const credit = body.data.lines.reduce((s, l) => s + money(l.credit), 0);
  if (Math.abs(debit - credit) > 0.009) {
    return NextResponse.json(
      { error: `Asiento descuadrado. Debe ${debit} ≠ Haber ${credit}` },
      { status: 400 },
    );
  }
  for (const line of body.data.lines) {
    if ((line.debit > 0 && line.credit > 0) || (line.debit === 0 && line.credit === 0)) {
      return NextResponse.json(
        { error: "Cada línea debe tener Debe o Haber (no ambos ni ninguno)" },
        { status: 400 },
      );
    }
  }

  const accounts = await prisma.account.findMany({
    where: {
      companyId: company.id,
      id: { in: body.data.lines.map((l) => l.accountId) },
      type: "IMPUTABLE",
      active: true,
    },
  });
  if (accounts.length !== new Set(body.data.lines.map((l) => l.accountId)).size) {
    return NextResponse.json({ error: "Hay cuentas no imputables o inválidas" }, { status: 400 });
  }

  const post = Boolean(body.data.post);
  let number: number | null = null;
  if (post) {
    const last = await prisma.journalEntry.findFirst({
      where: { companyId: company.id, number: { not: null } },
      orderBy: { number: "desc" },
    });
    number = (last?.number || 0) + 1;
  }

  const journal = await prisma.journalEntry.create({
    data: {
      companyId: company.id,
      date: new Date(body.data.date),
      memo: body.data.memo?.trim() || null,
      status: post ? "POSTED" : "DRAFT",
      number,
      authorId: user.id,
      lines: {
        create: body.data.lines.map((l) => ({
          accountId: l.accountId,
          memo: l.memo || null,
          debit: l.debit,
          credit: l.credit,
        })),
      },
    },
    include: { lines: { include: { account: true } } },
  });

  return NextResponse.json({ journal });
}
