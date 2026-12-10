import { money } from "@/lib/money";
import type { PartyPresetModeValue, PartyPresetRoleValue } from "@/lib/party-presets";

/** Normaliza número de factura proveedor: EEE-PPP-NNNNNNN. */
export function normalizeInvoiceNumber(raw: string): string | null {
  const value = raw.trim();
  if (!/^\d{1,3}-\d{1,3}-\d{1,7}$/.test(value)) return null;
  const [est, point, seq] = value.split("-");
  return `${est.padStart(3, "0")}-${point.padStart(3, "0")}-${seq.padStart(7, "0")}`;
}

export function validateTimbrado(raw: string): string | null {
  const n = raw.trim();
  if (!n) return "El timbrado del proveedor es obligatorio.";
  if (!/^\d{8}$/.test(n)) return "El timbrado debe tener 8 dígitos.";
  return null;
}

export type PurchaseAmounts = {
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
};

export function purchaseTotal(a: PurchaseAmounts): number {
  return (
    money(a.base10) +
    money(a.vat10) +
    money(a.base5) +
    money(a.vat5) +
    money(a.exempt)
  );
}

export function purchaseMode(cash: boolean): PartyPresetModeValue {
  return cash ? "PURCHASE_CASH" : "PURCHASE_CREDIT";
}

type PresetRef = {
  role: PartyPresetRoleValue | string;
  accountId: string;
  account?: { requiresAuxiliary?: boolean } | null;
};

export type PurchaseJournalLine = {
  accountId: string;
  partyId: string | null;
  debit: number;
  credit: number;
  memo: string;
};

const ROLE_AMOUNT: Array<{
  role: PartyPresetRoleValue;
  amountKey: keyof PurchaseAmounts;
  side: "debit" | "credit";
}> = [
  { role: "IVA_10", amountKey: "vat10", side: "debit" },
  { role: "IVA_5", amountKey: "vat5", side: "debit" },
  { role: "GRAVADAS_10", amountKey: "base10", side: "debit" },
  { role: "GRAVADAS_5", amountKey: "base5", side: "debit" },
  { role: "EXENTAS", amountKey: "exempt", side: "debit" },
];

/**
 * Arma el asiento de compra a partir de las cuentas predefinidas del proveedor.
 * Omite roles con importe 0. La contrapartida toma el total.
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

  const lines: PurchaseJournalLine[] = [];
  for (const spec of ROLE_AMOUNT) {
    const amount = money(args.amounts[spec.amountKey]);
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
  const credit = lines.reduce((s, l) => s + l.credit, 0);
  if (Math.abs(debit - credit) > 0.009) {
    return { error: `Asiento descuadrado. Debe ${debit} ≠ Haber ${credit}` };
  }

  return { lines };
}

export type PurchaseInput = {
  date: string;
  partyId: string;
  timbrado: string;
  number: string;
  currency: string;
  exchangeRate: number;
  cash: boolean;
  observation?: string | null;
} & PurchaseAmounts;

export function validatePurchaseInput(data: PurchaseInput): string | null {
  if (!data.date || Number.isNaN(Date.parse(data.date))) {
    return "Indicá la fecha de la factura (AAAA-MM-DD).";
  }
  if (!data.partyId?.trim()) return "Seleccioná el proveedor.";
  const timbradoErr = validateTimbrado(data.timbrado);
  if (timbradoErr) return timbradoErr;
  if (!normalizeInvoiceNumber(data.number)) {
    return "El número de factura debe ser EEE-PPP-NNNNNNN (ej. 001-001-0000123).";
  }
  if (!data.currency?.trim()) return "Indicá la moneda.";
  if (!(data.exchangeRate > 0)) return "El tipo de cambio debe ser mayor a cero.";
  for (const key of ["base10", "vat10", "base5", "vat5", "exempt"] as const) {
    if (data[key] < 0 || Number.isNaN(data[key])) {
      return "Los importes no pueden ser negativos.";
    }
  }
  if (purchaseTotal(data) <= 0) {
    return "El total de la compra debe ser mayor a cero.";
  }
  return null;
}

export const ANNUL_ONLY_APPROVED_MSG =
  "Solo se puede anular un registro aprobado. Contabilizalo primero.";
