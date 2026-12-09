import type { Prisma } from "@prisma/client";
import { COMPANY_ACTIVITIES, type CompanyActivity } from "@/lib/company-activities";

/** Grupos iniciales típicos (código estable + nombre). */
export const DEFAULT_ASSET_GROUPS = [
  { code: "otro", name: "Otro grupo" },
  { code: "construcciones", name: "Construcciones y mejoras" },
  { code: "utilitarios", name: "Utilitarios" },
  { code: "automotores", name: "Automotores de categoría general" },
  { code: "maquinarias", name: "Maquinarias e implementos" },
  { code: "informatica", name: "Equipos de informática" },
  { code: "muebles", name: "Muebles y equipos en general" },
  { code: "herramientas", name: "Herramientas" },
] as const;

export type AssetGroupFiscalRuleInput = {
  activity: CompanyActivity | string;
  enabled: boolean;
  usefulLifeYears: number | null;
  residualPercent: number | null;
  norma: string | null;
  validFrom: string | null; // YYYY-MM-DD
  validTo: string | null;
};

export function emptyFiscalRules(): AssetGroupFiscalRuleInput[] {
  return COMPANY_ACTIVITIES.map((activity) => ({
    activity,
    enabled: false,
    usefulLifeYears: null,
    residualPercent: null,
    norma: null,
    validFrom: null,
    validTo: null,
  }));
}

export function parseDateOnly(value: string | null | undefined): Date | null {
  if (!value?.trim()) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDateOnly(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/** Valida reglas fiscales al guardar. */
export function validateFiscalRules(rules: AssetGroupFiscalRuleInput[]): string | null {
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (!COMPANY_ACTIVITIES.includes(rule.activity as CompanyActivity)) {
      return `Actividad fiscal desconocida: ${rule.activity}`;
    }
    if (!rule.validFrom?.trim()) {
      return `«Vigente desde» es obligatorio al habilitar ${rule.activity}.`;
    }
    const from = parseDateOnly(rule.validFrom);
    if (!from) return `Fecha «Vigente desde» inválida en ${rule.activity}.`;
    if (rule.validTo?.trim()) {
      const to = parseDateOnly(rule.validTo);
      if (!to) return `Fecha «Vigente hasta» inválida en ${rule.activity}.`;
      if (to.getTime() < from.getTime()) {
        return `«Vigente hasta» no puede ser anterior a «Vigente desde» (${rule.activity}).`;
      }
    }
    if (rule.usefulLifeYears != null) {
      if (!Number.isInteger(rule.usefulLifeYears) || rule.usefulLifeYears < 0) {
        return `Vida útil inválida en ${rule.activity}.`;
      }
    }
    if (rule.residualPercent != null) {
      if (rule.residualPercent < 0 || rule.residualPercent > 100) {
        return `Valor residual fiscal (%) debe estar entre 0 y 100 (${rule.activity}).`;
      }
    }
  }
  return null;
}

/**
 * Elige la regla vigente del grupo según la fecha de factura
 * (o, si no hay, la de incorporación).
 */
export function pickFiscalRuleForDate(
  rules: Array<{
    activity: string;
    enabled: boolean;
    validFrom: Date | string | null;
    validTo: Date | string | null;
  }>,
  activity: string,
  referenceDate: Date,
): (typeof rules)[number] | null {
  const day = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate(),
  );
  const candidates = rules.filter((r) => {
    if (!r.enabled || r.activity !== activity) return false;
    const from = r.validFrom
      ? (r.validFrom instanceof Date ? r.validFrom : new Date(r.validFrom))
      : null;
    if (!from || Number.isNaN(from.getTime())) return false;
    const fromDay = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
    if (day < fromDay) return false;
    if (r.validTo) {
      const to = r.validTo instanceof Date ? r.validTo : new Date(r.validTo);
      if (Number.isNaN(to.getTime())) return false;
      const toDay = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
      if (day > toDay) return false;
    }
    return true;
  });
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const af = a.validFrom instanceof Date ? a.validFrom : new Date(a.validFrom!);
    const bf = b.validFrom instanceof Date ? b.validFrom : new Date(b.validFrom!);
    return bf.getTime() - af.getTime();
  });
  return candidates[0];
}

export async function ensureDefaultAssetGroups(
  companyId: string,
  tx: Prisma.TransactionClient | typeof import("@/lib/db").prisma,
) {
  const count = await tx.assetGroup.count({ where: { companyId } });
  if (count > 0) return;
  await tx.assetGroup.createMany({
    data: DEFAULT_ASSET_GROUPS.map((g) => ({
      companyId,
      code: g.code,
      name: g.name,
      active: true,
    })),
  });
}
