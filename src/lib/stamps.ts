import { parseDateOnly } from "@/lib/asset-groups";

/**
 * Catálogo DNIT: Medio de generación → tipo_documento (consulta de timbrados).
 * Para Electrónico (7) también se guarda iTiDE SIFEN cuando existe.
 * Electrónico no usa fecha de vencimiento ni número final.
 */
export const STAMP_GENERATION_MEDIA = [
  { code: "1", label: "Autoimpreso" },
  { code: "3", label: "Preimpreso" },
  { code: "6", label: "Virtual" },
  { code: "7", label: "Electrónico" },
] as const;

export type StampGenerationMedium = (typeof STAMP_GENERATION_MEDIA)[number]["code"];

/** Medio electrónico DNIT: sin vencimiento ni número final. */
export const ELECTRONIC_MEDIUM = "7";

export function isElectronicMedium(media: string | null | undefined): boolean {
  return media === ELECTRONIC_MEDIUM;
}

export type StampDocumentType = {
  media: StampGenerationMedium;
  /** Código DNIT tipo_documento (consulta de timbrados). */
  code: string;
  label: string;
  /** Código SIFEN iTiDE (solo Electrónico, si aplica). */
  sifenCode?: string | null;
};

export const STAMP_DOCUMENT_TYPES: StampDocumentType[] = [
  // Autoimpreso (1)
  { media: "1", code: "1", label: "Factura" },
  { media: "1", code: "2", label: "Boleta de venta" },
  { media: "1", code: "5", label: "Nota de remisión" },
  { media: "1", code: "6", label: "Nota de crédito" },
  { media: "1", code: "7", label: "Nota de débito" },
  { media: "1", code: "8", label: "Comprobante de retención" },
  { media: "1", code: "9", label: "Boleto de transporte público" },
  { media: "1", code: "10", label: "Boleto de lotería o juegos de azar" },
  { media: "1", code: "11", label: "Entrada a espectáculos públicos" },
  { media: "1", code: "12", label: "Autofactura" },
  { media: "1", code: "13", label: "Boleto de transporte aéreo" },
  // Preimpreso (3)
  { media: "3", code: "1", label: "Factura" },
  { media: "3", code: "2", label: "Boleta de venta" },
  { media: "3", code: "5", label: "Nota de remisión" },
  { media: "3", code: "6", label: "Nota de crédito" },
  { media: "3", code: "7", label: "Nota de débito" },
  { media: "3", code: "8", label: "Comprobante de retención" },
  { media: "3", code: "9", label: "Boleto de transporte público" },
  { media: "3", code: "11", label: "Entrada a espectáculos públicos" },
  { media: "3", code: "13", label: "Boleto de transporte aéreo" },
  { media: "3", code: "10020", label: "Boleta RESIMPLE" },
  // Virtual (6)
  { media: "6", code: "15", label: "Factura virtual" },
  { media: "6", code: "16", label: "Comprobante de retención virtual" },
  { media: "6", code: "21", label: "Autofactura virtual" },
  { media: "6", code: "24", label: "Retención virtual IDU" },
  // Electrónico (7)
  { media: "7", code: "60", label: "Factura electrónica", sifenCode: "1" },
  {
    media: "7",
    code: "5020",
    label: "Nota de crédito electrónica",
    sifenCode: "5",
  },
  {
    media: "7",
    code: "22",
    label: "Nota de débito electrónica",
    sifenCode: "6",
  },
  {
    media: "7",
    code: "15020",
    label: "Autofactura electrónica",
    sifenCode: "4",
  },
  {
    media: "7",
    code: "15021",
    label: "Nota de remisión electrónica",
    sifenCode: "7",
  },
  {
    media: "7",
    code: "20020",
    label: "Boleta RESIMPLE electrónica",
    sifenCode: null,
  },
  {
    media: "7",
    code: "20021",
    label: "Boleta de venta electrónica",
    sifenCode: null,
  },
];

export function mediaLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return STAMP_GENERATION_MEDIA.find((m) => m.code === code)?.label || code;
}

export function documentTypesForMedia(media: string): StampDocumentType[] {
  return STAMP_DOCUMENT_TYPES.filter((t) => t.media === media);
}

export function findDocumentType(
  media: string,
  code: string,
): StampDocumentType | undefined {
  return STAMP_DOCUMENT_TYPES.find((t) => t.media === media && t.code === code);
}

export function documentTypeDisplay(code: string, label: string): string {
  return `${label} · ${code}`;
}

export function validateStampNumber(number: string): string | null {
  const n = number.trim();
  if (!/^\d{8}$/.test(n)) {
    return "El número de timbrado debe tener 8 dígitos.";
  }
  return null;
}

export type StampInput = {
  number: string;
  generationMedium: string;
  documentTypeCode: string;
  establishmentNumber: string;
  expeditionPointCode: string;
  validFrom: string;
  validTo?: string | null;
  initialNumber: number;
  finalNumber?: number | null;
  authorizationDate?: string | null;
  authorizationNumber?: string | null;
  controlsCorrelativity: boolean;
  forInvoicing: boolean;
  decommissioned: boolean;
  economicActivities?: string | null;
};

