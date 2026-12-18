import { money, roundPyg } from "@/lib/money";
import type { PartyPresetModeValue, PartyPresetRoleValue } from "@/lib/party-presets";

/** Tipos de timbrado del comprobante del proveedor (UI captura). */
export const PURCHASE_STAMP_TYPES = [
  { code: "ELECTRONICO", label: "Electrónico" },
  { code: "MANUAL", label: "Manual" },
  { code: "AUTOIMPRESO", label: "Autoimpreso" },
  { code: "PREIMPRESO", label: "Preimpreso" },
  { code: "VIRTUAL", label: "Virtual" },
  { code: "ELECTRONICO_NO_VERIFICADO", label: "Electrónico (no verificado)" },
] as const;

export type PurchaseStampType = (typeof PURCHASE_STAMP_TYPES)[number]["code"];

export const PURCHASE_DOCUMENT_TYPES = [
  { code: "FACTURA", label: "Factura" },
  { code: "AUTOFACTURA", label: "Autofactura" },
  { code: "BOLETA", label: "Boleta de venta" },
  { code: "NOTA_CREDITO", label: "Nota de crédito" },
  { code: "TICKET", label: "Ticket" },
  { code: "OTRO", label: "Otro" },
] as const;

export type PurchaseDocumentType = (typeof PURCHASE_DOCUMENT_TYPES)[number]["code"];

/** Formulario 120 Marangatú / IVA compras. */
export const FORM_120_OPTIONS = [
  { code: "DIRECTO", label: "Directo" },
  { code: "INDISTINTO", label: "Indistinto" },
  { code: "EXONERADO", label: "Exonerado" },
  { code: "DISCRIMINADO", label: "Discriminado" },
] as const;

export type Form120Code = (typeof FORM_120_OPTIONS)[number]["code"];

export const FORM_145_OPTIONS = [
  { code: "ORIGINAL", label: "Original" },
  { code: "RECTIFICATIVA", label: "Rectificativa" },
] as const;

export type Form145Code = (typeof FORM_145_OPTIONS)[number]["code"];

export function isElectronicStamp(stampType: string | null | undefined): boolean {
  return (
    stampType === "ELECTRONICO" || stampType === "ELECTRONICO_NO_VERIFICADO"
  );
}

export function requiresCdc(stampType: string | null | undefined): boolean {
  return stampType === "ELECTRONICO";
}

/** Máscara visible del número de factura proveedor. */
export const INVOICE_NUMBER_MASK = "___-___-_______";

/**
 * Normaliza número de factura proveedor a EEE-PPP-NNNNNNN con ceros a la izquierda.
 * Ej.: «1-1-56» → «001-001-0000056».
 */
export function normalizeInvoiceNumber(raw: string): string | null {
  const value = raw.trim().replace(/[_\s]/g, "");
  if (!value) return null;
  const parts = value.split("-").map((p) => p.replace(/\D/g, ""));
  if (parts.length !== 3) return null;
  const [est, point, seq] = parts;
  if (!est || !point || !seq) return null;
  if (est.length > 3 || point.length > 3 || seq.length > 7) return null;
  if (!/^\d+$/.test(est) || !/^\d+$/.test(point) || !/^\d+$/.test(seq)) {
    return null;
  }
  return `${est.padStart(3, "0")}-${point.padStart(3, "0")}-${seq.padStart(7, "0")}`;
}

/**
 * Filtra tipeo del número de factura: solo dígitos y hasta 2 guiones,
 * respetando segmentos 3-3-7 (sin rellenar ceros mientras se escribe).
 */
export function formatInvoiceNumberTyping(raw: string): string {
  let out = "";
  let seg = 0;
  let lenInSeg = 0;
  const max = [3, 3, 7];
  for (const ch of raw) {
    if (ch === "-" && seg < 2 && lenInSeg > 0) {
      out += "-";
      seg += 1;
      lenInSeg = 0;
      continue;
    }
    if (!/\d/.test(ch)) continue;
    if (lenInSeg >= max[seg]) {
      if (seg >= 2) continue;
      out += "-";
      seg += 1;
      lenInSeg = 0;
    }
    out += ch;
    lenInSeg += 1;
  }
  return out;
}

export function validateTimbrado(raw: string): string | null {
  const n = raw.trim();
  if (!n) return "El timbrado del proveedor es obligatorio.";
  if (!/^\d{8}$/.test(n)) return "El timbrado debe tener 8 dígitos.";
  return null;
}

