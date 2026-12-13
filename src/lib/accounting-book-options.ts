export const DOCUMENT_TYPES = [
  { value: "TODOS", label: "TODOS", short: "" },
  { value: "COMPRAS", label: "FACTURAS DE COMPRA", short: "FAC. COMPRA" },
  { value: "VENTAS", label: "FACTURAS DE VENTA", short: "FAC. VENTA" },
  { value: "ND_COMPRAS", label: "NOTAS DE DÉBITO COMPRA", short: "ND COMPRA" },
  { value: "ND_VENTAS", label: "NOTAS DE DÉBITO VENTA", short: "ND VENTA" },
  { value: "NC_COMPRAS", label: "NOTAS DE CRÉDITO COMPRA", short: "NC COMPRA" },
  { value: "NC_VENTAS", label: "NOTAS DE CRÉDITO VENTA", short: "NC VENTA" },
  { value: "RECIBOS_COBROS", label: "RECIBOS DE COBRO", short: "REC. COBRO" },
  { value: "RECIBOS_PAGOS", label: "RECIBOS DE PAGO", short: "REC. PAGO" },
  { value: "RETENCIONES_EMITIDAS", label: "RETENCIONES EMITIDAS", short: "RET. EMITIDA" },
  { value: "RETENCIONES_RECIBIDAS", label: "RETENCIONES SUFRIDAS", short: "RET. SUFRIDA" },
  { value: "ASIENTO", label: "ASIENTOS MANUALES", short: "ASIENTO" },
] as const;

export const LEDGER_MODES = [
  { value: "detalle", label: "DETALLADO" },
  { value: "general", label: "RESUMIDO GENERAL" },
  { value: "fecha", label: "RESUMIDO FECHA" },
  { value: "mes", label: "RESUMIDO MES" },
] as const;

export type AccountingBook = "diario" | "mayor";
export type LedgerMode = (typeof LEDGER_MODES)[number]["value"];