export function validateStampInput(data: StampInput): string | null {
  const numErr = validateStampNumber(data.number);
  if (numErr) return numErr;
  if (!STAMP_GENERATION_MEDIA.some((m) => m.code === data.generationMedium)) {
    return "Medio de generación no válido.";
  }
  const doc = findDocumentType(data.generationMedium, data.documentTypeCode);
  if (!doc) {
    return "El tipo de documento no corresponde al medio de generación seleccionado.";
  }
  if (!data.establishmentNumber?.trim()) {
    return "El establecimiento es obligatorio.";
  }
  if (!/^\d{1,3}$/.test(data.establishmentNumber.trim())) {
    return "El establecimiento debe ser numérico (hasta 3 dígitos).";
  }
  if (!data.expeditionPointCode?.trim()) {
    return "El punto de expedición es obligatorio.";
  }
  if (!/^\d{1,3}$/.test(data.expeditionPointCode.trim())) {
    return "El punto de expedición debe ser numérico (hasta 3 dígitos).";
  }
  if (!data.validFrom || !parseDateOnly(data.validFrom)) {
    return "Indicá el inicio de vigencia (AAAA-MM-DD).";
  }
  if (!Number.isInteger(data.initialNumber) || data.initialNumber < 1) {
    return "El N.º inicial debe ser un entero mayor o igual a 1.";
  }
  if (data.authorizationDate && !parseDateOnly(data.authorizationDate)) {
    return "La fecha de autorización no es válida.";
  }

  if (isElectronicMedium(data.generationMedium)) {
    if (data.validTo) {
      return "El medio Electrónico no admite fecha de vencimiento.";
    }
    if (data.finalNumber != null) {
      return "El medio Electrónico no admite número final.";
    }
  } else {
    if (!data.validTo || !parseDateOnly(data.validTo)) {
      return "Indicá la fecha de vencimiento (AAAA-MM-DD).";
    }
    const from = parseDateOnly(data.validFrom)!;
    const to = parseDateOnly(data.validTo)!;
    if (to.getTime() < from.getTime()) {
      return "La fecha de vencimiento no puede ser anterior al inicio de vigencia.";
    }
    if (
      data.finalNumber == null ||
      !Number.isInteger(data.finalNumber) ||
      data.finalNumber < 1
    ) {
      return "Indicá el N.º final (entero mayor o igual a 1).";
    }
    if (data.finalNumber < data.initialNumber) {
      return "El N.º final no puede ser menor que el N.º inicial.";
    }
  }

  return null;
}

export function padStampPart(value: string | null | undefined): string {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) return "000";
  return digits.padStart(3, "0").slice(-3);
}

/** Vista del timbrado en factura: «19253888 001-001». */
export function formatStampChoice(stamp: {
  number: string;
  establishmentNumber: string;
  expeditionPointCode: string;
}): string {
  return `${stamp.number} ${padStampPart(stamp.establishmentNumber)}-${padStampPart(stamp.expeditionPointCode)}`;
}

function dateOnly(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

/** Timbrado usable en factura: no dado de baja, para facturar y vigente en la fecha. */
export function isStampActiveOn(
  stamp: {
    decommissioned: boolean;
    forInvoicing: boolean;
    validFrom: string | Date;
    validTo: string | Date | null;
  },
  dateIso: string,
): boolean {
  if (stamp.decommissioned || stamp.forInvoicing === false) return false;
  const day = dateIso.slice(0, 10);
  if (day < dateOnly(stamp.validFrom)) return false;
  if (stamp.validTo && day > dateOnly(stamp.validTo)) return false;
  return true;
}

/** Timbrado usable en nota de crédito: no dado de baja y vigente (no exige "De facturación"). */
export function isCreditNoteStampActiveOn(
  stamp: {
    decommissioned: boolean;
    validFrom: string | Date;
    validTo: string | Date | null;
  },
  dateIso: string,
): boolean {
  return isStampActiveOn({ ...stamp, forInvoicing: true }, dateIso);
}

/** Tipos de documento de factura de venta (manual, virtual, electrónica). */
export const SALE_INVOICE_STAMP_DOC_CODES = new Set(["1", "15", "60"]);

export function isSaleInvoiceStamp(documentTypeCode: string): boolean {
  return SALE_INVOICE_STAMP_DOC_CODES.has(String(documentTypeCode));
}

/** Tipos de documento de timbrado compatibles con el tipo de timbrado de la venta. */
export function documentCodesForSaleStampType(stampType: string): string[] {
  if (stampType === "VIRTUAL") return ["15"];
  if (["MANUAL", "AUTOIMPRESO", "PREIMPRESO"].includes(stampType)) return ["1"];
  return ["60"];
}

/** Tipos de documento de nota de crédito de venta (manual y electrónica). */
export const SALE_CREDIT_NOTE_STAMP_DOC_CODES = new Set(["6", "5020"]);

export function isSaleCreditNoteStamp(documentTypeCode: string): boolean {
  return SALE_CREDIT_NOTE_STAMP_DOC_CODES.has(String(documentTypeCode));
}

/** Tipos de documento de timbrado compatibles con el tipo de timbrado de la nota de crédito. */
export function documentCodesForSaleCreditNoteStampType(
  stampType: string,
): string[] {
  if (stampType === "MANUAL") return ["6"];
  if (stampType === "ELECTRONICO") return ["5020"];
  return [];
}

export { parseDateOnly };
