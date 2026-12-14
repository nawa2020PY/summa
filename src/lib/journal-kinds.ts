export const JOURNAL_KINDS = [
  { value: "NORMAL", label: "Normal" },
  { value: "APERTURA", label: "Apertura" },
  { value: "CIERRE", label: "Cierre" },
] as const;

export type JournalKindValue = (typeof JOURNAL_KINDS)[number]["value"];

export const JOURNAL_ORIGINS = [
  { value: "ASIENTO", label: "Asiento" },
  { value: "COMPRAS", label: "Compras" },
  { value: "VENTAS", label: "Ventas" },
  { value: "NC_COMPRAS", label: "NC Compras" },
  { value: "NC_VENTAS", label: "NC Ventas" },
  { value: "RECIBOS_COBROS", label: "Recibos Cobros" },
  { value: "RECIBOS_PAGOS", label: "Recibos Pagos" },
  { value: "RETENCIONES_RECIBIDAS", label: "Retenciones Recibidas" },
  { value: "RETENCIONES_EMITIDAS", label: "Retenciones Emitidas" },
  { value: "REVALUO_DEPRECIACION", label: "Revalúo y Depreciación" },
  { value: "REVALUO_MONEDA_EXTRANJERA", label: "Revalúo de moneda extranjera" },
  { value: "CIERRE_EJERCICIO", label: "Cierre de ejercicio" },
  { value: "NOTA_DEBITO", label: "Nota de Débito" },
] as const;

export type JournalOriginValue = (typeof JOURNAL_ORIGINS)[number]["value"];

export const DEFAULT_JOURNAL_KIND: JournalKindValue = "NORMAL";
export const DEFAULT_JOURNAL_ORIGIN: JournalOriginValue = "ASIENTO";

export function journalKindLabel(kind: string | null | undefined) {
  return JOURNAL_KINDS.find((k) => k.value === kind)?.label || kind || "Normal";
}

export function journalOriginLabel(origin: string | null | undefined) {
  return (
    JOURNAL_ORIGINS.find((o) => o.value === origin)?.label || origin || "Asiento"
  );
}

export function journalStatusLabel(status: string) {
  if (status === "POSTED") return "Contabilizado";
  if (status === "DRAFT") return "Borrador";
  if (status === "VOID") return "Anulado";
  return status;
}
