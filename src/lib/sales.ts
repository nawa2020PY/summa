import { money, roundPyg } from "@/lib/money";
import type { CompanyPresetModeValue, CompanyPresetRoleValue } from "@/lib/company-presets";
import {
  FORM_145_OPTIONS,
  PURCHASE_STAMP_TYPES,
  derivePurchaseAmounts,
  isElectronicStamp,
  normalizeCdc,
  normalizeInvoiceNumber,
  purchaseGross,
  purchaseTotal,
  purchaseTotalGs,
  requiresCdc,
  splitInclusiveVat,
  validateCdc,
  validateTimbrado,
  type Form145Code,
  type PurchaseAmounts,
  type PurchaseStampType,
} from "@/lib/purchases";

/** Tipos de timbrado de la factura de venta. Sin «Electrónico (no verificado)». */
export const SALE_STAMP_TYPES = PURCHASE_STAMP_TYPES.filter(
  (t) => t.code !== "ELECTRONICO_NO_VERIFICADO",
);

export {
  FORM_145_OPTIONS,
  derivePurchaseAmounts as deriveSaleAmounts,
  isElectronicStamp,
  normalizeCdc,
  normalizeInvoiceNumber,
  purchaseGross as saleGross,
  purchaseTotal as saleTotal,
  purchaseTotalGs as saleTotalGs,
  requiresCdc,
  splitInclusiveVat,
  validateCdc,
  validateTimbrado,
  type Form145Code,
  type PurchaseAmounts as SaleAmounts,
  type PurchaseStampType as SaleStampType,
};

/** Tipos de venta (captura Registrar Nueva Venta). */
export const SALE_TYPES = [
  { code: "BIENES_SERVICIOS", label: "Bienes O Servicios" },
  { code: "PRODUCTOS_AGRICOLAS", label: "Productos Agrícolas" },
  { code: "EXP_PRODUCTOS_AGRICOLAS", label: "Exp. Productos Agrícolas" },
  { code: "FLETE_INTERNACIONAL", label: "Flete Internacional" },
  { code: "EXPORTACION_OTROS", label: "Exportación De Otros Bienes" },
] as const;

export type SaleTypeCode = (typeof SALE_TYPES)[number]["code"];

