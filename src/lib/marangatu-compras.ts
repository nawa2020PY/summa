import { money, parseMoneyInput, roundPyg } from "@/lib/money";
import {
  derivePurchaseAmounts,
  normalizeInvoiceNumber,
  normalizeCdc,
  purchaseTotal,
} from "@/lib/purchases";
import type { PurchaseJournalFamily } from "@/lib/party-presets";
import { normalizeRuc } from "@/lib/ruc";

export type { PurchaseJournalFamily };

/** Filtro «Tipo de Documento». */
export const MARANGATU_DOC_TYPES = [
  {
    code: "FACTURA_COMPRA",
    label: "Facturas de Compra",
    enabled: true,
  },
  { code: "FACTURA_VENTA", label: "Facturas de Venta", enabled: true },
  {
    code: "RETENCION_RECIBIDA",
    label: "Retenciones Recibidas",
    enabled: true,
  },
] as const;

export type MarangatuDocType = (typeof MARANGATU_DOC_TYPES)[number]["code"];

/** Filtro «Tipo de carga» (solo con Facturas de Compra). */
export const MARANGATU_LOAD_TYPES = [
  { code: "ELECTRONICOS", label: "Electrónicos" },
  { code: "MANUAL", label: "Manual" },
  { code: "TODOS", label: "Todos" },
] as const;

export type MarangatuLoadType = (typeof MARANGATU_LOAD_TYPES)[number]["code"];

export type MarangatuOrigin = "ELECTRONICO" | "MANUAL" | "DESCONOCIDO";

export type MarangatuPurchaseRow = {
  rowNumber: number;
  supplierDocument: string;
  supplierName: string;
  date: string;
  timbrado: string;
  number: string;
  cdc: string | null;
  origin: MarangatuOrigin;
  /** Columna AC: vacío → mercadería; S → servicio/gasto. */
  journalFamily: PurchaseJournalFamily;
  /** Valor crudo de AC (vacío o S); null si inválido. */
  journalFamilyRaw: string;
  journalFamilyError: string | null;
  base10Inclusive: number;
  base5Inclusive: number;
  exempt: number;
  total: number;
  cash: boolean;
  raw: Record<string, string>;
};

export type MarangatuPreviewRow = MarangatuPurchaseRow & {
  status: "ok" | "skip" | "error" | "duplicate";
  message: string | null;
  outsidePeriod?: boolean;
  outsideLoadType?: boolean;
  duplicate?: boolean;
};

function stripAccents(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "");
}

/** Normaliza encabezado para matching flexible. */
export function normalizeHeader(value: string) {
  return stripAccents(String(value || ""))
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function cellText(v: unknown): string {
  if (v == null) return "";
  return String(v).trim();
}

/**
 * Busca una celda por alias de encabezado.
 * 1) coincidencia exacta normalizada
 * 2) encabezado que contiene el alias (sin match inverso corto→largo)
 * Opcionalmente excluye encabezados (p. ej. INFORMANTE).
 */
function pickValue(
  row: Record<string, unknown>,
  aliases: string[],
  opts?: { excludeHeaderIncludes?: string[] },
): unknown {
  const map = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    map.set(normalizeHeader(k), v);
  }
  const excluded = (header: string) =>
    (opts?.excludeHeaderIncludes || []).some((ex) =>
      header.includes(normalizeHeader(ex)),
    );

  for (const alias of aliases) {
    const key = normalizeHeader(alias);
    if (map.has(key) && !excluded(key)) {
      return map.get(key);
    }
  }

  for (const alias of aliases) {
    const key = normalizeHeader(alias);
    if (!key) continue;
    let bestKey: string | null = null;
    let bestVal: unknown = null;
    for (const [k, v] of map) {
      if (excluded(k)) continue;
      if (!k.includes(key)) continue;
      if (bestKey == null || k.length > bestKey.length) {
        bestKey = k;
        bestVal = v;
      }
    }
    if (bestKey != null) return bestVal;
  }
  return "";
}

