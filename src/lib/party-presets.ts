/** Plantillas de asientos propuestos (compras contado / crédito) para Personas. */

export type PartyPresetModeValue = "PURCHASE_CASH" | "PURCHASE_CREDIT";
export type PartyPresetRoleValue =
  | "IVA_10"
  | "IVA_5"
  | "GRAVADAS_10"
  | "GRAVADAS_5"
  | "EXENTAS"
  | "CONTRAPARTIDA";

/** Familia visual del modelo propuesto (mercadería vs gasto). */
export type PresetFamily = "MERCADERIA" | "GASTO" | "COMMON";

export type PresetTemplateRow = {
  mode: PartyPresetModeValue;
  role: PartyPresetRoleValue;
  family: PresetFamily;
  label: string;
  /** Código RG 49/14 sugerido. */
  defaultCode: string;
  /** No se puede cambiar la cuenta (IVA). */
  locked: boolean;
  /** Se puede quitar al armar el proveedor (borra la fila). */
  removable: boolean;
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

const IVA_10 = {
  role: "IVA_10" as const,
  label: "Iva 10",
  defaultCode: "01.01.03.05.03.01",
  locked: true,
  removable: true,
  sampleDebit: 10000,
  sampleCredit: 0,
};

const IVA_5 = {
  role: "IVA_5" as const,
  label: "Iva 5",
  defaultCode: "01.01.03.05.03.02",
  locked: true,
  removable: true,
  sampleDebit: 5000,
  sampleCredit: 0,
};

/** Bloque debe: mercaderías / gastos con su IVA debajo de cada alícuota. */
function purchaseDebitBlock(
  mode: PartyPresetModeValue,
): PresetTemplateRow[] {
  return [
    {
      mode,
      family: "MERCADERIA",
      role: "GRAVADAS_10",
      label: "Mercaderías Gravadas 10",
      defaultCode: "01.01.04.01.01",
      locked: false,
      removable: true,
      sortOrder: 1,
      sampleDebit: 100000,
      sampleCredit: 0,
    },
    {
      mode,
      family: "MERCADERIA",
      ...IVA_10,
      sortOrder: 2,
    },
    {
      mode,
      family: "MERCADERIA",
      role: "GRAVADAS_5",
      label: "Mercaderías Gravadas 5",
      defaultCode: "01.01.04.01.02",
      locked: false,
      removable: true,
      sortOrder: 3,
      sampleDebit: 100000,
      sampleCredit: 0,
    },
    {
      mode,
      family: "MERCADERIA",
      ...IVA_5,
      sortOrder: 4,
    },
    {
      mode,
      family: "MERCADERIA",
      role: "EXENTAS",
      label: "Mercaderías Exentas",
      defaultCode: "01.01.04.01.03",
      locked: false,
      removable: true,
      sortOrder: 5,
      sampleDebit: 100000,
      sampleCredit: 0,
    },
    {
      mode,
      family: "GASTO",
      role: "GRAVADAS_10",
      label: "Gastos Gravadas 10",
      defaultCode: "11.04",
      locked: false,
      removable: true,
      sortOrder: 6,
      sampleDebit: 100000,
      sampleCredit: 0,
    },
    {
      mode,
      family: "GASTO",
      ...IVA_10,
      sortOrder: 7,
    },
    {
      mode,
      family: "GASTO",
      role: "GRAVADAS_5",
      label: "Gastos Gravadas 5",
      defaultCode: "11.04",
      locked: false,
      removable: true,
      sortOrder: 8,
      sampleDebit: 100000,
      sampleCredit: 0,
    },
    {
      mode,
      family: "GASTO",
      ...IVA_5,
      sortOrder: 9,
    },
    {
      mode,
      family: "GASTO",
      role: "EXENTAS",
      label: "Gastos Exentas",
      defaultCode: "11.04",
      locked: false,
      removable: true,
      sortOrder: 10,
      sampleDebit: 100000,
      sampleCredit: 0,
    },
  ];
}

export const PURCHASE_CASH_TEMPLATE: PresetTemplateRow[] = [
  ...purchaseDebitBlock("PURCHASE_CASH"),
  {
    mode: "PURCHASE_CASH",
    family: "COMMON",
    role: "CONTRAPARTIDA",
    label: "Activo",
    defaultCode: "01.01.01.02.01",
    locked: false,
    removable: false,
    sortOrder: 11,
    sampleDebit: 0,
    sampleCredit: 315000,
  },
];

export const PURCHASE_CREDIT_TEMPLATE: PresetTemplateRow[] = [
  ...purchaseDebitBlock("PURCHASE_CREDIT"),
  {
    mode: "PURCHASE_CREDIT",
    family: "COMMON",
    role: "CONTRAPARTIDA",
    label: "Pasivo",
    defaultCode: "02.01.01.01",
    locked: false,
    removable: false,
    sortOrder: 11,
    sampleDebit: 0,
    sampleCredit: 315000,
  },
];

/** Modelo completo propuesto al alta manual de Persona (puede tener roles duplicados por familia). */
export const ALL_PURCHASE_PRESET_TEMPLATES: PresetTemplateRow[] = [
  ...PURCHASE_CASH_TEMPLATE,
  ...PURCHASE_CREDIT_TEMPLATE,
];

/** Familia de asiento de compra usada en importación / alta automática. */
export type PurchaseJournalFamily = "MERCADERIA" | "GASTO";

export function purchaseTemplatesForFamily(
  family: PurchaseJournalFamily,
): PresetTemplateRow[] {
  return ALL_PURCHASE_PRESET_TEMPLATES.filter(
    (t) => t.family === family || t.family === "COMMON",
  );
}

/**
 * Default sin duplicados (solo mercaderías): alta automática / fallback de asiento
 * cuando la Persona aún no tiene presets guardados.
 */
export const PURCHASE_MERCHANDISE_TEMPLATES: PresetTemplateRow[] =
  purchaseTemplatesForFamily("MERCADERIA");

/** Solo gastos/servicios + contrapartida (importación Marangatu columna AC = S). */
export const PURCHASE_SERVICE_TEMPLATES: PresetTemplateRow[] =
  purchaseTemplatesForFamily("GASTO");

/** Infiere mercadería vs gasto a partir de la cuenta de gravadas/exentas. */
export function inferPurchaseFamilyFromAccountCode(
  code: string | null | undefined,
): PurchaseJournalFamily {
  const c = String(code || "").trim();
  if (c.startsWith("11.") || c.startsWith("10.") || c.startsWith("13.")) {
    return "GASTO";
  }
  return "MERCADERIA";
}

export function contrapartaLabel(mode: PartyPresetModeValue): string {
  return mode === "PURCHASE_CASH" ? "Activo" : "Pasivo";
}

export function roleLabel(
  role: PartyPresetRoleValue,
  mode: PartyPresetModeValue,
): string {
  if (role === "CONTRAPARTIDA") return contrapartaLabel(mode);
  return PRESET_ROLE_LABEL[role];
}

export function presetLineKey(
  line: Pick<ResolvedPresetLine, "mode" | "family" | "role" | "sortOrder">,
): string {
  return `${line.mode}|${line.family}|${line.role}|${line.sortOrder}`;
}

export type AccountRef = { id: string; code: string; name: string };

export type ResolvedPresetLine = {
  mode: PartyPresetModeValue;
  role: PartyPresetRoleValue;
  family: PresetFamily;
  label: string;
  accountId: string;
  account: AccountRef | null;
  locked: boolean;
  removable: boolean;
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
      family: t.family,
      label: t.label,
      accountId: account?.id || "",
      account,
      locked: t.locked,
      removable: t.removable,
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

/**
 * Valida que no queden roles duplicados por modalidad (mercadería y gasto a la vez).
 * Devuelve mensaje de error o null si está ok.
 */
export function validatePresetRolesUnique(
  lines: Array<{ mode: PartyPresetModeValue; role: PartyPresetRoleValue }>,
): string | null {
  const seen = new Set<string>();
  for (const line of lines) {
    const key = `${line.mode}|${line.role}`;
    if (seen.has(key)) {
      return (
        "Hay filas duplicadas del mismo tipo (p. ej. mercaderías y gastos). " +
        "Borrá las que no correspondan: debe quedar una sola cuenta por Iva 10, " +
        "Iva 5, Gravadas 10, Gravadas 5, Exentas y Contrapartida en Contado y en Crédito."
      );
    }
    seen.add(key);
  }
  return null;
}

function templateMatch(
  mode: PartyPresetModeValue,
  role: PartyPresetRoleValue,
  family?: PresetFamily,
): PresetTemplateRow | undefined {
  if (family) {
    const exact = ALL_PURCHASE_PRESET_TEMPLATES.find(
      (t) => t.mode === mode && t.role === role && t.family === family,
    );
    if (exact) return exact;
  }
  return (
    ALL_PURCHASE_PRESET_TEMPLATES.find(
      (t) => t.mode === mode && t.role === role && t.family === "MERCADERIA",
    ) ||
    ALL_PURCHASE_PRESET_TEMPLATES.find(
      (t) => t.mode === mode && t.role === role,
    )
  );
}

export type PartyPresetCreateRow = {
  mode: PartyPresetModeValue;
  role: PartyPresetRoleValue;
  accountId: string;
  locked: boolean;
  sortOrder: number;
  sampleDebit: number;
  sampleCredit: number;
};

/**
 * Copia asientos de compra de la Empresa (cuentas + orden) a filas de Persona.
 * Filtra mercadería o gasto + COMMON (contrapartida); respeta sortOrder
 * para que cada gravada quede con su IVA debajo.
 */
export function partyPurchasePresetsFromCompanyLines(
  lines: Array<{
    mode: string;
    role: string;
    family: string;
    accountId: string;
    locked: boolean;
    sortOrder: number;
    sampleDebit: unknown;
    sampleCredit: unknown;
  }>,
  family: PurchaseJournalFamily,
): PartyPresetCreateRow[] {
  const purchaseModes = new Set(["PURCHASE_CASH", "PURCHASE_CREDIT"]);
  return lines
    .filter(
      (l) =>
        purchaseModes.has(l.mode) &&
        (l.family === family || l.family === "COMMON"),
    )
    .map((l) => ({
      mode: l.mode as PartyPresetModeValue,
      role: l.role as PartyPresetRoleValue,
      accountId: l.accountId,
      locked: l.locked,
      sortOrder: l.sortOrder,
      sampleDebit: Number(l.sampleDebit) || 0,
      sampleCredit: Number(l.sampleCredit) || 0,
    }))
    .sort((a, b) => {
      if (a.mode !== b.mode) return a.mode.localeCompare(b.mode);
      return a.sortOrder - b.sortOrder;
    });
}

/** Filas listas para createMany: una sola familia (sin roles duplicados). */
export function presetLinesForCreate(
  accounts: AccountRef[],
  family: PurchaseJournalFamily = "MERCADERIA",
): PartyPresetCreateRow[] {
  return resolvePresetTemplates(accounts, purchaseTemplatesForFamily(family))
    .filter((p) => p.accountId)
    .map((p) => {
      const tpl = templateMatch(p.mode, p.role, p.family);
      return {
        mode: p.mode,
        role: p.role,
        accountId: p.accountId!,
        locked: tpl?.locked ?? p.locked,
        sortOrder: p.sortOrder ?? tpl?.sortOrder ?? 0,
        sampleDebit: p.sampleDebit ?? tpl?.sampleDebit ?? 0,
        sampleCredit: p.sampleCredit ?? tpl?.sampleCredit ?? 0,
      };
    });
}

export { templateMatch };

/** Rehidrata líneas guardadas en BD para la grilla (vista / edición). */
export function resolvedFromSavedPresetLine(l: {
  mode: PartyPresetModeValue;
  role: PartyPresetRoleValue;
  accountId: string;
  locked: boolean;
  sortOrder: number;
  sampleDebit: number | string;
  sampleCredit: number | string;
  account: AccountRef | null;
}): ResolvedPresetLine {
  const code = l.account?.code || "";
  let family: PresetFamily = "MERCADERIA";
  if (l.role === "CONTRAPARTIDA") family = "COMMON";
  else if (l.role === "IVA_10" || l.role === "IVA_5") family = "COMMON";
  else if (
    code.startsWith("11.") ||
    code.startsWith("10.") ||
    code.startsWith("13.")
  ) {
    family = "GASTO";
  }

  let label = roleLabel(l.role, l.mode);
  if (
    l.role === "GRAVADAS_10" ||
    l.role === "GRAVADAS_5" ||
    l.role === "EXENTAS"
  ) {
    if (family === "GASTO") {
      label =
        l.role === "EXENTAS"
          ? "Gastos Exentas"
          : l.role === "GRAVADAS_10"
            ? "Gastos Gravadas 10"
            : "Gastos Gravadas 5";
    } else {
      label =
        l.role === "EXENTAS"
          ? "Mercaderías Exentas"
          : l.role === "GRAVADAS_10"
            ? "Mercaderías Gravadas 10"
            : "Mercaderías Gravadas 5";
    }
  }

  return {
    mode: l.mode,
    role: l.role,
    family,
    label,
    accountId: l.accountId,
    account: l.account,
    locked: l.locked,
    removable: l.role !== "CONTRAPARTIDA",
    sortOrder: l.sortOrder,
    sampleDebit: Number(l.sampleDebit) || 0,
    sampleCredit: Number(l.sampleCredit) || 0,
  };
}
