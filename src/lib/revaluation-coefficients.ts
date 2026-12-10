/** Helpers del maestro Coeficiente de Revalúo. */

export const REVALUATION_YEAR_MIN = 1990;
export const REVALUATION_YEAR_MAX = 2100;

export function validateRevaluationYear(year: number): string | null {
  if (!Number.isInteger(year)) return "El año debe ser un número entero.";
  if (year < REVALUATION_YEAR_MIN || year > REVALUATION_YEAR_MAX) {
    return `El año debe estar entre ${REVALUATION_YEAR_MIN} y ${REVALUATION_YEAR_MAX}.`;
  }
  return null;
}

export function validateCoefficient(value: number, label: string): string | null {
  if (typeof value !== "number" || Number.isNaN(value)) {
    return `${label} debe ser un número.`;
  }
  if (!Number.isFinite(value)) return `${label} no es válido.`;
  if (value <= 0) return `${label} debe ser mayor que cero.`;
  if (value > 1000) return `${label} es demasiado alto.`;
  return null;
}

export function formatCoefficient(value: number | string | null | undefined): string {
  if (value == null || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(n)) return String(value);
  return n.toLocaleString("es-PY", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 8,
  });
}

export function parseCoefficientInput(raw: string): number | null {
  const trimmed = raw.trim().replace(",", ".");
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  return n;
}
