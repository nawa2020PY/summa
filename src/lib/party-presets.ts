/** Plantillas de asientos propuestos (compras contado / crédito) para Personas. */

export type PartyPresetModeValue = "PURCHASE_CASH" | "PURCHASE_CREDIT";
export type PartyPresetRoleValue =
  | "IVA_10"
  | "IVA_5"
  | "GRAVADAS_10"
  | "GRAVADAS_5"
  | "EXENTAS"
  | "CONTRAPARTIDA";

export type PresetTemplateRow = {
  mode: PartyPresetModeValue;
  role: PartyPresetRoleValue;
  label: string;
  /** Código RG 49/14 sugerido. */
  defaultCode: string;
  locked: boolean;
  sortOrder: number;
  sampleDebit: number;
  sampleCredit: number;
};

export const PRESET_ROLE_LABEL: Record<PartyPresetRoleValue, string> = {
  IVA_10: "Iva 10",
  IVA_5: "Iva 5",
  GRAVADAS_10: "Gravadas 10",
  GRAVADAS_5: "Gravadas 5",
  EXENTAS: "Exentas",
  CONTRAPARTIDA: "Contrapartida",
};

const SHARED_DEBIT_ROWS: Array<{
  role: PartyPresetRoleValue;
  label: string;
  defaultCode: string;
  locked: boolean;
  sortOrder: number;
  sampleDebit: number;
  sampleCredit: number;
}> = [
  {
    role: "IVA_10",
    label: "Iva 10",
    defaultCode: "01.01.03.05.03.01",
    locked: true,
    sortOrder: 1,
    sampleDebit: 10000,
    sampleCredit: 0,
  },
  {
    role: "IVA_5",
    label: "Iva 5",
    defaultCode: "01.01.03.05.03.02",
    locked: true,
    sortOrder: 2,
    sampleDebit: 5000,
    sampleCredit: 0,
  },
  {
    role: "GRAVADAS_10",
    label: "Gravadas 10",
    defaultCode: "01.01.04.01.01",
    locked: false,
    sortOrder: 3,
    sampleDebit: 100000,
    sampleCredit: 0,
  },
  {
    role: "GRAVADAS_5",
    label: "Gravadas 5",
    defaultCode: "01.01.04.01.02",
    locked: false,
    sortOrder: 4,
    sampleDebit: 100000,
    sampleCredit: 0,
  },
  {
    role: "EXENTAS",
    label: "Exentas",
    defaultCode: "01.01.04.01.03",
    locked: false,
    sortOrder: 5,
    sampleDebit: 100000,
    sampleCredit: 0,
  },
];

export const PURCHASE_CASH_TEMPLATE: PresetTemplateRow[] = [
  ...SHARED_DEBIT_ROWS.map((r) => ({ ...r, mode: "PURCHASE_CASH" as const })),
  {
    mode: "PURCHASE_CASH",
    role: "CONTRAPARTIDA",
    label: "Activo",
    defaultCode: "01.01.01.02.01",
    locked: false,
    sortOrder: 6,
    sampleDebit: 0,
    sampleCredit: 315000,
  },
];

export const PURCHASE_CREDIT_TEMPLATE: PresetTemplateRow[] = [
  ...SHARED_DEBIT_ROWS.map((r) => ({ ...r, mode: "PURCHASE_CREDIT" as const })),
  {
    mode: "PURCHASE_CREDIT",
    role: "CONTRAPARTIDA",
    label: "Pasivo",
    defaultCode: "02.01.01.01",
    locked: false,
    sortOrder: 6,
    sampleDebit: 0,
    sampleCredit: 315000,
  },
];

export const ALL_PURCHASE_PRESET_TEMPLATES: PresetTemplateRow[] = [
  ...PURCHASE_CASH_TEMPLATE,
  ...PURCHASE_CREDIT_TEMPLATE,
];

export function contrapartaLabel(mode: PartyPresetModeValue): string {
  return mode === "PURCHASE_CASH" ? "Activo" : "Pasivo";
}

export function roleLabel(role: PartyPresetRoleValue, mode: PartyPresetModeValue): string {
  if (role === "CONTRAPARTIDA") return contrapartaLabel(mode);
  return PRESET_ROLE_LABEL[role];
}

export type AccountRef = { id: string; code: string; name: string };

export type ResolvedPresetLine = {
  mode: PartyPresetModeValue;
  role: PartyPresetRoleValue;
  label: string;
  accountId: string;
  account: AccountRef | null;
  locked: boolean;
  sortOrder: number;
  sampleDebit: number;
  sampleCredit: number;
};

/** Resuelve plantillas contra el plan de cuentas de la empresa (por código). */
export function resolvePresetTemplates(
  accounts: AccountRef[],
  templates: PresetTemplateRow[] = ALL_PURCHASE_PRESET_TEMPLATES,
): ResolvedPresetLine[] {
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

export function presetsForMode(
  lines: ResolvedPresetLine[],
  mode: PartyPresetModeValue,
): ResolvedPresetLine[] {
  return lines
    .filter((l) => l.mode === mode)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/** Filas listas para `partyPresetLine.createMany` (asientos predeterminados Personas). */
export function presetLinesForCreate(
  accounts: AccountRef[],
): Array<{
  mode: PartyPresetModeValue;
  role: PartyPresetRoleValue;
  accountId: string;
  locked: boolean;
  sortOrder: number;
  sampleDebit: number;
  sampleCredit: number;
}> {
  return resolvePresetTemplates(accounts)
    .filter((p) => p.accountId)
    .map((p) => {
      const tpl = ALL_PURCHASE_PRESET_TEMPLATES.find(
        (t) => t.mode === p.mode && t.role === p.role,
      );
      return {
        mode: p.mode,
        role: p.role,
        accountId: p.accountId,
        locked: tpl?.locked ?? p.locked,
        sortOrder: p.sortOrder ?? tpl?.sortOrder ?? 0,
        sampleDebit: p.sampleDebit ?? tpl?.sampleDebit ?? 0,
        sampleCredit: p.sampleCredit ?? tpl?.sampleCredit ?? 0,
      };
    });
}
