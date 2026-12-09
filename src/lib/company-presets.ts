/** Plantillas de asientos propuestos de venta (contado / crédito) por Empresa. */

export type AccountRef = { id: string; code: string; name: string };

export type CompanyPresetModeValue = "SALE_CASH" | "SALE_CREDIT";
export type CompanyPresetRoleValue =
  | "IVA_10"
  | "IVA_5"
  | "GRAVADAS_10"
  | "GRAVADAS_5"
  | "EXENTAS"
  | "CONTRAPARTIDA";

export type CompanyResolvedPresetLine = {
  mode: CompanyPresetModeValue;
  role: CompanyPresetRoleValue;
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
    role: "CONTRAPARTIDA",
    label: "Activo",
    defaultCode: "01.01.01.02.01",
    locked: false,
    sortOrder: 1,
    sampleDebit: 315000,
    sampleCredit: 0,
  },
  ...SALE_CREDIT_SIDE.map((r) => ({ ...r, mode: "SALE_CASH" as const })),
];

export const SALE_CREDIT_TEMPLATE: CompanyPresetTemplateRow[] = [
  {
    mode: "SALE_CREDIT",
    role: "CONTRAPARTIDA",
    label: "Activo",
    defaultCode: "01.01.03.01",
    locked: false,
    sortOrder: 1,
    sampleDebit: 315000,
    sampleCredit: 0,
  },
  ...SALE_CREDIT_SIDE.map((r) => ({ ...r, mode: "SALE_CREDIT" as const })),
];

export const ALL_SALE_PRESET_TEMPLATES: CompanyPresetTemplateRow[] = [
  ...SALE_CASH_TEMPLATE,
  ...SALE_CREDIT_TEMPLATE,
];

export const COMPANY_GROUPS = ["PREDETERMINADO"] as const;

export function companyRoleLabel(
  role: CompanyPresetRoleValue,
  _mode: CompanyPresetModeValue,
): string {
  if (role === "CONTRAPARTIDA") return "Activo";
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

export function resolveSalePresetTemplates(
  accounts: AccountRef[],
  templates: CompanyPresetTemplateRow[] = ALL_SALE_PRESET_TEMPLATES,
): CompanyResolvedPresetLine[] {
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  return templates.map((t) => {
    const account = byCode.get(t.defaultCode) || null;
    return {
      mode: t.mode,
      role: t.role,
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

export function salePresetsForMode(
  lines: CompanyResolvedPresetLine[],
  mode: CompanyPresetModeValue,
): CompanyResolvedPresetLine[] {
  return lines
    .filter((l) => l.mode === mode)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}
