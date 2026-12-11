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

/**
 * Parsea importe en formato paraguayo: miles con punto, decimales con coma
 * (ej. `72.397,75` o `72397,75`).
 *
 * También acepta la serialización numérica de Excel/JS (`72397.75`), donde el
 * punto es decimal — no confundir con separador de miles.
 */
export function parseMoneyInput(raw: string): number | null {
  const trimmed = raw.trim().replace(/\u00a0/g, "").replace(/\s/g, "");
  if (!trimmed || trimmed === "-" || trimmed === "," || trimmed === ".") {
    return null;
  }

  let normalized: string;
  if (trimmed.includes(",")) {
    // PY: la última coma es decimal; los puntos son miles.
    const lastComma = trimmed.lastIndexOf(",");
    const intPart = trimmed.slice(0, lastComma).replace(/\./g, "");
    const fracPart = trimmed.slice(lastComma + 1).replace(/\D/g, "");
    normalized = fracPart.length ? `${intPart}.${fracPart}` : intPart;
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(trimmed)) {
    // Solo miles PY: 1.100.000 / 98.850
    normalized = trimmed.replace(/\./g, "");
  } else if (/^-?\d+\.\d+$/.test(trimmed)) {
    // Un solo punto con parte decimal → número Excel/JS, no tipeo PY.
    normalized = trimmed;
  } else {
    normalized = trimmed.replace(/[^\d-]/g, "");
  }

  if (!normalized || normalized === "-" || normalized === ".") return null;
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
