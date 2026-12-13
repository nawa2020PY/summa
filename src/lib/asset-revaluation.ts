/** Cálculo del cuadro de revalúo y depreciación de bienes de uso. */

export function roundGs(value: number): number {
  return Math.round(value);
}

export function fiscalYearIndex(isoDate: string, startMonth: number): number {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const start = startMonth >= 1 && startMonth <= 12 ? startMonth : 1;
  return month < start ? year - 1 : year;
}

export function depreciatedYears(args: {
  acquisitionDate: string;
  periodEnd: string;
  fiscalYearStart: number;
  computeFrom: string;
}): number {
  const first =
    fiscalYearIndex(args.acquisitionDate, args.fiscalYearStart) +
    (args.computeFrom === "NEXT_FISCAL_PERIOD" ? 1 : 0);
  const current = fiscalYearIndex(args.periodEnd, args.fiscalYearStart);
  if (current < first) return 0;
  return current - first + 1;
}

export function coefficientForPeriod(
  endDate: string,
  decemberCoefficient: number,
  juneCoefficient: number,
): number {
  const month = Number(endDate.slice(5, 7));
  return month === 6 ? juneCoefficient : decemberCoefficient;
}

export function defaultFiscalPeriod(
  year: number,
  startMonth: number,
): { startDate: string; endDate: string } {
  const start = startMonth >= 1 && startMonth <= 12 ? startMonth : 1;
  const startDate = `${year}-${String(start).padStart(2, "0")}-01`;
  const endMonth = start === 1 ? 12 : start - 1;
  const endYear = start === 1 ? year : year + 1;
  const endDay = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
  const endDate = `${endYear}-${String(endMonth).padStart(2, "0")}-${String(endDay).padStart(2, "0")}`;
  return { startDate, endDate };
}

function remainingYears(life: number, yearsDepreciated: number): number {
  if (yearsDepreciated <= 0) return Math.max(0, life);
  return Math.max(0, life - yearsDepreciated);
}

function depreciationQuota(
  revalued: number,
  life: number,
  yearsDepreciated: number,
): number {
  if (yearsDepreciated <= 0 || life <= 0 || yearsDepreciated > life) return 0;
  const remainingAtClose = Math.max(0, life - yearsDepreciated);
  return roundGs(revalued / (remainingAtClose + 1));
}

export type RevaluationLineInput = {
  fiscalCost: number;
  accountingCost: number;
  residualPercent: number;
  fiscalLifeYears: number;
  accountingLifeYears: number;
  coefficient: number;
  yearsDepreciated: number;
  openingFiscal?: number | null;
  openingAccounting?: number | null;
};

export type RevaluationLineResult = {
  residualFiscal: number;
  residualAccounting: number;
  remainingYears: number;
  yearsDepreciated: number;
  netInitialFiscal: number;
  netInitialAccounting: number;
  revaluedFiscal: number;
  revaluedAccounting: number;
  depreciationFiscal: number;
  depreciationAccounting: number;
  netFinalFiscal: number;
  netFinalAccounting: number;
};

export function calculateRevaluationLine(
  input: RevaluationLineInput,
): RevaluationLineResult {
  const residualFiscal = roundGs(
    (input.fiscalCost * input.residualPercent) / 100,
  );
  const residualAccounting = roundGs(
    (input.accountingCost * input.residualPercent) / 100,
  );
  const netInitialFiscal = input.openingFiscal ?? input.fiscalCost;
  const netInitialAccounting = input.openingAccounting ?? input.accountingCost;
  const revaluedFiscal = roundGs(
    (netInitialFiscal - residualFiscal) * input.coefficient,
  );
  const revaluedAccounting = roundGs(
    (netInitialAccounting - residualAccounting) * input.coefficient,
  );
  const depreciationFiscal = depreciationQuota(
    revaluedFiscal,
    input.fiscalLifeYears,
    input.yearsDepreciated,
  );
  const depreciationAccounting = depreciationQuota(
    revaluedAccounting,
    input.accountingLifeYears,
    input.yearsDepreciated,
  );
  return {
    residualFiscal,
    residualAccounting,
    remainingYears: remainingYears(
      input.fiscalLifeYears,
      input.yearsDepreciated,
    ),
    yearsDepreciated: input.yearsDepreciated,
    netInitialFiscal,
    netInitialAccounting,
    revaluedFiscal,
    revaluedAccounting,
    depreciationFiscal,
    depreciationAccounting,
    netFinalFiscal: revaluedFiscal + residualFiscal - depreciationFiscal,
    netFinalAccounting:
      revaluedAccounting + residualAccounting - depreciationAccounting,
  };
}

