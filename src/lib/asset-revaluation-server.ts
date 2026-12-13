import { prisma } from "@/lib/db";
import { pickFiscalRuleForDate } from "@/lib/asset-groups";
import { DEFAULT_COMPANY_ACTIVITY } from "@/lib/company-activities";
import {
  calculateRevaluationLine,
  coefficientForPeriod,
  decreeFiscalDefaults,
  depreciatedYears,
  depreciationMonths,
  sumRevaluationLines,
} from "@/lib/asset-revaluation";

function ymd(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function num(value: unknown): number {
  return Number(value);
}

export type BuiltRevaluationLine = {
  assetId: string;
  groupName: string;
  code: string;
  description: string;
  purchaseDate: string | null;
  residualPercent: number;
  residualFiscal: number;
  residualAccounting: number;
  accountingLifeYears: number;
  fiscalLifeYears: number;
  remainingYears: number;
  yearsDepreciated: number;
  depreciationMonths: number;
  netInitialFiscal: number;
  netInitialAccounting: number;
  coefficient: number;
  revaluedFiscal: number;
  revaluedAccounting: number;
  depreciationFiscal: number;
  depreciationAccounting: number;
  netFinalFiscal: number;
  netFinalAccounting: number;
  sortOrder: number;
};

export async function buildAssetRevaluation(args: {
  companyId: string;
  startDate: string;
  endDate: string;
  excludeId?: string;
}): Promise<
  | { error: string; status?: number }
  | { lines: BuiltRevaluationLine[]; totals: ReturnType<typeof sumRevaluationLines>; coefficient: number }
> {
  const company = await prisma.company.findUnique({
    where: { id: args.companyId },
    select: { activity: true, fiscalYearStart: true },
  });
  if (!company) return { error: "Empresa no encontrada", status: 404 };

  const year = Number(args.endDate.slice(0, 4));
  const coefficientRow = await prisma.revaluationCoefficient.findUnique({
    where: { companyId_year: { companyId: args.companyId, year } },
  });
  if (!coefficientRow) {
    return {
      error: `No hay coeficiente de revalúo cargado para el año ${year}.`,
      status: 400,
    };
  }
  const coefficient = coefficientForPeriod(
    args.endDate,
    num(coefficientRow.decemberCoefficient),
    num(coefficientRow.juneCoefficient),
  );

  const previous = await prisma.assetRevaluation.findFirst({
    where: {
      companyId: args.companyId,
      endDate: { lt: new Date(args.startDate) },
      ...(args.excludeId ? { id: { not: args.excludeId } } : {}),
    },
    orderBy: [{ endDate: "desc" }, { orderNumber: "desc" }],
    include: { lines: true },
  });
  const previousByAsset = new Map(
    (previous?.lines || []).map((line) => [line.assetId, line]),
  );

  const activity = company.activity || DEFAULT_COMPANY_ACTIVITY;
  const assets = await prisma.fixedAsset.findMany({
    where: { companyId: args.companyId },
    include: { group: { include: { fiscalRules: true } } },
    orderBy: [{ code: "asc" }],
  });

  const start = new Date(args.startDate);
  const end = new Date(args.endDate);
  const lines: BuiltRevaluationLine[] = [];

  for (const asset of assets) {
    const acquired = asset.invoiceDate || asset.createdAt;
    if (acquired.getTime() > end.getTime()) continue;
    if (
      asset.decommissioned &&
      asset.decommissionedAt &&
      asset.decommissionedAt.getTime() < start.getTime()
    ) {
      continue;
    }
    const acquisitionDate = asset.invoiceDate
      ? ymd(asset.invoiceDate)
      : ymd(asset.createdAt);
    const rule = pickFiscalRuleForDate(
      asset.group.fiscalRules,
      activity,
      asset.invoiceDate || acquired,
    ) as
      | {
          usefulLifeYears: number | null;
          residualPercent: unknown;
        }
      | null;
    const fallback = decreeFiscalDefaults(asset.group.code, asset.group.name);
    const residualPercent =
      rule?.residualPercent == null
        ? fallback.residualPercent
        : num(rule.residualPercent);
    const fiscalLifeYears =
      rule?.usefulLifeYears == null || rule.usefulLifeYears <= 0
        ? fallback.usefulLifeYears
        : rule.usefulLifeYears;
    const years = depreciatedYears({
      acquisitionDate,
      periodEnd: args.endDate,
      fiscalYearStart: company.fiscalYearStart || 1,
      computeFrom: asset.computeFrom,
    });
    const months = depreciationMonths({
      acquisitionDate,
      periodEnd: args.endDate,
      computeFrom: asset.computeFrom,
      yearsDepreciated: years,
    });
    const prior = previousByAsset.get(asset.id);
    const applyCoefficient = true;
    const calculated = calculateRevaluationLine({
      fiscalCost: num(asset.fiscalCostWithoutVat),
      accountingCost: num(asset.accountingCostWithoutVat),
      residualPercent,
      fiscalLifeYears,
      accountingLifeYears: asset.accountingUsefulLifeYears,
      coefficient,
      yearsDepreciated: years,
      depreciationMonths: months,
      applyCoefficient,
      openingFiscal: prior ? num(prior.netFinalFiscal) : null,
      openingAccounting: prior ? num(prior.netFinalAccounting) : null,
    });
    lines.push({
      assetId: asset.id,
      groupName: asset.group.name,
      code: asset.code,
      description: asset.description,
      purchaseDate: asset.invoiceDate ? ymd(asset.invoiceDate) : acquisitionDate,
      residualPercent,
      residualFiscal: calculated.residualFiscal,
      residualAccounting: calculated.residualAccounting,
      accountingLifeYears: asset.accountingUsefulLifeYears,
      fiscalLifeYears,
      remainingYears: calculated.remainingYears,
      yearsDepreciated: calculated.yearsDepreciated,
      depreciationMonths: calculated.depreciationMonths,
      netInitialFiscal: calculated.netInitialFiscal,
      netInitialAccounting: calculated.netInitialAccounting,
      coefficient,
      revaluedFiscal: calculated.revaluedFiscal,
      revaluedAccounting: calculated.revaluedAccounting,
      depreciationFiscal: calculated.depreciationFiscal,
      depreciationAccounting: calculated.depreciationAccounting,
      netFinalFiscal: calculated.netFinalFiscal,
      netFinalAccounting: calculated.netFinalAccounting,
      sortOrder: lines.length,
    });
  }

  lines.sort((a, b) => {
    const group = a.groupName.localeCompare(b.groupName, "es");
    if (group !== 0) return group;
    return a.code.localeCompare(b.code, "es", { numeric: true });
  });
  lines.forEach((line, index) => {
    line.sortOrder = index;
  });

  return { lines, totals: sumRevaluationLines(lines), coefficient };
}

export function serializeRevaluation(row: {
  id: string;
  companyId: string;
  formNumber: string;
  orderNumber: number;
  startDate: Date;
  endDate: Date;
  journals?: Array<{
    id: string;
    number: number | null;
    status: string;
    date: Date;
    memo: string | null;
    lines: Array<{
      debit: unknown;
      credit: unknown;
      account: { code: string; name: string };
    }>;
  }>;
  lines: Array<{
    id: string;
    assetId: string;
    groupName: string;
    code: string;
    description: string;
    purchaseDate: Date | null;
    residualPercent: unknown;
    residualFiscal: unknown;
    fiscalLifeYears: number;
    remainingYears: number;
    yearsDepreciated: number;
    depreciationMonths?: number;
    netInitialFiscal: unknown;
    netInitialAccounting: unknown;
    coefficient: unknown;
    revaluedFiscal: unknown;
    revaluedAccounting: unknown;
    depreciationFiscal: unknown;
    depreciationAccounting: unknown;
    netFinalFiscal: unknown;
    netFinalAccounting: unknown;
    sortOrder: number;
  }>;
}) {
  const lines = [...row.lines]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((line) => ({
      id: line.id,
      assetId: line.assetId,
      groupName: line.groupName,
      code: line.code,
      description: line.description,
      purchaseDate: line.purchaseDate ? ymd(line.purchaseDate) : null,
    residualPercent: num(line.residualPercent),
    residualFiscal: num(line.residualFiscal),
    residualAccounting: 0,
    accountingLifeYears: 0,
      fiscalLifeYears: line.fiscalLifeYears,
      remainingYears: line.remainingYears,
      yearsDepreciated: line.yearsDepreciated,
      depreciationMonths: line.depreciationMonths ?? 12,
      netInitialFiscal: num(line.netInitialFiscal),
      netInitialAccounting: num(line.netInitialAccounting),
      coefficient: num(line.coefficient),
      revaluedFiscal: num(line.revaluedFiscal),
      revaluedAccounting: num(line.revaluedAccounting),
      depreciationFiscal: num(line.depreciationFiscal),
      depreciationAccounting: num(line.depreciationAccounting),
      netFinalFiscal: num(line.netFinalFiscal),
      netFinalAccounting: num(line.netFinalAccounting),
      sortOrder: line.sortOrder,
    }));
  const totals = sumRevaluationLines(lines);
  const journal =
    (row.journals || []).find((item) => item.status === "POSTED" || item.status === "VOID") ||
    null;
  const status = journal?.status === "VOID" ? "VOID" : journal ? "POSTED" : "DRAFT";
  const amount = totals.depreciationAccounting;
  return {
    id: row.id,
    companyId: row.companyId,
    formNumber: row.formNumber,
    orderNumber: row.orderNumber,
    startDate: ymd(row.startDate),
    endDate: ymd(row.endDate),
    lines,
    totals,
    status,
    journal: journal
      ? {
          id: journal.id,
          number: journal.number,
          status: journal.status,
          date: ymd(journal.date),
          memo: journal.memo,
          lines: journal.lines.map((line) => ({
            code: line.account.code,
            name: line.account.name,
            debit: num(line.debit),
            credit: num(line.credit),
          })),
        }
      : {
          id: null,
          number: null,
          status: "DRAFT",
          date: ymd(row.endDate),
          memo: `Revalúo y depreciación ${row.formNumber}-${row.orderNumber}`,
          lines: [
            {
              code: "15.01",
              name: "Depreciaciones del ejercicio",
              debit: amount,
              credit: 0,
            },
            {
              code: "01.02.04.99",
              name: "(−) Depreciación acumulada",
              debit: 0,
              credit: amount,
            },
          ],
        },
  };
}

export const revaluationInclude = {
  lines: true,
  journals: {
    include: { lines: { include: { account: { select: { code: true, name: true } } } } },
  },
} as const;

export function revaluationStatus(
  journals: Array<{ status: string }> | undefined,
): "DRAFT" | "POSTED" | "VOID" {
  const journal = (journals || []).find(
    (item) => item.status === "POSTED" || item.status === "VOID",
  );
  if (journal?.status === "VOID") return "VOID";
  if (journal) return "POSTED";
  return "DRAFT";
}

export async function withRevaluationInputs<
  T extends {
    companyId: string;
    lines: Array<{
      assetId: string;
      residualPercent: number;
      residualAccounting?: number;
      accountingLifeYears?: number;
    }>;
  },
>(payload: T) {
  const assets = await prisma.fixedAsset.findMany({
    where: {
      companyId: payload.companyId,
      id: { in: payload.lines.map((line) => line.assetId) },
    },
    select: {
      id: true,
      accountingCostWithoutVat: true,
      accountingUsefulLifeYears: true,
    },
  });
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  return {
    ...payload,
    lines: payload.lines.map((line) => {
      const asset = byId.get(line.assetId);
      return {
        ...line,
        accountingLifeYears: asset?.accountingUsefulLifeYears ?? 0,
        residualAccounting: asset
          ? Math.round(
              (Number(asset.accountingCostWithoutVat) * line.residualPercent) /
                100,
            )
          : 0,
      };
    }),
  };
}

export function lineCreateData(line: BuiltRevaluationLine) {
  return {
    assetId: line.assetId,
    groupName: line.groupName,
    code: line.code,
    description: line.description,
    purchaseDate: line.purchaseDate ? new Date(line.purchaseDate) : null,
    residualPercent: line.residualPercent,
    residualFiscal: line.residualFiscal,
    fiscalLifeYears: line.fiscalLifeYears,
    remainingYears: line.remainingYears,
    yearsDepreciated: line.yearsDepreciated,
    depreciationMonths: line.depreciationMonths ?? 12,
    netInitialFiscal: line.netInitialFiscal,
    netInitialAccounting: line.netInitialAccounting,
    coefficient: line.coefficient,
    revaluedFiscal: line.revaluedFiscal,
    revaluedAccounting: line.revaluedAccounting,
    depreciationFiscal: line.depreciationFiscal,
    depreciationAccounting: line.depreciationAccounting,
    netFinalFiscal: line.netFinalFiscal,
    netFinalAccounting: line.netFinalAccounting,
    sortOrder: line.sortOrder,
  };
}
