export const QUOTE_CURRENCIES = [
  { code: "USD", label: "USD · Dólar estadounidense" },
  { code: "EUR", label: "EUR · Euro" },
  { code: "BRL", label: "BRL · Real brasileño" },
  { code: "ARS", label: "ARS · Peso argentino" },
] as const;

export type QuoteCurrencyCode = (typeof QUOTE_CURRENCIES)[number]["code"];

export const MONTH_LABELS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
] as const;

export function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

export function currencyLabel(code: string) {
  return QUOTE_CURRENCIES.find((c) => c.code === code)?.label || code;
}

export function periodLabel(year: number, month: number) {
  return `${String(month).padStart(2, "0")}/${year}`;
}
