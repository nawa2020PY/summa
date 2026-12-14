import type { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { buildFinancialStatements, fiscalPeriods, type FiscalPeriod, type TrialRow } from "@/lib/financial-statements";
import { buildFinancialStatementPdf, financialPdfNames, type FinancialReportKey } from "@/lib/financial-statements-pdf";
import { reportPdfResponse } from "@/lib/report-pdf";
import { buildFinancialStatementsXlsx } from "@/lib/financial-statements-xlsx";

async function periodBalances(db: Prisma.TransactionClient, companyId: string, { from, to }: FiscalPeriod) {
  const [balances, closing, transfers] = await Promise.all([
    db.$queryRaw<(Omit<TrialRow, "opening" | "debit" | "credit"> & {
      opening: Prisma.Decimal; debit: Prisma.Decimal; credit: Prisma.Decimal;
    })[]>`
      WITH opening_date AS (
        SELECT MAX("date") AS day
        FROM "JournalEntry"
        WHERE "companyId" = ${companyId}
          AND status = 'POSTED' AND kind = 'APERTURA' AND "date" <= ${from}::date
      ), movements AS (
        SELECT a.code, a.name, l.debit, l.credit,
          (j."date" < ${from}::date OR
            (j."date" = ${from}::date AND j.kind = 'APERTURA')) AS opening
        FROM "JournalEntry" j
        JOIN "JournalLine" l ON l."journalId" = j.id
        JOIN "Account" a ON a.id = l."accountId" AND a."companyId" = j."companyId"
        CROSS JOIN opening_date o
        WHERE j."companyId" = ${companyId} AND j.status = 'POSTED'
          AND (o.day IS NULL OR j."date" >= o.day)
          AND j."date" <= ${to}::date
          AND (j."date" < ${from}::date OR j.kind <> 'CIERRE')
      )
      SELECT code, name,
        COALESCE(SUM(debit - credit) FILTER (WHERE opening), 0) AS opening,
        COALESCE(SUM(debit) FILTER (WHERE NOT opening), 0) AS debit,
        COALESCE(SUM(credit) FILTER (WHERE NOT opening), 0) AS credit
      FROM movements
      GROUP BY code, name
      ORDER BY code
    `,
    db.journalEntry.findFirst({
      where: { companyId, status: "POSTED", kind: "CIERRE", date: new Date(to) },
      select: { id: true },
    }),
    db.$queryRaw<{ dividends: Prisma.Decimal; accumulated: Prisma.Decimal }[]>`
      WITH candidates AS (
        SELECT DISTINCT j.id
        FROM "JournalEntry" j
        JOIN "JournalLine" l ON l."journalId" = j.id
        JOIN "Account" a ON a.id = l."accountId" AND a."companyId" = j."companyId"
        WHERE j."companyId" = ${companyId} AND j.status = 'POSTED'
          AND j."date" BETWEEN ${from}::date AND ${to}::date
          AND j.kind <> 'CIERRE'
          AND (j."date" <> ${from}::date OR j.kind <> 'APERTURA')
          AND a.code = '03.03.01'
      ), counterparties AS (
        SELECT l."journalId",
          SUM(l.credit - l.debit) FILTER (WHERE a.code = '03.03.01') AS accumulated,
          SUM(l.credit - l.debit) FILTER (WHERE a.code = '03.03.02') AS result,
          SUM(l.credit - l.debit) FILTER (WHERE a.code = '02.01.03.03') AS dividends,
          COUNT(DISTINCT a.code) FILTER (WHERE l.credit <> l.debit) AS accounts
        FROM candidates c
        JOIN "JournalLine" l ON l."journalId" = c.id
        JOIN "Account" a ON a.id = l."accountId" AND a."companyId" = ${companyId}
        GROUP BY l."journalId"
      )
      SELECT
        COALESCE(SUM(dividends) FILTER (WHERE accounts = 2 AND dividends = -accumulated), 0) AS dividends,
        COALESCE(SUM(accumulated) FILTER (WHERE accounts = 2 AND result = -accumulated), 0) AS accumulated
      FROM counterparties
    `,
  ]);
  return {
    closed: Boolean(closing),
    equityTransfers: { dividends: Number(transfers[0].dividends), accumulated: Number(transfers[0].accumulated) },
    rows: balances.map((row) => ({
      ...row, opening: Number(row.opening), debit: Number(row.debit), credit: Number(row.credit),
    })),
  };
}

export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (!hasPermission(user, "asientos")) {
    return NextResponse.json({ error: "Sin permiso de asientos." }, { status: 403 });
  }

  const params = request.nextUrl.searchParams;
  const companyId = params.get("companyId");
  const format = params.get("format");
  const selectedReport = params.get("report");
  const reportKind = selectedReport && Object.hasOwn(financialPdfNames, selectedReport)
    ? selectedReport as FinancialReportKey : null;
  const periods = fiscalPeriods(params.get("desde") ?? "", params.get("hasta") ?? "");
  if (!companyId || !periods) {
    return NextResponse.json({ error: "Seleccioná una empresa y un período fiscal válido de hasta un año." }, { status: 400 });
  }
  if (format === "pdf" && !reportKind) {
    return NextResponse.json({ error: "Seleccioná el informe a imprimir." }, { status: 400 });
  }
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId },
    select: {
      legalName: true, ruc: true, representativeName: true, accountantName: true,
      accountantDocument: true, auditorName: true, auditorDocument: true,
    },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });

  const report = await prisma.$transaction(async (db) => {
    const current = await periodBalances(db, companyId, periods.current);
    const previous = await periodBalances(db, companyId, periods.previous);
    return buildFinancialStatements(current, previous);
  }, { isolationLevel: "RepeatableRead" });
  if (format === "pdf" && reportKind) {
    const header = {
      legalName: company.legalName,
      ruc: company.ruc,
      representativeName: company.representativeName ?? "",
      accountantName: company.accountantName ?? "",
      accountantDocument: company.accountantDocument ?? "",
      auditor: { name: company.auditorName ?? "", document: company.auditorDocument ?? "" },
    };
    const pdf = buildFinancialStatementPdf(reportKind, header, periods, report);
    return reportPdfResponse(pdf, financialPdfNames[reportKind]);
  }
  if (format === "xlsx") {
    return new NextResponse(new Uint8Array(buildFinancialStatementsXlsx(company, periods, report)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="estados-financieros.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  }
  return NextResponse.json({ periods, ...report });
}