/** CDC SIFEN: 44 dígitos numéricos. */
export function normalizeCdc(raw: string): string {
  return raw.replace(/\D/g, "");
}

export function validateCdc(raw: string): string | null {
  const cdc = normalizeCdc(raw);
  if (!cdc) return "Indicá el CDC.";
  if (cdc.length !== 44) return "El CDC debe tener 44 dígitos.";
  return null;
}

export type PurchaseAmounts = {
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
  rounding?: number;
};

/**
 * Desglosa un monto con IVA incluido (factura de compra PY).
 * 10%: IVA = monto/11; 5%: IVA = monto×5/105. Neto + IVA = monto.
 */
export function splitInclusiveVat(
  grossInclusive: number,
  rate: 10 | 5,
): { base: number; vat: number } {
  const g = money(grossInclusive);
  if (g <= 0) return { base: 0, vat: 0 };
  const vat = money(Math.round((g * rate) / (100 + rate)));
  const base = money(g - vat);
  return { base, vat };
}

/** IVA contenido en un monto gravado con IVA incluido. */
export function calcVatFromInclusive(
  grossInclusive: number,
  rate: 10 | 5,
): number {
  return splitInclusiveVat(grossInclusive, rate).vat;
}

/** @deprecated Preferir splitInclusiveVat; se mantiene por compatibilidad. */
export function calcVatFromBase(base: number, rate: 10 | 5): number {
  return calcVatFromInclusive(base, rate);
}

/**
 * Arma bases e IVA para guardar/asiento.
 * - Si no mandás vat*: `base10`/`base5` son gravadas **con IVA incluido** y se desglosan.
 * - Si mandás vat*: `base*` ya es neto y `vat*` se respeta (desglose hecho en UI).
 */
export function derivePurchaseAmounts(input: {
  base10: number;
  base5: number;
  exempt: number;
  rounding?: number;
  vat10?: number | null;
  vat5?: number | null;
}): Required<PurchaseAmounts> {
  const exempt = money(input.exempt);
  const rounding = money(input.rounding ?? 0);

  let base10: number;
  let vat10: number;
  if (input.vat10 == null) {
    const s = splitInclusiveVat(input.base10, 10);
    base10 = s.base;
    vat10 = s.vat;
  } else {
    base10 = money(input.base10);
    vat10 = money(input.vat10);
  }

  let base5: number;
  let vat5: number;
  if (input.vat5 == null) {
    const s = splitInclusiveVat(input.base5, 5);
    base5 = s.base;
    vat5 = s.vat;
  } else {
    base5 = money(input.base5);
    vat5 = money(input.vat5);
  }

  return { base10, vat10, base5, vat5, exempt, rounding };
}

export function purchaseGross(a: PurchaseAmounts): number {
  return (
    money(a.base10) +
    money(a.vat10) +
    money(a.base5) +
    money(a.vat5) +
    money(a.exempt)
  );
}

export function purchaseTotal(a: PurchaseAmounts): number {
  return purchaseGross(a) + money(a.rounding ?? 0);
}

export function purchaseTotalGs(
  a: PurchaseAmounts,
  exchangeRate: number,
): number {
  return money(purchaseTotal(a) * money(exchangeRate || 1));
}

/** Pasa importes de la compra a guaraníes con la tasa indicada. PYG queda igual. */
export function purchaseAmountsInGuaranies(
  amounts: PurchaseAmounts,
  currency: string,
  exchangeRate: number,
): PurchaseAmounts {
  const code = currency.trim().toUpperCase() || "PYG";
  if (code === "PYG") {
    return {
      base10: money(amounts.base10),
      vat10: money(amounts.vat10),
      base5: money(amounts.base5),
      vat5: money(amounts.vat5),
      exempt: money(amounts.exempt),
      rounding: money(amounts.rounding ?? 0),
    };
  }
  const rate = money(exchangeRate || 0);
  const conv = (n: number) => roundPyg(money(n) * rate);
  return {
    base10: conv(amounts.base10),
    vat10: conv(amounts.vat10),
    base5: conv(amounts.base5),
    vat5: conv(amounts.vat5),
    exempt: conv(amounts.exempt),
    rounding: conv(amounts.rounding ?? 0),
  };
}

export function purchaseMode(cash: boolean): PartyPresetModeValue {
  return cash ? "PURCHASE_CASH" : "PURCHASE_CREDIT";
}

type PresetRef = {
  role: PartyPresetRoleValue | string;
  accountId: string;
  account?: { requiresAuxiliary?: boolean } | null;
  /** Orden del modelo empresa/persona (gravada y debajo su IVA). */
  sortOrder?: number;
};

