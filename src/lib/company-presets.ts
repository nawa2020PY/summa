/** Plantillas de asientos propuestos de venta y compra por Empresa. */

import {
  ALL_PURCHASE_PRESET_TEMPLATES,
  type PresetFamily,
  type PresetTemplateRow,
} from "@/lib/party-presets";

export type AccountRef = { id: string; code: string; name: string };

export type CompanyPresetModeValue =
  | "SALE_CASH"
  | "SALE_CREDIT"
  | "PURCHASE_CASH"
  | "PURCHASE_CREDIT";

export type CompanyPresetRoleValue =
  | "IVA_10"
  | "IVA_5"
  | "GRAVADAS_10"
  | "GRAVADAS_5"
  | "EXENTAS"
  | "CONTRAPARTIDA";

export type CompanyPresetFamilyValue = PresetFamily;

export type CompanyResolvedPresetLine = {
  mode: CompanyPresetModeValue;
  role: CompanyPresetRoleValue;
  family: CompanyPresetFamilyValue;
  label: string;
  accountId: string;
  account: AccountRef | null;
  locked: boolean;
  sortOrder: number;
  sampleDebit: number;
  sampleCredit: number;
};

export type CompanyPresetTemplateRow = {
  mode: CompanyPresetModeValue;
  role: CompanyPresetRoleValue;
  family: CompanyPresetFamilyValue;
  label: string;
  defaultCode: string;
  locked: boolean;
  sortOrder: number;
  sampleDebit: number;
  sampleCredit: number;
};

const SALE_CREDIT_SIDE: Array<{
  role: CompanyPresetRoleValue;
  label: string;
  defaultCode: string;
  locked: boolean;
  sortOrder: number;
  sampleDebit: number;
  sampleCredit: number;
}> = [
  {
    role: "IVA_5",
    label: "Iva 5",
    defaultCode: "02.01.03.01.02.02",
    locked: true,
    sortOrder: 2,
    sampleDebit: 0,
    sampleCredit: 5000,
  },
  {
    role: "IVA_10",
    label: "Iva 10",
    defaultCode: "02.01.03.01.02.01",
    locked: true,
    sortOrder: 3,
    sampleDebit: 0,
    sampleCredit: 10000,
  },
  {
    role: "EXENTAS",
    label: "Exentas",
    defaultCode: "04.01.02",
    locked: false,
    sortOrder: 4,
    sampleDebit: 0,
    sampleCredit: 100000,
  },
  {
    role: "GRAVADAS_5",
    label: "Gravadas 5",
    defaultCode: "04.01.01.02",
    locked: false,
    sortOrder: 5,
    sampleDebit: 0,
    sampleCredit: 100000,
  },
  {
    role: "GRAVADAS_10",
    label: "Gravadas 10",
    defaultCode: "04.01.01.01",
    locked: false,
    sortOrder: 6,
    sampleDebit: 0,
    sampleCredit: 100000,
  },
];

export const SALE_CASH_TEMPLATE: CompanyPresetTemplateRow[] = [
  {
    mode: "SALE_CASH",
    family: "COMMON",
    role: "CONTRAPARTIDA",
    label: "Activo",
    defaultCode: "01.01.01.02.01",
    locked: false,
    sortOrder: 1,
    sampleDebit: 315000,
    sampleCredit: 0,
  },
  ...SALE_CREDIT_SIDE.map((r) => ({
    ...r,
    mode: "SALE_CASH" as const,
    family: "COMMON" as const,
  })),
];

export const SALE_CREDIT_TEMPLATE: CompanyPresetTemplateRow[] = [
  {
    mode: "SALE_CREDIT",
    family: "COMMON",
    role: "CONTRAPARTIDA",
    label: "Activo",
    defaultCode: "01.01.03.01",
    locked: false,
    sortOrder: 1,
    sampleDebit: 315000,
    sampleCredit: 0,
  },
  ...SALE_CREDIT_SIDE.map((r) => ({
    ...r,
    mode: "SALE_CREDIT" as const,
    family: "COMMON" as const,
  })),
];

