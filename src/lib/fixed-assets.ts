import { parseDateOnly } from "@/lib/asset-groups";

export const FIXED_ASSET_COMPUTE_FROM = [
  "CURRENT_FISCAL_PERIOD",
  "NEXT_FISCAL_PERIOD",
] as const;

export type FixedAssetComputeFromValue = (typeof FIXED_ASSET_COMPUTE_FROM)[number];

export const COMPUTE_FROM_LABELS: Record<FixedAssetComputeFromValue, string> = {
  CURRENT_FISCAL_PERIOD: "Período fiscal actual",
  NEXT_FISCAL_PERIOD: "Siguiente período fiscal",
};

export function computeFromLabel(value: string | null | undefined): string {
  if (!value) return "—";
  return COMPUTE_FROM_LABELS[value as FixedAssetComputeFromValue] || value;
}

export function parseMoneyInput(raw: string): number | null {
  const trimmed = raw.trim().replace(/\s/g, "");
  if (!trimmed) return null;
  // PY: puntos de miles y coma decimal (5.000.000 / 1.250,50). Sin coma, puntos = miles.
  let normalized: string;
  if (trimmed.includes(",")) {
    normalized = trimmed.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(trimmed)) {
    normalized = trimmed.replace(/\./g, "");
  } else {
    normalized = trimmed;
  }
  const n = Number(normalized);
  if (!Number.isFinite(n)) return null;
  return n;
}

export function formatMoneyPy(value: number | string | null | undefined): string {
  if (value == null || value === "") return "—";
  const n = typeof value === "number" ? value : Number(value);
  if (Number.isNaN(n)) return String(value);
  return n.toLocaleString("es-PY", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

export type FixedAssetInput = {
  groupId: string;
  code: string;
  description: string;
  partyId?: string | null;
  invoiceNumber?: string | null;
  invoiceDate?: string | null;
  stampNumber?: string | null;
  stampExpiry?: string | null;
  quantity: number;
  fiscalCostWithoutVat: number;
  accountingUsefulLifeYears: number;
  accountingCostWithoutVat: number;
  computeFrom: FixedAssetComputeFromValue;
  decommissioned?: boolean;
  decommissionedAt?: string | null;
};

export function validateFixedAssetInput(
  data: FixedAssetInput,
  { requireDecommissionDate, generatedCode }: { requireDecommissionDate: boolean; generatedCode?: boolean },
): string | null {
  if (!data.groupId?.trim()) return "Seleccioná un grupo de bienes.";
  if (!generatedCode && !data.code?.trim()) return "El código es obligatorio.";
  if (!data.description?.trim()) return "La descripción es obligatoria.";
  if (!Number.isInteger(data.quantity) || data.quantity < 1) {
    return "La cantidad debe ser un entero mayor o igual a 1.";
  }
  if (!(data.fiscalCostWithoutVat > 0)) {
    return "El costo total fiscal sin IVA debe ser mayor que cero.";
  }
  if (!(data.accountingCostWithoutVat > 0)) {
    return "El costo total contable sin IVA debe ser mayor que cero.";
  }
  if (
    !Number.isInteger(data.accountingUsefulLifeYears) ||
    data.accountingUsefulLifeYears < 1
  ) {
    return "La vida útil contable debe ser un entero mayor o igual a 1.";
  }
  if (!FIXED_ASSET_COMPUTE_FROM.includes(data.computeFrom)) {
    return "Computar desde no es válido.";
  }
  if (data.invoiceDate && !parseDateOnly(data.invoiceDate)) {
    return "La fecha de factura no es válida (usá AAAA-MM-DD).";
  }
  if (data.stampExpiry && !parseDateOnly(data.stampExpiry)) {
    return "El vencimiento del timbrado no es válido (usá AAAA-MM-DD).";
  }
  if (requireDecommissionDate) {
    if (!data.decommissioned) {
      return null;
    }
    if (!data.decommissionedAt || !parseDateOnly(data.decommissionedAt)) {
      return "Indicá la fecha de baja.";
    }
  }
  return null;
}

export { parseDateOnly };
