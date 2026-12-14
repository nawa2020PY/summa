import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { guardMutation } from "@/lib/security";

const periodInput = z.object({
  companyId: z.string().min(1),
  year: z.number().int().min(1900).max(9999),
  month: z.number().int().min(1).max(12),
  closed: z.boolean(),
});

async function authorize(companyId: string) {
  const user = await getSessionUser();
  if (!user) return { error: NextResponse.json({ error: "No autenticado." }, { status: 401 }) };
  if (user.kind !== "SUBSCRIBER") {
    return { error: NextResponse.json({ error: "Sin permiso para administrar cierres." }, { status: 403 }) };
  }
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: { id: true },
  });
  if (!company) return { error: NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 }) };
  return { user };
}

export async function GET(request: NextRequest) {
  const companyId = request.nextUrl.searchParams.get("companyId") ?? "";
  const auth = await authorize(companyId);
  if (auth.error) return auth.error;

  const periods = await prisma.accountingPeriod.findMany({
    where: { companyId, updatedBy: { not: null } },
    orderBy: [{ year: "desc" }, { month: "desc" }],
  });
  return NextResponse.json({ periods });
}

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const input = periodInput.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return NextResponse.json({ error: "Revisá el mes y el año del período." }, { status: 400 });
  }

  const { companyId, year, month, closed } = input.data;
  const auth = await authorize(companyId);
  if (auth.error) return auth.error;
  const [guards] = await prisma.$queryRaw<{ installed: boolean }[]>`
    SELECT count(*) = 2 AS installed
    FROM pg_trigger
    WHERE tgenabled IN ('O', 'A')
      AND (
        (tgrelid = '"JournalEntry"'::regclass AND tgname = 'summa_journal_period')
        OR (tgrelid = '"JournalLine"'::regclass AND tgname = 'summa_journal_line_period')
      )
  `;
  if (!guards.installed) {
    return NextResponse.json(
      { error: "El bloqueo contable aún no está instalado. Ejecutá npm run db:push." },
      { status: 503 },
    );
  }

  const updatedBy = auth.user.email;
  const period = await prisma.accountingPeriod.upsert({
    where: { companyId_year_month: { companyId, year, month } },
    create: { companyId, year, month, closed, updatedBy },
    update: { closed, updatedBy },
  });
  return NextResponse.json({ period });
}