function pick(
  row: Record<string, unknown>,
  aliases: string[],
  opts?: { excludeHeaderIncludes?: string[] },
): string {
  return cellText(pickValue(row, aliases, opts));
}

/** Completa RUC con dígito verificador (base → base-DV). */
export function formatSupplierRuc(raw: string): {
  ok: boolean;
  formatted?: string;
  message?: string;
} {
  return normalizeRuc(raw);
}

/**
 * Importe Marangatu (siempre PYG): lee Excel/texto PY y redondea a entero
 * antes de preview/guardar (ej. 72397,75 → 72398).
 */
export function parseMoneyPy(raw: unknown): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? roundPyg(raw) : 0;
  }
  if (raw == null) return 0;
  const s = String(raw).trim();
  if (!s) return 0;
  const parsed = parseMoneyInput(s);
  return parsed != null ? roundPyg(parsed) : 0;
}

/** Fecha Marangatu: DD/MM/AAAA, AAAA-MM-DD o serial Excel. */
export function parseMarangatuDate(raw: unknown): string | null {
  if (raw == null || raw === "") return null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    // Excel serial (días desde 1899-12-30)
    const epoch = Date.UTC(1899, 11, 30);
    const ms = epoch + Math.round(raw) * 86400000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(s);
  if (dmy) {
    const day = dmy[1].padStart(2, "0");
    const month = dmy[2].padStart(2, "0");
    return `${dmy[3]}-${month}-${day}`;
  }
  return null;
}

function parseCash(raw: string): boolean {
  const s = normalizeHeader(raw);
  if (!s) return true;
  if (s === "2" || s.includes("CREDITO") || s.includes("CREDIT")) return false;
  return true;
}

/** Origen de la Información: ELECTRONICO / MANUAL (columna planilla Marangatu). */
export function parseMarangatuOrigin(
  raw: string,
  cdc: string | null,
): MarangatuOrigin {
  const s = normalizeHeader(raw);
  if (s.includes("ELECTRONICO") || s === "E") return "ELECTRONICO";
  if (s.includes("MANUAL") || s === "M") return "MANUAL";
  if (cdc && cdc.replace(/\D/g, "").length === 44) return "ELECTRONICO";
  if (raw.trim()) return "DESCONOCIDO";
  return cdc ? "ELECTRONICO" : "MANUAL";
}

/**
 * Columna AC: tipo de asiento.
 * - vacío → MERCADERIA
 * - "S" (mayúscula) → GASTO (servicio)
 * - otro valor → error
 */
export function parseMarangatuJournalFamily(raw: unknown): {
  ok: boolean;
  family: PurchaseJournalFamily;
  raw: string;
  message?: string;
} {
  const text = raw == null ? "" : String(raw).trim();
  if (!text) {
    return { ok: true, family: "MERCADERIA", raw: "" };
  }
  if (text === "S") {
    return { ok: true, family: "GASTO", raw: "S" };
  }
  return {
    ok: false,
    family: "MERCADERIA",
    raw: text,
    message:
      "Columna AC inválida: dejala vacía (mercadería) o poné S (servicio).",
  };
}

export function journalFamilyLabel(family: PurchaseJournalFamily): string {
  return family === "GASTO" ? "Servicio" : "Mercadería";
}

export function matchesLoadType(
  origin: MarangatuOrigin,
  loadType: MarangatuLoadType,
): boolean {
  if (loadType === "TODOS") return true;
  if (loadType === "ELECTRONICOS") return origin === "ELECTRONICO";
  if (loadType === "MANUAL") return origin === "MANUAL";
  return true;
}

/**
 * Tipo de timbrado de la factura de compra según origen Marangatu (col. AB).
 * - MANUAL → Manual
 * - ELECTRONICO con CDC → Electrónico
 * - ELECTRONICO sin CDC → Electrónico (no verificado)
 * - desconocido: CDC → Electrónico; si no → no verificado
 */
