/** Perfiles fiscales de la empresa. Actualmente comparten el plan base RG 49/14. */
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
