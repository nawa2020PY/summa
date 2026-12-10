export function money(n: number | string | { toString(): string } | null | undefined) {
  if (n == null) return 0;
  return Number(typeof n === "object" ? n.toString() : n);
}

export function formatPyg(n: number) {
  return new Intl.NumberFormat("es-PY", {
    style: "currency",
    currency: "PYG",
    maximumFractionDigits: 0,
  }).format(n);
}

/** Parsea importe tipeado en formato PY (puntos de miles, coma decimal). */
export function parseMoneyInput(raw: string): number | null {
  const trimmed = raw.trim().replace(/\s/g, "");
  if (!trimmed || trimmed === "-" || trimmed === ",") return null;
  let normalized: string;
  if (trimmed.includes(",")) {
    normalized = trimmed.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(trimmed)) {
    normalized = trimmed.replace(/\./g, "");
  } else {
    normalized = trimmed.replace(/\./g, "");
  }
  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  return n;
}

/**
 * Formatea mientras se escribe con separador de miles es-PY.
 * Ej.: «1100000» → «1.100.000». Permite signo «-» (redondeo).
 */
export function formatMoneyTyping(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const neg = trimmed.startsWith("-");
  const digits = trimmed.replace(/\D/g, "");
  if (!digits) return neg ? "-" : "";
  const intPart = digits.replace(/^0+(?=\d)/, "");
  const formatted = Number(intPart).toLocaleString("es-PY", {
    maximumFractionDigits: 0,
  });
  return neg ? `-${formatted}` : formatted;
}

export function formatMoneyDisplay(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "";
  return value.toLocaleString("es-PY", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
}
