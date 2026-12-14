import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizeAccountingClose } from "@/lib/accounting-close-auth";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { prisma } from "@/lib/db";
import { FiscalYearClosingError, fiscalClosingView, writeFiscalYearClosing } from "@/lib/fiscal-year-closing";
import { guardMutation } from "@/lib/security";

const inputSchema = z.object({
  companyId: z.string().min(1),
  year: z.number().int().min(1900).max(9998),
  resultAccountId: z.string().min(1),
  post: z.boolean(),
});

async function handleGet(request: NextRequest) {
  const companyId = request.nextUrl.searchParams.get("companyId") ?? "";
  const auth = await authorizeAccountingClose(companyId);
  if (auth.error) return auth.error;

  const [closings, accounts, periods] = await Promise.all([
    prisma.fiscalYearClosing.findMany({
      where: { companyId }, orderBy: { year: "desc" }, include: fiscalClosingView,
    }),
    prisma.account.findMany({
      where: { companyId, active: true, type: "IMPUTABLE", requiresAuxiliary: false, code: { startsWith: "03." } },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true },
    }),
    prisma.accountingPeriod.findMany({
      where: { companyId, closed: true },
      select: { year: true, month: true },
    }),
  ]);
  return NextResponse.json({ closings, accounts, periods });
}

async function post(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const input = inputSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return NextResponse.json({ error: "Indicá el ejercicio y la cuenta de resultado." }, { status: 400 });
  }

  const auth = await authorizeAccountingClose(input.data.companyId);
  if (auth.error) return auth.error;
  try {
    const closing = await prisma.$transaction(
      (tx) => writeFiscalYearClosing(tx, input.data, auth.user),
      { timeout: 30000 },
    );
    return NextResponse.json({ closing });
  } catch (error) {
    if (error instanceof FiscalYearClosingError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}

export const POST = withCompanyAccess(withAccountingPeriodError(post));

export const GET = withCompanyAccess(handleGet);