export type RevaluationEditableField =
  | "residualFiscal"
  | "netInitialFiscal"
  | "netInitialAccounting"
  | "coefficient"
  | "depreciationFiscal"
  | "depreciationAccounting";

export type EditableRevaluationLine = {
  residualFiscal: number;
  residualAccounting: number;
  fiscalLifeYears: number;
  accountingLifeYears: number;
  yearsDepreciated: number;
  netInitialFiscal: number;
  netInitialAccounting: number;
  coefficient: number;
  revaluedFiscal: number;
  revaluedAccounting: number;
  depreciationFiscal: number;
  depreciationAccounting: number;
  netFinalFiscal: number;
  netFinalAccounting: number;
};

function quota(
  revalued: number,
  life: number,
  yearsDepreciated: number,
): number {
  return depreciationQuota(revalued, life, yearsDepreciated);
}

/** Recalcula las columnas dependientes cuando se edita una celda resaltada. */
export function applyRevaluationEdit<T extends EditableRevaluationLine>(
  line: T,
  field: RevaluationEditableField,
  value: number,
): T {
  const next = { ...line, [field]: value };
  if (field === "depreciationFiscal") {
    next.netFinalFiscal =
      next.revaluedFiscal + next.residualFiscal - next.depreciationFiscal;
    return next;
  }
  if (field === "depreciationAccounting") {
    next.netFinalAccounting =
      next.revaluedAccounting +
      next.residualAccounting -
      next.depreciationAccounting;
    return next;
  }

  const fiscalSide =
    field === "residualFiscal" ||
    field === "netInitialFiscal" ||
    field === "coefficient";
  const accountingSide =
    field === "netInitialAccounting" || field === "coefficient";

  if (fiscalSide) {
    next.revaluedFiscal = roundGs(
      (next.netInitialFiscal - next.residualFiscal) * next.coefficient,
    );
    next.depreciationFiscal = quota(
      next.revaluedFiscal,
      next.fiscalLifeYears,
      next.yearsDepreciated,
    );
    next.netFinalFiscal =
      next.revaluedFiscal + next.residualFiscal - next.depreciationFiscal;
  }
  if (accountingSide) {
    next.revaluedAccounting = roundGs(
      (next.netInitialAccounting - next.residualAccounting) * next.coefficient,
    );
    next.depreciationAccounting = quota(
      next.revaluedAccounting,
      next.accountingLifeYears,
      next.yearsDepreciated,
    );
    next.netFinalAccounting =
      next.revaluedAccounting +
      next.residualAccounting -
      next.depreciationAccounting;
  }
  return next;
}

export function sumRevaluationLines(
  lines: Array<{
    netInitialFiscal: number;
    netInitialAccounting: number;
    revaluedFiscal: number;
    revaluedAccounting: number;
    depreciationFiscal: number;
    depreciationAccounting: number;
    netFinalFiscal: number;
    netFinalAccounting: number;
  }>,
) {
  return lines.reduce(
    (acc, line) => ({
      netInitialFiscal: acc.netInitialFiscal + line.netInitialFiscal,
      netInitialAccounting:
        acc.netInitialAccounting + line.netInitialAccounting,
      revaluedFiscal: acc.revaluedFiscal + line.revaluedFiscal,
      revaluedAccounting: acc.revaluedAccounting + line.revaluedAccounting,
      depreciationFiscal: acc.depreciationFiscal + line.depreciationFiscal,
      depreciationAccounting:
        acc.depreciationAccounting + line.depreciationAccounting,
      netFinalFiscal: acc.netFinalFiscal + line.netFinalFiscal,
      netFinalAccounting: acc.netFinalAccounting + line.netFinalAccounting,
    }),
    {
      netInitialFiscal: 0,
      netInitialAccounting: 0,
      revaluedFiscal: 0,
      revaluedAccounting: 0,
      depreciationFiscal: 0,
      depreciationAccounting: 0,
      netFinalFiscal: 0,
      netFinalAccounting: 0,
    },
  );
}