export function stampTypeFromMarangatuOrigin(
  origin: MarangatuOrigin,
  cdc: string | null | undefined,
): "ELECTRONICO" | "MANUAL" | "ELECTRONICO_NO_VERIFICADO" {
  const hasCdc = Boolean(cdc && String(cdc).replace(/\D/g, "").length === 44);
  if (origin === "MANUAL") return "MANUAL";
  if (origin === "ELECTRONICO") {
    return hasCdc ? "ELECTRONICO" : "ELECTRONICO_NO_VERIFICADO";
  }
  return hasCdc ? "ELECTRONICO" : "ELECTRONICO_NO_VERIFICADO";
}

/**
 * Convierte filas de planilla (objetos por encabezado) en filas tipadas.
 */
export function parseMarangatuPurchaseSheet(
  rows: Record<string, unknown>[],
): MarangatuPurchaseRow[] {
  const out: MarangatuPurchaseRow[] = [];
  rows.forEach((row, idx) => {
    // Proveedor = Informado (no Informante / empresa que descarga la planilla).
    const supplierDocumentRaw = pick(
      row,
      [
        "RUC N DE IDENTIFICACION DEL INFORMADO",
        "IDENTIFICACION DEL INFORMADO",
        "RUC DEL INFORMADO",
        "NUMERO DE IDENTIFICACION DEL PROVEEDOR VENDEDOR",
        "NUMERO DE IDENTIFICACION DEL PROVEEDOR",
        "RUC PROVEEDOR",
        "DOCUMENTO PROVEEDOR",
      ],
      { excludeHeaderIncludes: ["INFORMANTE"] },
    );
    const rucNorm = supplierDocumentRaw
      ? formatSupplierRuc(supplierDocumentRaw)
      : { ok: false as const };
    const supplierDocument =
      rucNorm.ok && rucNorm.formatted
        ? rucNorm.formatted
        : supplierDocumentRaw;

    const supplierName = pick(
      row,
      [
        "NOMBRE O RAZON SOCIAL DEL INFORMADO",
        "NOMBRE DEL INFORMADO",
        "NOMBRE O RAZON SOCIAL DEL PROVEEDOR VENDEDOR",
        "NOMBRE O RAZON SOCIAL DEL PROVEEDOR",
        "NOMBRE PROVEEDOR",
        "PROVEEDOR",
      ],
      { excludeHeaderIncludes: ["INFORMANTE"] },
    );
    const dateRaw = pick(row, [
      "FECHA DE EMISION DEL COMPROBANTE",
      "FECHA DE EMISION",
      "FECHA",
    ], { excludeHeaderIncludes: ["REGISTRO", "PERIODO"] });
    // Si vino como Date object en xlsx
    const dateCell = Object.values(row).find(
      (v) => v instanceof Date,
    ) as Date | undefined;
    let date =
      parseMarangatuDate(dateRaw) ||
      (dateCell ? dateCell.toISOString().slice(0, 10) : null);

    // Intentar fecha desde celda con header fecha aunque sea Date
    if (!date) {
      for (const [k, v] of Object.entries(row)) {
        if (normalizeHeader(k).includes("FECHA") && v instanceof Date) {
          date = v.toISOString().slice(0, 10);
          break;
        }
        if (normalizeHeader(k).includes("FECHA")) {
          date = parseMarangatuDate(v);
          if (date) break;
        }
      }
    }

    const timbrado = pick(row, [
      "TIMBRADO DEL COMPROBANTE",
      "NUMERO DE TIMBRADO",
      "TIMBRADO",
    ], { excludeHeaderIncludes: ["ASOCIADO"] }).replace(/\D/g, "");
    let number = pick(
      row,
      [
        "NUMERO DE COMPROBANTE",
        "NUMERO DEL COMPROBANTE",
        "NUMERO FACTURA",
      ],
      { excludeHeaderIncludes: ["ASOCIADO"] },
    );
    const normalizedNumber = normalizeInvoiceNumber(number);
    if (normalizedNumber) number = normalizedNumber;

    const cdcRaw = pick(row, ["CDC", "CODIGO DE CONTROL", "CODIGO CDC"]);
    const cdcDigits = cdcRaw ? normalizeCdc(cdcRaw) : "";
    const cdc = cdcDigits || null;

    const base10Inclusive = parseMoneyPy(
      pickValue(row, [
        "MONTO GRAVADO AL 10 IVA INCLUIDO",
        "MONTO GRAVADO 10",
        "MONTO GRAVADO AL 10",
        "GRAVADO 10",
      ]),
    );
    const base5Inclusive = parseMoneyPy(
      pickValue(row, [
        "MONTO GRAVADO AL 5 IVA INCLUIDO",
        "MONTO GRAVADO 5",
        "MONTO GRAVADO AL 5",
        "GRAVADO 5",
      ]),
    );
    const exempt = parseMoneyPy(
      pickValue(row, [
        "MONTO NO GRAVADO O EXENTO",
        "MONTO NO GRAVADO EXENTO",
        "MONTO NO GRAVADO",
        "EXENTO",
        "EXENTAS",
      ]),
    );
    const totalCell = parseMoneyPy(
      pickValue(row, [
        "TOTAL COMPROBANTE",
        "MONTO TOTAL DEL COMPROBANTE",
        "MONTO TOTAL",
        "TOTAL",
      ]),
    );
    const cash = parseCash(
      pick(row, [
        "CONDICION DE LA OPERACION",
        "CONDICION DE COMPRA",
        "CONDICION DE VENTA",
        "CONDICION",
      ]),
    );
    const originRaw = pick(row, [
      "ORIGEN DE LA INFORMACION",
      "ORIGEN INFORMACION",
      "ORIGEN",
    ]);
    const origin = parseMarangatuOrigin(originRaw, cdc);

    const journalFamilyRawFromHeader = pick(row, [
      "TIPO DE ASIENTO",
      "TIPO ASIENTO",
      "ASIENTO MERCADERIA SERVICIO",
      "MERCADERIA O SERVICIO",
      "TIPO DE CUENTA",
    ]);
    const journalFamilyCell =
      journalFamilyRawFromHeader ||
      cellText(row.__COL_AC) ||
      cellText(row["__COL_AC"]) ||
      // SheetJS: columna AC sin título → __EMPTY
      cellText(row.__EMPTY) ||
      cellText(row["__EMPTY"]) ||
      cellText(row[""]);
    const journalFamilyParsed = parseMarangatuJournalFamily(journalFamilyCell);

    // Fila vacía
    if (!supplierDocument && !number && !timbrado && !date) return;

    // Importes ya redondeados en parseMoneyPy; total = suma del desglose redondeado.
    const amounts = derivePurchaseAmounts({
      base10: base10Inclusive,
      base5: base5Inclusive,
      exempt,
      rounding: 0,
    });
    const computed = roundPyg(purchaseTotal(amounts));
    const total = computed > 0 ? computed : roundPyg(totalCell);

    out.push({
      rowNumber: idx + 2, // 1-based + header
      supplierDocument,
      supplierName:
        supplierName || supplierDocument || "Proveedor Marangatu",
      date: date || "",
      timbrado,
      number,
      cdc,
      origin,
      journalFamily: journalFamilyParsed.family,
      journalFamilyRaw: journalFamilyParsed.raw,
      journalFamilyError: journalFamilyParsed.ok
        ? null
        : journalFamilyParsed.message || "Columna AC inválida.",
      base10Inclusive,
      base5Inclusive,
      exempt,
      total,
      cash,
      raw: Object.fromEntries(
        Object.entries(row).map(([k, v]) => [k, v == null ? "" : String(v)]),
      ),
    });
  });
  return out;
}

