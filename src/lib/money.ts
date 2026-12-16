export function money(n: number | string | { toString(): string } | null | undefined) {
  if (n == null) return 0;
  return Number(typeof n === "object" ? n.toString() : n);
}

/** Redondeo a entero (guaraníes / importación Marangatu). */
export function roundPyg(n: number | string | { toString(): string } | null | undefined) {
  return Math.round(money(n));
}

export function formatPyg(n: number) {
  return new Intl.NumberFormat("es-PY", {
    style: "currency",
    currency: "PYG",
    maximumFractionDigits: 0,
  }).format(n);
}

export function reportCurrencyDecimals(currency: string | null | undefined): 0 | 2 {
  const code = currency?.trim().toUpperCase();
  return !code || code === "PYG" ? 0 : 2;
}

const reportAmounts = [
  new Intl.NumberFormat("es-PY", { maximumFractionDigits: 0 }),
  new Intl.NumberFormat("es-PY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
];

export function formatCurrencyReportAmount(value: number, currency?: string | null) {
  return reportAmounts[reportCurrencyDecimals(currency) === 0 ? 0 : 1].format(value);
}

/** Importe de lista según la moneda del comprobante. */
export function formatInvoiceListAmount(n: number, currency: string | null | undefined) {
  const code = currency?.trim().toUpperCase() || "PYG";
  return code === "PYG" ? formatPyg(n) : `${code} ${formatCurrencyReportAmount(n, code)}`;
}

/** Guaraníes: sin decimales. Otras monedas: hasta 4 decimales (coma). */
export function moneyDecimalsForCurrency(currency: string | null | undefined): number {
  const code = String(currency || "PYG").trim().toUpperCase();
  return code === "PYG" || code === "" ? 0 : 4;
}

/**
 * Parsea importe en formato paraguayo: miles con punto, decimales con coma
 * (ej. `72.397,75` o `130183,2502`).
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

export type MoneyTypingOpts = {
  /** Decimales permitidos tras la coma. 0 = solo enteros (PYG). */
  decimals?: number;
};

/**
 * Formatea mientras se escribe con separador de miles es-PY.
 * Con `decimals > 0` permite coma decimal (ej. `130.183,2502`).
 */
export function formatMoneyTyping(raw: string, opts?: MoneyTypingOpts): string {
  const maxDec = Math.max(0, Math.floor(opts?.decimals ?? 0));
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const neg = trimmed.startsWith("-");
  const body = (neg ? trimmed.slice(1) : trimmed).replace(/\u00a0/g, "");

  if (maxDec <= 0) {
    const digits = body.replace(/\D/g, "");
    if (!digits) return neg ? "-" : "";
    const intPart = digits.replace(/^0+(?=\d)/, "");
    const formatted = Number(intPart).toLocaleString("es-PY", {
      maximumFractionDigits: 0,
    });
    return neg ? `-${formatted}` : formatted;
  }

  // Permitir una sola coma decimal; el resto de no-dígitos se ignora en cada parte.
  const commaIdx = body.indexOf(",");
  const hasComma = commaIdx >= 0;
  const intRaw = hasComma ? body.slice(0, commaIdx) : body;
  const fracRaw = hasComma
    ? body.slice(commaIdx + 1).replace(/\D/g, "").slice(0, maxDec)
    : "";
  const intDigits = intRaw.replace(/\D/g, "");

  if (!intDigits && !hasComma) return neg ? "-" : "";

  const intNormalized = intDigits.replace(/^0+(?=\d)/, "") || "0";
  const intFormatted = Number(intNormalized).toLocaleString("es-PY", {
    maximumFractionDigits: 0,
  });
  const prefix = neg ? "-" : "";
  if (hasComma) return `${prefix}${intFormatted},${fracRaw}`;
  return `${prefix}${intFormatted}`;
}

export function formatMoneyDisplay(
  value: number | null | undefined,
  opts?: MoneyTypingOpts,
): string {
  if (value == null || Number.isNaN(value)) return "";
  const maxDec = Math.max(0, Math.floor(opts?.decimals ?? 0));
  return value.toLocaleString("es-PY", {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDec,
  });
}