export type PurchaseJournalLine = {
  accountId: string;
  partyId: string | null;
  debit: number;
  credit: number;
  memo: string;
};

/** Orden canónico: cada gravada seguida de su IVA (como en Empresa · Asiento Compra). */
const ROLE_AMOUNT: Array<{
  role: PartyPresetRoleValue;
  amountKey: keyof PurchaseAmounts;
  side: "debit" | "credit";
  defaultOrder: number;
}> = [
  { role: "GRAVADAS_10", amountKey: "base10", side: "debit", defaultOrder: 1 },
  { role: "IVA_10", amountKey: "vat10", side: "debit", defaultOrder: 2 },
  { role: "GRAVADAS_5", amountKey: "base5", side: "debit", defaultOrder: 3 },
  { role: "IVA_5", amountKey: "vat5", side: "debit", defaultOrder: 4 },
  { role: "EXENTAS", amountKey: "exempt", side: "debit", defaultOrder: 5 },
];

/**
 * Arma el asiento de compra a partir de las cuentas predefinidas del proveedor.
 * El redondeo se suma a la contrapartida (haber).
 */
export function buildPurchaseJournalLines(args: {
  presets: PresetRef[];
  amounts: PurchaseAmounts;
  partyId: string;
}): { lines: PurchaseJournalLine[] } | { error: string } {
  const byRole = new Map(args.presets.map((p) => [p.role, p]));
  const total = purchaseTotal(args.amounts);
  if (total <= 0) {
    return { error: "El total de la compra debe ser mayor a cero." };
  }

  const debitSpecs = [...ROLE_AMOUNT].sort((a, b) => {
    const ao = byRole.get(a.role)?.sortOrder ?? a.defaultOrder;
    const bo = byRole.get(b.role)?.sortOrder ?? b.defaultOrder;
    return ao - bo;
  });

  const lines: PurchaseJournalLine[] = [];
  for (const spec of debitSpecs) {
    const amount = money(args.amounts[spec.amountKey] ?? 0);
    if (amount <= 0) continue;
    const preset = byRole.get(spec.role);
    if (!preset?.accountId) {
      return {
        error: `Falta la cuenta predefinida «${spec.role}» en el proveedor. Configurala en Personas.`,
      };
    }
    const needsParty = Boolean(preset.account?.requiresAuxiliary);
    lines.push({
      accountId: preset.accountId,
      partyId: needsParty ? args.partyId : null,
      debit: amount,
      credit: 0,
      memo: spec.role,
    });
  }

  const rounding = money(args.amounts.rounding ?? 0);
  if (rounding > 0) {
    const exentas = byRole.get("EXENTAS") || byRole.get("GRAVADAS_10");
    if (!exentas?.accountId) {
      return {
        error: "No hay cuenta para imputar el redondeo positivo en el debe.",
      };
    }
    lines.push({
      accountId: exentas.accountId,
      partyId: exentas.account?.requiresAuxiliary ? args.partyId : null,
      debit: rounding,
      credit: 0,
      memo: "REDONDEO",
    });
  } else if (rounding < 0) {
    // Reducción del haber (o debe negativo no permitido): baja el total al haber.
  }

  const contraparta = byRole.get("CONTRAPARTIDA");
  if (!contraparta?.accountId) {
    return {
      error:
        "Falta la cuenta de contrapartida en el proveedor (Activo/Pasivo). Configurala en Personas.",
    };
  }
  const contrapartaNeedsParty =
    contraparta.account == null || Boolean(contraparta.account.requiresAuxiliary);
  lines.push({
    accountId: contraparta.accountId,
    partyId: contrapartaNeedsParty ? args.partyId : null,
    debit: 0,
    credit: total,
    memo: "CONTRAPARTIDA",
  });

  if (lines.length < 2) {
    return { error: "El asiento de compra necesita al menos dos líneas." };
  }

  const debit = lines.reduce((s, l) => s + l.debit, 0);
  let credit = lines.reduce((s, l) => s + l.credit, 0);
  const gap = Math.abs(debit - credit);
  // El redondeo a guaraníes de cada importe puede diferir en pocos enteros.
  if (gap > 0.009 && gap <= lines.length) {
    const counter = lines.find((l) => l.memo === "CONTRAPARTIDA");
    if (counter) {
      counter.credit = debit;
      credit = debit;
    }
  }
  if (Math.abs(debit - credit) > 0.009) {
    return { error: `Asiento descuadrado. Debe ${debit} ≠ Haber ${credit}` };
  }

  return { lines };
}

