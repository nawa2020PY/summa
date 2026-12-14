import { roundPyg } from "@/lib/money";

export const currencyRevaluationOrigin = "REVALUO_MONEDA_EXTRANJERA";

export function currencyValuation(balance: number, carrying: number, buy: number, sell: number) {
  const rate = (balance || carrying) < 0 ? sell : buy;
  const targetAmount = Math.sign(balance) * roundPyg(Math.abs(balance) * rate);
  const adjustment = Math.round((targetAmount - carrying) * 100) / 100;
  return { rate, targetAmount, adjustment };
}

export function valuationPosting(adjustment: number) {
  return {
    debit: Math.max(0, adjustment),
    credit: Math.max(0, -adjustment),
    exchangeCode: adjustment > 0 ? "08.05" : "13.04",
  };
}
