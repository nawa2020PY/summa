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
