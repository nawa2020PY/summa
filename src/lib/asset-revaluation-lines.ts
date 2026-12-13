import type { BuiltRevaluationLine } from "@/lib/asset-revaluation-server";

function num(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Conserva las filas editadas cuando corresponden a los bienes calculados. */
export function savedRevaluationLines(
  input: Array<Record<string, unknown>> | undefined,
  calculated: BuiltRevaluationLine[],
): { error: string } | { lines: BuiltRevaluationLine[] | null } {
  if (!input || input.length === 0) return { lines: null };
  const byAsset = new Map(calculated.map((line) => [line.assetId, line]));
  const lines: BuiltRevaluationLine[] = [];
  for (const [index, raw] of input.entries()) {
    const assetId = String(raw.assetId || "");
    const base = byAsset.get(assetId);
    if (!base) {
      return { error: "Hay filas que no corresponden a los bienes del cuadro." };
    }
    const fields = [
      "residualPercent",
      "residualFiscal",
      "netInitialFiscal",
      "netInitialAccounting",
      "coefficient",
      "revaluedFiscal",
      "revaluedAccounting",
      "depreciationFiscal",
      "depreciationAccounting",
      "netFinalFiscal",
      "netFinalAccounting",
    ] as const;
    const values: Record<(typeof fields)[number], number> = {
      residualPercent: base.residualPercent,
      residualFiscal: base.residualFiscal,
      netInitialFiscal: base.netInitialFiscal,
      netInitialAccounting: base.netInitialAccounting,
      coefficient: base.coefficient,
      revaluedFiscal: base.revaluedFiscal,
      revaluedAccounting: base.revaluedAccounting,
      depreciationFiscal: base.depreciationFiscal,
      depreciationAccounting: base.depreciationAccounting,
      netFinalFiscal: base.netFinalFiscal,
      netFinalAccounting: base.netFinalAccounting,
    };
    for (const field of fields) {
      const parsed = num(raw[field]);
      if (parsed == null) {
        return { error: "Hay importes inválidos en el cuadro." };
      }
      values[field] = parsed;
    }
    const fiscalLifeYears = num(raw.fiscalLifeYears);
    const remainingYears = num(raw.remainingYears);
    const yearsDepreciated = num(raw.yearsDepreciated);
    lines.push({
      ...base,
      ...values,
      fiscalLifeYears:
        fiscalLifeYears == null ? base.fiscalLifeYears : Math.round(fiscalLifeYears),
      remainingYears:
        remainingYears == null ? base.remainingYears : Math.round(remainingYears),
      yearsDepreciated:
        yearsDepreciated == null
          ? base.yearsDepreciated
          : Math.round(yearsDepreciated),
      depreciationMonths: base.depreciationMonths,
      sortOrder: index,
    });
  }
  return { lines };
}
