import { money } from "@/lib/money";

export type ExchangeRateSide = "buy" | "sell";

/** Compras usan venta; ventas usan compra. */
export function invoiceExchangeSide(
  kind: "PURCHASE" | "SALE",
): ExchangeRateSide {
  return kind === "PURCHASE" ? "sell" : "buy";
}

export type RateDayCandidate = {
  year: number;
  month: number;
  day: number;
  buy: number | null;
  sell: number | null;
};

export type PickedExchangeRate = {
  rate: number;
  year: number;
  month: number;
  day: number;
  /** true si no era el día exacto sino el anterior inmediato con tasa. */
  fallback: boolean;
  asOfDate: string;
};

function ymdKey(year: number, month: number, day: number) {
  return year * 10_000 + month * 100 + day;
}

function toIsoDate(year: number, month: number, day: number) {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function parseIsoDate(date: string): {
  year: number;
  month: number;
  day: number;
} | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!(year >= 2000 && month >= 1 && month <= 12 && day >= 1 && day <= 31)) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * Elige la tasa del día pedido; si falta, la del día anterior inmediato
 * (mismo mes u otros períodos previos) que tenga valor en el lado indicado.
 */
export function pickNearestExchangeRate(
  candidates: RateDayCandidate[],
  asOf: { year: number; month: number; day: number },
  side: ExchangeRateSide,
): PickedExchangeRate | null {
  const asOfKey = ymdKey(asOf.year, asOf.month, asOf.day);
  const usable = candidates
    .map((c) => {
      const raw = side === "buy" ? c.buy : c.sell;
      if (raw == null || Number.isNaN(Number(raw))) return null;
      const rate = money(raw);
      if (!(rate > 0)) return null;
      const key = ymdKey(c.year, c.month, c.day);
      if (key > asOfKey) return null;
      return { ...c, rate, key };
    })
    .filter((c): c is NonNullable<typeof c> => c != null)
    .sort((a, b) => b.key - a.key);

  const best = usable[0];
  if (!best) return null;
  return {
    rate: best.rate,
    year: best.year,
    month: best.month,
    day: best.day,
    fallback: best.key !== asOfKey,
    asOfDate: toIsoDate(best.year, best.month, best.day),
  };
}
