/** Perfil fiscal de la empresa (no cambia el plan RG 49/14 importado). */
export const COMPANY_ACTIVITIES = [
  "IRE-GENERAL/IRACIS",
  "IRE-GENERAL/IRAGRO",
  "IRE-SIMPLE/IRPC",
  "IVA",
  "IRP",
  "IVA & IRP",
] as const;

export type CompanyActivity = (typeof COMPANY_ACTIVITIES)[number];

export const DEFAULT_COMPANY_ACTIVITY: CompanyActivity = "IRE-GENERAL/IRACIS";