export type AnnexF120Line = {
  concept: string;
  base10: number;
  base5: number;
  exempt: number;
};

export type PurchaseInput = {
  date: string;
  partyId: string;
  stampType: string;
  documentType: string;
  timbrado: string;
  number: string;
  series?: string | null;
  cdc?: string | null;
  currency: string;
  exchangeRate: number;
  form120: string;
  form145: string;
  cash: boolean;
  dueDate?: string | null;
  installments?: number | null;
  observation?: string | null;
  annexF120?: AnnexF120Line[] | null;
} & PurchaseAmounts;

export function validatePurchaseInput(data: PurchaseInput): string | null {
  if (!data.date || Number.isNaN(Date.parse(data.date))) {
    return "Indicá la fecha de la factura (AAAA-MM-DD).";
  }
  if (!data.partyId?.trim()) return "Seleccioná el proveedor.";
  if (!PURCHASE_STAMP_TYPES.some((t) => t.code === data.stampType)) {
    return "Seleccioná el tipo de timbrado.";
  }
  if (!PURCHASE_DOCUMENT_TYPES.some((t) => t.code === data.documentType)) {
    return "Seleccioná el tipo de documento.";
  }
  if (!FORM_120_OPTIONS.some((t) => t.code === data.form120)) {
    return "Seleccioná el Formulario 120.";
  }
  if (!FORM_145_OPTIONS.some((t) => t.code === data.form145)) {
    return "Seleccioná el Formulario 145.";
  }
  const timbradoErr = validateTimbrado(data.timbrado);
  if (timbradoErr) return timbradoErr;
  if (!normalizeInvoiceNumber(data.number)) {
    return "El número de factura debe ser EEE-PPP-NNNNNNN (ej. 001-001-0000123).";
  }
  if (requiresCdc(data.stampType)) {
    const cdcErr = validateCdc(data.cdc || "");
    if (cdcErr) return cdcErr;
  } else if (data.cdc && normalizeCdc(data.cdc)) {
    const cdcErr = validateCdc(data.cdc);
    if (cdcErr) return cdcErr;
  }
  if (!data.currency?.trim()) return "Indicá la moneda.";
  if (!(data.exchangeRate > 0)) return "El tipo de cambio debe ser mayor a cero.";
  if (!data.cash) {
    if (!data.dueDate || Number.isNaN(Date.parse(data.dueDate))) {
      return "En crédito indicá la fecha de vencimiento.";
    }
    const installments = Number(data.installments ?? 0);
    if (!Number.isInteger(installments) || installments < 1) {
      return "En crédito la cuota debe ser un entero mayor o igual a 1.";
    }
  }
  for (const key of ["base10", "vat10", "base5", "vat5", "exempt"] as const) {
    if (data[key] < 0 || Number.isNaN(data[key])) {
      return "Los importes no pueden ser negativos.";
    }
  }
  if (Number.isNaN(data.rounding ?? 0)) {
    return "El redondeo no es válido.";
  }
  if (purchaseTotal(data) <= 0) {
    return "El total de la compra debe ser mayor a cero.";
  }
  if (data.form120 === "DISCRIMINADO") {
    const annex = data.annexF120 || [];
    if (!annex.length) {
      return "Con Formulario 120 Discriminado completá el Anexo F120.";
    }
    const sum10 = annex.reduce((s, l) => s + money(l.base10), 0);
    const sum5 = annex.reduce((s, l) => s + money(l.base5), 0);
    const sumEx = annex.reduce((s, l) => s + money(l.exempt), 0);
    // Anexo y encabezado usan gravadas con IVA incluido.
    const grav10Incl = money(data.base10) + money(data.vat10);
    const grav5Incl = money(data.base5) + money(data.vat5);
    if (Math.abs(sum10 - grav10Incl) > 0.009) {
      return "El Anexo F120 (Grav. 10%) no cuadra con el encabezado.";
    }
    if (Math.abs(sum5 - grav5Incl) > 0.009) {
      return "El Anexo F120 (Grav. 5%) no cuadra con el encabezado.";
    }
    if (Math.abs(sumEx - money(data.exempt)) > 0.009) {
      return "El Anexo F120 (Exentas) no cuadra con el encabezado.";
    }
  }
  return null;
}

export const ANNUL_ONLY_APPROVED_MSG =
  "Solo se puede anular un registro aprobado. Contabilizalo primero.";