export const ALL_SALE_PRESET_TEMPLATES: CompanyPresetTemplateRow[] = [
  ...SALE_CASH_TEMPLATE,
  ...SALE_CREDIT_TEMPLATE,
];

function purchaseRowToCompany(t: PresetTemplateRow): CompanyPresetTemplateRow {
  return {
    mode: t.mode,
    role: t.role,
    family: t.family,
    label: t.label,
    defaultCode: t.defaultCode,
    locked: t.locked,
    sortOrder: t.sortOrder,
    sampleDebit: t.sampleDebit,
    sampleCredit: t.sampleCredit,
  };
}

export const ALL_PURCHASE_COMPANY_PRESET_TEMPLATES: CompanyPresetTemplateRow[] =
  ALL_PURCHASE_PRESET_TEMPLATES.map(purchaseRowToCompany);

export const ALL_COMPANY_PRESET_TEMPLATES: CompanyPresetTemplateRow[] = [
  ...ALL_SALE_PRESET_TEMPLATES,
  ...ALL_PURCHASE_COMPANY_PRESET_TEMPLATES,
];

export const COMPANY_GROUPS = ["PREDETERMINADO"] as const;

export function companyPresetLineKey(
  line: Pick<
    CompanyResolvedPresetLine,
    "mode" | "family" | "role" | "sortOrder"
  >,
): string {
  return `${line.mode}|${line.family}|${line.role}|${line.sortOrder}`;
}

export function companyRoleLabel(
  role: CompanyPresetRoleValue,
  mode: CompanyPresetModeValue,
): string {
  if (role === "CONTRAPARTIDA") {
    if (mode === "PURCHASE_CASH") return "Activo";
    if (mode === "PURCHASE_CREDIT") return "Pasivo";
    return "Activo";
  }
  const map: Record<CompanyPresetRoleValue, string> = {
    IVA_10: "Iva 10",
    IVA_5: "Iva 5",
    GRAVADAS_10: "Gravadas 10",
    GRAVADAS_5: "Gravadas 5",
    EXENTAS: "Exentas",
    CONTRAPARTIDA: "Activo",
  };
  return map[role];
}

export function findCompanyPresetTemplate(
  mode: CompanyPresetModeValue,
  role: CompanyPresetRoleValue,
  family?: CompanyPresetFamilyValue,
): CompanyPresetTemplateRow | undefined {
  if (family) {
    const exact = ALL_COMPANY_PRESET_TEMPLATES.find(
      (t) => t.mode === mode && t.role === role && t.family === family,
    );
    if (exact) return exact;
  }
  return ALL_COMPANY_PRESET_TEMPLATES.find(
    (t) => t.mode === mode && t.role === role,
  );
}

export function resolveCompanyPresetTemplates(
  accounts: AccountRef[],
  templates: CompanyPresetTemplateRow[] = ALL_COMPANY_PRESET_TEMPLATES,
): CompanyResolvedPresetLine[] {
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  return templates.map((t) => {
    const account = byCode.get(t.defaultCode) || null;
    return {
      mode: t.mode,
      role: t.role,
      family: t.family,
      label: t.label,
      accountId: account?.id || "",
      account,
      locked: t.locked,
      sortOrder: t.sortOrder,
      sampleDebit: t.sampleDebit,
      sampleCredit: t.sampleCredit,
    };
  });
}

export function resolveSalePresetTemplates(
  accounts: AccountRef[],
  templates: CompanyPresetTemplateRow[] = ALL_SALE_PRESET_TEMPLATES,
): CompanyResolvedPresetLine[] {
  return resolveCompanyPresetTemplates(accounts, templates);
}

export function resolvePurchasePresetTemplates(
  accounts: AccountRef[],
): CompanyResolvedPresetLine[] {
  return resolveCompanyPresetTemplates(
    accounts,
    ALL_PURCHASE_COMPANY_PRESET_TEMPLATES,
  );
}

export function salePresetsForMode(
  lines: CompanyResolvedPresetLine[],
  mode: CompanyPresetModeValue,
): CompanyResolvedPresetLine[] {
  return lines
    .filter((l) => l.mode === mode)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export const companyPresetsForMode = salePresetsForMode;