/** Pasa importes de la factura a guaraníes con la tasa indicada. PYG queda igual. */
export function saleAmountsInGuaranies(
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

export function saleMode(cash: boolean): CompanyPresetModeValue {
  return cash ? "SALE_CASH" : "SALE_CREDIT";
}

type PresetRef = {
  role: CompanyPresetRoleValue | string;
  accountId: string;
  account?: { requiresAuxiliary?: boolean } | null;
};

export type SaleJournalLine = {
  accountId: string;
  partyId: string | null;
  debit: number;
  credit: number;
  memo: string;
};

/** Ingresos e IVA al Haber; contrapartida (caja/deudores) al Debe. */
const ROLE_AMOUNT: Array<{
  role: CompanyPresetRoleValue;
  amountKey: keyof PurchaseAmounts;
}> = [
  { role: "IVA_10", amountKey: "vat10" },
  { role: "IVA_5", amountKey: "vat5" },
  { role: "GRAVADAS_10", amountKey: "base10" },
  { role: "GRAVADAS_5", amountKey: "base5" },
  { role: "EXENTAS", amountKey: "exempt" },
];

/**
 * Asiento de venta desde presets de Empresa (contado/crédito).
 * Redondeo positivo aumenta el Debe de contrapartida vía el total.
 */
export function buildSaleJournalLines(args: {
  presets: PresetRef[];
  amounts: PurchaseAmounts;
  partyId: string;
}): { lines: SaleJournalLine[] } | { error: string } {
  const byRole = new Map(args.presets.map((p) => [p.role, p]));
  const total = purchaseTotal(args.amounts);
  if (total <= 0) {
    return { error: "El total de la venta debe ser mayor a cero." };
  }

  const lines: SaleJournalLine[] = [];

  const contraparta = byRole.get("CONTRAPARTIDA");
  if (!contraparta?.accountId) {
    return {
      error:
        "Falta la cuenta de contrapartida en la Empresa (Activo). Configurala en Empresas.",
    };
  }
  const contrapartaNeedsParty =
    contraparta.account == null || Boolean(contraparta.account.requiresAuxiliary);
  lines.push({
    accountId: contraparta.accountId,
    partyId: contrapartaNeedsParty ? args.partyId : null,
    debit: total,
    credit: 0,
    memo: "CONTRAPARTIDA",
  });

  for (const spec of ROLE_AMOUNT) {
    const amount = money(args.amounts[spec.amountKey] ?? 0);
    if (amount <= 0) continue;
    const preset = byRole.get(spec.role);
    if (!preset?.accountId) {
      return {
        error: `Falta la cuenta predefinida «${spec.role}» en la Empresa. Configurala en Empresas.`,
      };
    }
    const needsParty = Boolean(preset.account?.requiresAuxiliary);
    lines.push({
      accountId: preset.accountId,
      partyId: needsParty ? args.partyId : null,
      debit: 0,
      credit: amount,
      memo: spec.role,
    });
  }

  const rounding = money(args.amounts.rounding ?? 0);
  if (rounding > 0) {
    const income = byRole.get("EXENTAS") || byRole.get("GRAVADAS_10");
    if (!income?.accountId) {
      return {
        error: "No hay cuenta de ingreso para imputar el redondeo positivo.",
      };
    }
    lines.push({
      accountId: income.accountId,
      partyId: income.account?.requiresAuxiliary ? args.partyId : null,
      debit: 0,
      credit: rounding,
      memo: "REDONDEO",
    });
  }

  if (lines.length < 2) {
    return { error: "El asiento de venta necesita al menos dos líneas." };
  }

  let debit = lines.reduce((s, l) => s + l.debit, 0);
  const credit = lines.reduce((s, l) => s + l.credit, 0);
  const gap = Math.abs(debit - credit);
  // El redondeo a guaraníes de cada importe puede diferir en pocos enteros.
  if (gap > 0.009 && gap <= lines.length) {
    const counter = lines.find((l) => l.memo === "CONTRAPARTIDA");
    if (counter) {
      counter.debit = credit;
      debit = credit;
    }
  }
  if (Math.abs(debit - credit) > 0.009) {
    return { error: `Asiento descuadrado. Debe ${debit} ≠ Haber ${credit}` };
  }

  return { lines };
}

export type SaleInput = {
  date: string;
  partyId: string;
  stampType: string;
  saleType: string;
  timbrado: string;
  number: string;
  series?: string | null;
  cdc?: string | null;
  currency: string;
  exchangeRate: number;
  form145: string;
  cash: boolean;
  dueDate?: string | null;
  installments?: number | null;
  observation?: string | null;
  merchandiseCost?: number;
} & PurchaseAmounts;

export function validateSaleInput(data: SaleInput): string | null {
  if (!data.date || Number.isNaN(Date.parse(data.date))) {
    return "Indicá la fecha de la factura (AAAA-MM-DD).";
  }
  if (!data.partyId?.trim()) return "Seleccioná el cliente.";
  if (!SALE_STAMP_TYPES.some((t) => t.code === data.stampType)) {
    return "Seleccioná el tipo de timbrado.";
  }
  if (!SALE_TYPES.some((t) => t.code === data.saleType)) {
    return "Seleccioná el tipo de venta.";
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
  for (const key of ["base10", "vat10", "base5", "vat5", "exempt"] as const) {
    if (data[key] < 0 || Number.isNaN(data[key])) {
      return "Los importes no pueden ser negativos.";
    }
  }
  if (Number.isNaN(data.rounding ?? 0)) {
    return "El redondeo no es válido.";
  }
  if ((data.merchandiseCost ?? 0) < 0 || Number.isNaN(data.merchandiseCost ?? 0)) {
    return "El costo de mercadería no puede ser negativo.";
  }
  if (purchaseTotal(data) <= 0) {
    return "El total de la venta debe ser mayor a cero.";
  }
  if (!data.cash) {
    if (!data.dueDate || Number.isNaN(Date.parse(data.dueDate))) {
      return "Indicá la fecha de vencimiento de la cuota.";
    }
    const n = data.installments ?? 1;
    if (!Number.isInteger(n) || n < 1) {
      return "La cantidad de cuotas debe ser un entero mayor o igual a 1.";
    }
  }
  return null;
}

export { ANNUL_ONLY_APPROVED_MSG } from "@/lib/purchases";
