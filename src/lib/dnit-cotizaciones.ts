import type { QuoteCurrencyCode } from "@/lib/currencies";

/**
 * URL por defecto del historial de cotizaciones DNIT (ex SET).
 * Prioridad de resolución: URL de la empresa → `SUMMA_DNIT_COTIZACIONES_URL` → este default.
 */
export const DNIT_COTIZACIONES_URL_DEFAULT =
  "https://www.dnit.gov.py/web/portal-institucional/cotizaciones";

/** @deprecated Preferí `getDnitCotizacionesUrl()`; se mantiene por compatibilidad. */
export const DNIT_COTIZACIONES_URL = DNIT_COTIZACIONES_URL_DEFAULT;

/** Valida y normaliza una URL de cotizaciones (sin barra final). */
export function normalizeDnitUrl(raw: string | null | undefined): string | null {
  const s = raw?.trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

/**
 * Resuelve la URL a consultar.
 * 1) `companyUrl` (campo Empresas)
 * 2) `SUMMA_DNIT_COTIZACIONES_URL` en el entorno
 * 3) default oficial DNIT
 */
export function getDnitCotizacionesUrl(options?: {
  companyUrl?: string | null;
  env?: NodeJS.ProcessEnv;
}): string {
  const env = options?.env ?? process.env;
  return (
    normalizeDnitUrl(options?.companyUrl) ||
    normalizeDnitUrl(env.SUMMA_DNIT_COTIZACIONES_URL) ||
    DNIT_COTIZACIONES_URL_DEFAULT
  );
}

const MONTH_NAME_TO_NUM: Record<string, number> = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

/** Orden de monedas en la tabla DNIT (pares Compra/Venta). */
const DNIT_CURRENCY_COLUMNS: Record<QuoteCurrencyCode, number> = {
  USD: 0, // DÓLAR
  BRL: 1, // REAL
  ARS: 2, // PESO ARG.
  EUR: 4, // EURO (salta YEN en col 3)
};

export type DnitDayRate = {
  day: number;
  buy: number | null;
  sell: number | null;
};

export type DnitFetchResult = {
  source: "dnit";
  url: string;
  year: number;
  month: number;
  currency: QuoteCurrencyCode;
  days: DnitDayRate[];
  filledDays: number;
};

/** Interpreta montos DNIT (castellano `6.441,71` o inglés `6,441.71`). */
export function parseDnitNumber(raw: string): number | null {
  const s = raw.replace(/\u00a0/g, " ").trim();
  if (!s || /^n\.?d\.?$/i.test(s) || s === "-" || s === "—" || s === "&nbsp;") {
    return null;
  }
  const cleaned = s.replace(/\s/g, "");
  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");
  let normalized: string;
  if (lastComma > lastDot) {
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (lastDot > lastComma) {
    normalized = cleaned.replace(/,/g, "");
  } else if (lastComma >= 0) {
    normalized = cleaned.replace(",", ".");
  } else {
    normalized = cleaned;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function stripTags(html: string) {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function cellTexts(rowHtml: string): string[] {
  const cells: string[] = [];
  const re = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rowHtml))) {
    cells.push(stripTags(m[1]));
  }
  return cells;
}

/**
 * Extrae compra/venta de un mes/moneda desde el HTML de la página DNIT.
 * Si el mes no está publicado, devuelve lista vacía.
 */
export function parseDnitHtml(
  html: string,
  year: number,
  month: number,
  currency: QuoteCurrencyCode,
): DnitDayRate[] {
  const col = DNIT_CURRENCY_COLUMNS[currency];
  if (col == null) return [];

  const sectionRe =
    /data-analytics-asset-title="Tipos de cambios del mes de\s+([^"]+?)\s+(\d{4})"/gi;
  const sections: Array<{ month: number; year: number; start: number }> = [];
  let sm: RegExpExecArray | null;
  while ((sm = sectionRe.exec(html))) {
    const name = sm[1].trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    const y = Number(sm[2]);
    const monthNum = MONTH_NAME_TO_NUM[name];
    if (!monthNum || !Number.isFinite(y)) continue;
    sections.push({ month: monthNum, year: y, start: sm.index });
  }

  const target = sections.find((s) => s.year === year && s.month === month);
  if (!target) return [];

  const nextStarts = sections.map((s) => s.start).filter((i) => i > target.start);
  const end = nextStarts.length ? Math.min(...nextStarts) : html.length;
  const chunk = html.slice(target.start, end);
  const tableMatch = chunk.match(/<table\b[^>]*class="table"[^>]*>([\s\S]*?)<\/table>/i);
  if (!tableMatch) return [];

  const tbodyMatch = tableMatch[1].match(/<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i);
  const bodyHtml = tbodyMatch ? tbodyMatch[1] : tableMatch[1];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  const byDay = new Map<number, DnitDayRate>();

  let rm: RegExpExecArray | null;
  while ((rm = rowRe.exec(bodyHtml))) {
    const cells = cellTexts(rm[1]);
    if (cells.length < 3) continue;
    const day = Number(cells[0].replace(/\D/g, ""));
    if (!Number.isInteger(day) || day < 1 || day > 31) continue;
    const buyIdx = 1 + col * 2;
    const sellIdx = buyIdx + 1;
    if (sellIdx >= cells.length) continue;
    byDay.set(day, {
      day,
      buy: parseDnitNumber(cells[buyIdx]),
      sell: parseDnitNumber(cells[sellIdx]),
    });
  }

  return [...byDay.values()].sort((a, b) => a.day - b.day);
}

let htmlCache: { at: number; url: string; html: string } | null = null;
const CACHE_MS = 5 * 60 * 1000;

export async function fetchDnitHtml(options?: {
  force?: boolean;
  url?: string;
  companyUrl?: string | null;
  fetcher?: typeof fetch;
}): Promise<string> {
  const url = options?.url || getDnitCotizacionesUrl({ companyUrl: options?.companyUrl });
  const now = Date.now();
  if (
    !options?.force &&
    htmlCache &&
    htmlCache.url === url &&
    now - htmlCache.at < CACHE_MS
  ) {
    return htmlCache.html;
  }
  const fetcher = options?.fetcher || fetch;
  const res = await fetcher(url, {
    headers: {
      accept: "text/html,application/xhtml+xml",
      "user-agent": "SummaCotizaciones/1.0 (+https://summa.local; contabilidad PY)",
    },
    signal: AbortSignal.timeout(45_000),
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`DNIT respondió ${res.status}`);
  }
  const html = await res.text();
  if (!html.includes("Tipos de cambios del mes")) {
    throw new Error("La página DNIT no trae tablas de cotizaciones reconocibles");
  }
  htmlCache = { at: now, url, html };
  return html;
}

/** Limpia caché (tests). */
export function clearDnitHtmlCache() {
  htmlCache = null;
}

export async function fetchDnitRates(
  year: number,
  month: number,
  currency: QuoteCurrencyCode,
  options?: {
    force?: boolean;
    url?: string;
    companyUrl?: string | null;
    fetcher?: typeof fetch;
    html?: string;
  },
): Promise<DnitFetchResult> {
  const resolvedUrl =
    options?.url || getDnitCotizacionesUrl({ companyUrl: options?.companyUrl });
  const html =
    options?.html ??
    (await fetchDnitHtml({
      force: options?.force,
      url: resolvedUrl,
      fetcher: options?.fetcher,
    }));
  const days = parseDnitHtml(html, year, month, currency);
  return {
    source: "dnit",
    url: resolvedUrl,
    year,
    month,
    currency,
    days,
    filledDays: days.filter((d) => d.buy != null || d.sell != null).length,
  };
}