/** Fecha de emisión (AAAA-MM-DD) dentro del periodo Desde/Hasta inclusive. */
export function isDateInPeriod(
  date: string,
  period: { from: string; to: string },
): boolean {
  if (!date || !period.from || !period.to) return false;
  return date >= period.from && date <= period.to;
}

/**
 * Clave de duplicado de factura de compra:
 * timbrado + RUC proveedor + número (normalizados).
 */
export function purchaseDuplicateKey(args: {
  supplierDocument: string;
  timbrado: string;
  number: string;
}): string | null {
  const ruc = normalizeRuc(args.supplierDocument);
  if (!ruc.ok || !ruc.formatted) return null;
  const timbrado = String(args.timbrado || "").replace(/\D/g, "");
  const number = normalizeInvoiceNumber(args.number);
  if (timbrado.length !== 8 || !number) return null;
  return `${timbrado}|${ruc.formatted}|${number}`;
}

export function previewMarangatuPurchases(
  rows: MarangatuPurchaseRow[],
  period: { from: string; to: string },
  options?: {
    knownDocuments?: Set<string>;
    loadType?: MarangatuLoadType;
    /** Claves existentes en la empresa: timbrado|RUC|número */
    existingPurchaseKeys?: Set<string>;
  },
): MarangatuPreviewRow[] {
  const loadType = options?.loadType ?? "TODOS";
  const existingKeys = options?.existingPurchaseKeys;
  const seenInSheet = new Set<string>();

  return rows.map((r) => {
    if (!r.date) {
      return { ...r, status: "error", message: "Sin fecha de emisión." };
    }
    if (r.journalFamilyError) {
      return { ...r, status: "error", message: r.journalFamilyError };
    }
    if (!isDateInPeriod(r.date, period)) {
      return {
        ...r,
        status: "skip",
        message: `Fecha ${r.date} fuera del periodo ${period.from} a ${period.to}.`,
        outsidePeriod: true,
      };
    }
    if (!matchesLoadType(r.origin, loadType)) {
      const wanted =
        MARANGATU_LOAD_TYPES.find((t) => t.code === loadType)?.label ||
        loadType;
      return {
        ...r,
        status: "skip",
        message: `Origen ${r.origin}; filtro Tipo de carga: ${wanted}.`,
        outsideLoadType: true,
      };
    }
    if (!r.supplierDocument) {
      return { ...r, status: "error", message: "Falta RUC del proveedor." };
    }
    const ruc = normalizeRuc(r.supplierDocument);
    if (!ruc.ok || !ruc.formatted) {
      return {
        ...r,
        status: "error",
        message: ruc.message || "RUC inválido.",
      };
    }
    if (!r.timbrado || r.timbrado.length !== 8) {
      return {
        ...r,
        status: "error",
        message: "Timbrado inválido (se esperan 8 dígitos).",
      };
    }
    const normalizedNumber = normalizeInvoiceNumber(r.number);
    if (!normalizedNumber) {
      return {
        ...r,
        status: "error",
        message: "Número de factura inválido (EEE-PPP-NNNNNNN).",
      };
    }
    if (r.total <= 0) {
      return { ...r, status: "error", message: "Total debe ser mayor a cero." };
    }

    const dupKey = purchaseDuplicateKey({
      supplierDocument: ruc.formatted!,
      timbrado: r.timbrado,
      number: normalizedNumber,
    });
    if (dupKey && existingKeys?.has(dupKey)) {
      return {
        ...r,
        supplierDocument: ruc.formatted,
        number: normalizedNumber,
        status: "duplicate",
        duplicate: true,
        message: "Duplicado: ya existe compra con mismo timbrado, RUC y número.",
      };
    }
    if (dupKey && seenInSheet.has(dupKey)) {
      return {
        ...r,
        supplierDocument: ruc.formatted,
        number: normalizedNumber,
        status: "duplicate",
        duplicate: true,
        message: "Duplicado en la planilla: mismo timbrado, RUC y número.",
      };
    }
    if (dupKey) seenInSheet.add(dupKey);

    const known = options?.knownDocuments;
    const willCreateParty =
      known != null && !known.has(ruc.formatted!);
    const familyMsg = journalFamilyLabel(r.journalFamily).toLowerCase();
    return {
      ...r,
      supplierDocument: ruc.formatted,
      number: normalizedNumber,
      status: "ok",
      message: willCreateParty
        ? `Se creará el proveedor (${familyMsg}).`
        : `Asiento ${familyMsg}.`,
    };
  });
}

