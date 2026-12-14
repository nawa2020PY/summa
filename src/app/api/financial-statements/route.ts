import { withCompanyAccess } from "@/lib/company-route-access";
import type { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { balanceLayout, buildFinancialStatements, fiscalPeriods, type FiscalPeriod, type TrialRow } from "@/lib/financial-statements";
import { buildFinancialStatementPdf, financialPdfNames, type FinancialReportKey } from "@/lib/financial-statements-pdf";
import { reportPdfResponse } from "@/lib/report-pdf";
import type { InventoryStockFile } from "@/lib/inventory-stock";
import { inventoryNoteField, maxNoteLength, noteFields, type FinancialNotes } from "@/lib/financial-notes";

function notePeriod(companyId: string, period: FiscalPeriod) {
  return { companyId, from: new Date(period.from), to: new Date(period.to) };
}

async function handlePut(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (!hasPermission(user, "asientos")) return NextResponse.json({ error: "Sin permiso de asientos." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const periods = body && typeof body.desde === "string" && typeof body.hasta === "string"
    ? fiscalPeriods(body.desde, body.hasta) : null;
  if (!periods || typeof body.companyId !== "string" || !body.sections ||
      typeof body.sections !== "object" || Array.isArray(body.sections)) {
    return NextResponse.json({ error: "Seleccioná una empresa y un período válido." }, { status: 400 });
  }
  const sections: FinancialNotes = {};
  for (const [key, label] of [...noteFields, inventoryNoteField]) {
    const value = body.sections[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.length > maxNoteLength ||
        /[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(value)) {
      return NextResponse.json({ error: `Revisá el texto de ${label} (máximo ${maxNoteLength} caracteres).` }, { status: 400 });
    }
    sections[key] = value.trim();
  }
  const company = await prisma.company.findFirst({
    where: { id: body.companyId, subscriptionId: user.subscriptionId },
    select: { id: true },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });
  const key = notePeriod(company.id, periods.current);
  const [saved] = await prisma.$queryRaw<{ sections: FinancialNotes }[]>`
    INSERT INTO "FinancialNote" ("companyId", "from", "to", "sections", "updatedAt")
    VALUES (${key.companyId}, ${periods.current.from}::date, ${periods.current.to}::date, ${JSON.stringify(sections)}::jsonb, CURRENT_TIMESTAMP)
    ON CONFLICT ("companyId", "from", "to") DO UPDATE
    SET sections = "FinancialNote".sections::jsonb || EXCLUDED.sections::jsonb, "updatedAt" = CURRENT_TIMESTAMP
    RETURNING sections
  `;
  return NextResponse.json({ notes: saved.sections });
}
import { buildFinancialStatementsXlsx } from "@/lib/financial-statements-xlsx";

async function periodBalances(db: Prisma.TransactionClient, companyId: string, { from, to }: FiscalPeriod) {
  const [balances, closing, transfers, exchange] = await Promise.all([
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
    db.$queryRaw<{
      gain: Prisma.Decimal; loss: Prisma.Decimal; invalid: bigint;
      other_gain: Prisma.Decimal; other_loss: Prisma.Decimal;
      other_accounts: { code: string; adjustment: number }[];
    }[]>`
      WITH posted_revaluations AS (
        SELECT j.id, r.id AS revaluation_id
        FROM "JournalEntry" j
        LEFT JOIN "CurrencyRevaluation" r ON r.id = j."currencyRevaluationId"
          AND r."companyId" = j."companyId" AND r."date" = j."date"
        WHERE j."companyId" = ${companyId} AND j.status = 'POSTED' AND j.kind = 'NORMAL'
          AND j."date" BETWEEN ${from}::date AND ${to}::date
          AND j.origin = 'REVALUO_MONEDA_EXTRANJERA'
      ), amounts AS (
        SELECT l.kind, a.code, l."targetAmount" - l."carryingAmount" AS adjustment
        FROM posted_revaluations j
        JOIN "CurrencyRevaluationLine" l ON l."revaluationId" = j.revaluation_id
        JOIN "Account" a ON a.id = l."accountId" AND a."companyId" = ${companyId}
      )
      SELECT COALESCE(SUM(GREATEST(adjustment, 0)) FILTER (WHERE kind = 'CASH'), 0) AS gain,
        COALESCE(SUM(GREATEST(-adjustment, 0)) FILTER (WHERE kind = 'CASH'), 0) AS loss,
        COALESCE(SUM(GREATEST(adjustment, 0)) FILTER (WHERE kind <> 'CASH'), 0) AS other_gain,
        COALESCE(SUM(GREATEST(-adjustment, 0)) FILTER (WHERE kind <> 'CASH'), 0) AS other_loss,
        (SELECT COUNT(*) FROM posted_revaluations WHERE revaluation_id IS NULL) AS invalid,
        COALESCE((SELECT json_agg(grouped)
          FROM (SELECT code, SUM(adjustment) AS adjustment FROM amounts WHERE kind <> 'CASH' GROUP BY code) grouped
          WHERE grouped.adjustment <> 0), '[]'::json) AS other_accounts
      FROM amounts
    `,
  ]);
  return {
    closed: Boolean(closing),
    equityTransfers: { dividends: Number(transfers[0].dividends), accumulated: Number(transfers[0].accumulated) },
    cashExchange: {
      gain: Number(exchange[0].gain), loss: Number(exchange[0].loss), invalid: Number(exchange[0].invalid),
      nonCash: {
        gain: Number(exchange[0].other_gain), loss: Number(exchange[0].other_loss),
        accounts: exchange[0].other_accounts.map(({ code, adjustment }) => ({ code, adjustment: Number(adjustment) })),
      },
    },
    rows: balances.map((row) => ({
      ...row, opening: Number(row.opening), debit: Number(row.debit), credit: Number(row.credit),
    })),
  };
}

async function handleGet(request: NextRequest) {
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
      activity: true, address: true, city: true,
    },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });

  const { report, notes, stock } = await prisma.$transaction(async (db) => {
    const current = await periodBalances(db, companyId, periods.current);
    const previous = await periodBalances(db, companyId, periods.previous);
    const saved = !reportKind || reportKind === "notes" || reportKind === "inventory" || format === "xlsx"
      ? await db.financialNote.findUnique({ where: { companyId_from_to: notePeriod(companyId, periods.current) } })
      : null;
    const inventory = !reportKind || reportKind === "inventory" || format === "xlsx"
      ? await db.inventoryStockFile.findFirst({
        where: { companyId, cutoff: new Date(periods.current.to) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, filename: true, rows: true },
      }) : null;
    return {
      report: buildFinancialStatements(current, previous),
      stock: inventory && { ...inventory, rows: inventory.rows as InventoryStockFile["rows"] },
      notes: {
        entity: [company.activity, company.address, company.city].filter(Boolean).join(" · "),
        ...(saved?.sections as FinancialNotes | undefined),
      },
    };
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
    const pdf = buildFinancialStatementPdf(reportKind, header, periods, report, notes, stock);
    return reportPdfResponse(pdf, financialPdfNames[reportKind]);
  }
  if (format === "xlsx") {
    return new NextResponse(new Uint8Array(buildFinancialStatementsXlsx(company, periods, report, notes, stock)), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="estados-financieros.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  }
  return NextResponse.json({ periods, ...report, notes, stock });
}

export const PUT = withCompanyAccess(handlePut);
export const GET = withCompanyAccess(handleGet);
