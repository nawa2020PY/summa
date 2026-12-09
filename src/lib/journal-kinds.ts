export const JOURNAL_KINDS = [
  { value: "MANUAL", label: "Manual" },
  { value: "CIERRE", label: "Cierre" },
  { value: "REAPERTURA", label: "Reapertura" },
  { value: "VALUACION_ME", label: "Valuación Moneda Extranjera" },
] as const;

export type JournalKindValue = (typeof JOURNAL_KINDS)[number]["value"];

export function journalKindLabel(kind: string | null | undefined) {
  return JOURNAL_KINDS.find((k) => k.value === kind)?.label || kind || "Manual";
}

export function journalStatusLabel(status: string) {
  if (status === "POSTED") return "Contabilizado";
  if (status === "DRAFT") return "Borrador";
  if (status === "VOID") return "Anulado";
  return status;
}
