import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { authorizeAccountingClose } from "@/lib/accounting-close-auth";
import { guardMutation } from "@/lib/security";

const periodInput = z.object({
  companyId: z.string().min(1),
  year: z.number().int().min(1900).max(9999),
  month: z.number().int().min(1).max(12),
  closed: z.boolean(),
});

async function handleGet(request: NextRequest) {
  const companyId = request.nextUrl.searchParams.get("companyId") ?? "";
  const auth = await authorizeAccountingClose(companyId);
  if (auth.error) return auth.error;

  const periods = await prisma.accountingPeriod.findMany({
    where: { companyId, updatedBy: { not: null } },
    orderBy: [{ year: "desc" }, { month: "desc" }],
  });
  return NextResponse.json({ periods });
}

async function post(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const input = periodInput.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return NextResponse.json({ error: "Revisá el mes y el año del período." }, { status: 400 });
  }

  const { companyId, year, month, closed } = input.data;
  const auth = await authorizeAccountingClose(companyId);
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

export const POST = withCompanyAccess(withAccountingPeriodError(post));

export const GET = withCompanyAccess(handleGet);
