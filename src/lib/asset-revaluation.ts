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
  months = 12,
): number {
  if (
    yearsDepreciated <= 0 ||
    life <= 0 ||
    yearsDepreciated > life ||
    months <= 0
  ) {
    return 0;
  }
  const remainingAtClose = Math.max(0, life - yearsDepreciated);
  return roundGs((revalued / (remainingAtClose + 1)) * (months / 12));
}

/** Meses depreciables del ejercicio. El primer año empieza el mes siguiente a la incorporación. */
export function depreciationMonths(args: {
  acquisitionDate: string;
  periodEnd: string;
  computeFrom: string;
  yearsDepreciated: number;
}): number {
  if (args.yearsDepreciated <= 0) return 0;
  if (args.yearsDepreciated > 1) return 12;
  if (args.computeFrom === "NEXT_FISCAL_PERIOD") return 12;
  const acquisitionYear = Number(args.acquisitionDate.slice(0, 4));
  const acquisitionMonth = Number(args.acquisitionDate.slice(5, 7));
  const startIndex = acquisitionYear * 12 + acquisitionMonth + 1;
  const endIndex =
    Number(args.periodEnd.slice(0, 4)) * 12 + Number(args.periodEnd.slice(5, 7));
  if (startIndex > endIndex) return 0;
  return Math.min(12, endIndex - startIndex + 1);
}

/** Vida útil y residual del Decreto 6105/2021 cuando el grupo no tiene regla vigente. */
export function decreeFiscalDefaults(
  code: string,
  name: string,
): { usefulLifeYears: number; residualPercent: number } {
  const key = `${code} ${name}`
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
  if (key.includes("informatic")) {
    return { usefulLifeYears: 2, residualPercent: 10 };
  }
  if (key.includes("automotor") || key.includes("vehiculo")) {
    return { usefulLifeYears: 5, residualPercent: 20 };
  }
  if (key.includes("construc")) {
    return { usefulLifeYears: 30, residualPercent: 20 };
  }
  if (key.includes("maquin") || key.includes("utilitar")) {
    return { usefulLifeYears: 10, residualPercent: 20 };
  }
  if (key.includes("mueble")) {
    return { usefulLifeYears: 5, residualPercent: 10 };
  }
  if (key.includes("herramient")) {
    return { usefulLifeYears: 5, residualPercent: 10 };
  }
  return { usefulLifeYears: 5, residualPercent: 20 };
}

export type RevaluationLineInput = {
  fiscalCost: number;
  accountingCost: number;
  residualPercent: number;
  fiscalLifeYears: number;
  accountingLifeYears: number;
  coefficient: number;
  yearsDepreciated: number;
  depreciationMonths?: number;
  applyCoefficient?: boolean;
  openingFiscal?: number | null;
  openingAccounting?: number | null;
};

export type RevaluationLineResult = {
  residualFiscal: number;
  residualAccounting: number;
  remainingYears: number;
  yearsDepreciated: number;
  depreciationMonths: number;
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
  const months = input.depreciationMonths ?? 12;
  const yearsDepreciated = months <= 0 ? 0 : input.yearsDepreciated;
  const factor = input.applyCoefficient ? input.coefficient : 1;
  const revaluedFiscal = roundGs(
    (netInitialFiscal - residualFiscal) * factor,
  );
  const revaluedAccounting = roundGs(
    (netInitialAccounting - residualAccounting) * factor,
  );
  const depreciationFiscal = depreciationQuota(
    revaluedFiscal,
    input.fiscalLifeYears,
    yearsDepreciated,
    months,
  );
  const depreciationAccounting = depreciationQuota(
    revaluedAccounting,
    input.accountingLifeYears,
    yearsDepreciated,
    months,
  );
  return {
    residualFiscal,
    residualAccounting,
    remainingYears: remainingYears(input.fiscalLifeYears, yearsDepreciated),
    yearsDepreciated,
    depreciationMonths: months,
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
  depreciationMonths?: number;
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
  months = 12,
): number {
  return depreciationQuota(revalued, life, yearsDepreciated, months);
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
      next.depreciationMonths ?? 12,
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
      next.depreciationMonths ?? 12,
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
