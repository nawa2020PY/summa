export const ACCESS_GROUPS = [
  { label: "Datos maestros", options: [
    ["personas", "Personas", "/app/personas"],
    ["plan_cuentas", "Plan de cuentas", "/app/plan-cuentas"],
    ["cotizaciones", "Cotizaciones", "/app/cotizaciones"],
    ["grupos_bienes", "Grupos de bienes", "/app/grupos-bienes"],
    ["coeficientes_revaluo", "Coeficiente de revalúo", "/app/coeficientes-revaluo"],
    ["bienes_uso", "Bienes de uso", "/app/bienes-uso"],
    ["timbrados", "Timbrados", "/app/timbrados"],
  ] },
  { label: "Movimientos", options: [
    ["asientos", "Asientos", "/app/asientos"],
    ["compras", "Facturas de compra", "/app/movimientos/facturas/compras"],
    ["ventas", "Facturas de venta", "/app/movimientos/facturas/ventas"],
    ["nc_compras", "Notas de crédito de compra", "/app/movimientos/nc/compras"],
    ["nc_ventas", "Notas de crédito de venta", "/app/movimientos/nc/ventas"],
    ["nd_ventas", "Notas de débito de venta", "/app/movimientos/nd/ventas"],
    ["pagos", "Pagos", "/app/movimientos/recibos/pagos"],
    ["cobros", "Cobros", "/app/movimientos/recibos/cobros"],
    ["ret_emitidas", "Retenciones emitidas", "/app/movimientos/retenciones/emitidas"],
    ["ret_recibidas", "Retenciones recibidas", "/app/movimientos/retenciones/recibidas"],
    ["revaluo_depreciacion", "Revalúo y depreciación", "/app/movimientos/revaluo-depreciacion"],
    ["revaluo_moneda", "Revalúo de moneda extranjera", "/app/movimientos/revaluo-moneda-extranjera"],
    ["cierre_mensual", "Período Mensual", "/app/movimientos/cierres/periodo-mensual"],
    ["cierre_fiscal", "Ejercicio Fiscal", "/app/movimientos/cierres/ejercicio-fiscal"],
  ] },
  { label: "Rutinas", options: [
    ["marangatu", "Importar Documentos Marangatu", "/app/rutinas/importar-documentos-marangatu"],
    ["marangatu_export", "Exportar Documentos Marangatu", "/app/rutinas/exportar-documentos-marangatu"],
  ] },
  { label: "Informes", options: [
    ["cuentas_cobrar", "Cuentas a Cobrar", "/app/cuentas-pendientes/cobrar"],
    ["cuentas_pagar", "Cuentas a Pagar", "/app/cuentas-pendientes/pagar"],
    ["diario", "Libro Diario", "/app/libros-contables/diario"],
    ["mayor", "Libro Mayor", "/app/libros-contables/mayor"],
    ["estados_financieros", "Estados financieros", "/app/estados-financieros"],
    ["informe_rg55", "Compra-Venta IRE-IRP (RG 55/2020)", "/app/informe-rg55"],
    ["iva_ventas", "Libro IVA ventas", "/app/libros-iva/ventas"],
    ["iva_compras", "Libro IVA compras", "/app/libros-iva/compras"],
    ["informe_cobros", "Recibos de Cobros", "/app/informe-recibos/cobros"],
    ["informe_pagos", "Recibos de Pagos", "/app/informe-recibos/pagos"],
    ["informe_ret_recibidas", "Retenciones recibidas", "/app/informe-retenciones/recibidas"],
    ["informe_ret_emitidas", "Retenciones emitidas", "/app/informe-retenciones/emitidas"],
    ["hojas_rubricadas", "Hojas rubricadas", "/app/hojas-rubricadas"],
    ["informe_plan_cuentas", "Plan de Cuentas", "/app/informe-plan-cuentas"],
    ["informe_bienes_uso", "Bienes de Uso", "/app/informe-bienes-uso"],
    ["informe_timbrados_utilizados", "Timbrados utilizados", "/app/informe-timbrados"],
    ["informe_vencimientos_timbrados", "Vencimientos de timbrados", "/app/informe-vencimientos-timbrados"],
  ] },
] as const;

export type AccessKey = (typeof ACCESS_GROUPS)[number]["options"][number][0];
export const ACCESS_OPTIONS = ACCESS_GROUPS.flatMap(({ options }) => [...options]);
export const ACCESS_LEVELS = ["ADMIN", "TOTAL", "RESTRICTED"] as const;
export const ACCESS_LABELS = { ADMIN: "Administrador", TOTAL: "Acceso total", RESTRICTED: "Acceso por permisos" } as const;

export type OperatorAccess = {
  level: (typeof ACCESS_LEVELS)[number];
  allCompanies: boolean;
  companyIds: string[];
  grants: Record<string, AccessKey[]>;
};
type AccessUser = { kind: string; permissions?: unknown };

export function isOperatorAccess(value: unknown): value is OperatorAccess {
  if (!value || typeof value !== "object" || !("level" in value)) return false;
  const access = value as OperatorAccess;
  return ACCESS_LEVELS.includes(access.level) && typeof access.allCompanies === "boolean" &&
    Array.isArray(access.companyIds) && Boolean(access.grants) && typeof access.grants === "object";
}

export function isSubscriptionAdmin(user: AccessUser) {
  return user.kind === "SUBSCRIBER" || (isOperatorAccess(user.permissions) && user.permissions.level === "ADMIN");
}

export function permittedCompanyIds(user: AccessUser): string[] | undefined {
  const access = user.permissions;
  return isSubscriptionAdmin(user) || !isOperatorAccess(access) || access.allCompanies
    ? undefined : access.companyIds;
}

const legacyAliases: Partial<Record<AccessKey, string>> = {
  compras: "libros_iva", ventas: "libros_iva", nc_compras: "libros_iva", nc_ventas: "libros_iva",
  nd_ventas: "libros_iva", pagos: "libros_iva", cobros: "libros_iva", ret_emitidas: "libros_iva",
  ret_recibidas: "libros_iva", marangatu: "libros_iva", iva_ventas: "libros_iva", iva_compras: "libros_iva",
  revaluo_depreciacion: "bienes_uso", revaluo_moneda: "asientos", diario: "asientos",
  mayor: "asientos", estados_financieros: "asientos",
};

export function companyPermissions(user: AccessUser, companyId: string): AccessKey[] {
  if (isSubscriptionAdmin(user)) return ACCESS_OPTIONS.map(([key]) => key);
  const access = user.permissions;
  if (isOperatorAccess(access)) {
    if (!access.allCompanies && !access.companyIds.includes(companyId)) return [];
    return access.level === "TOTAL" ? ACCESS_OPTIONS.map(([key]) => key) : access.grants[companyId] ?? [];
  }
  const legacy = access as Record<string, boolean> | null;
  return ACCESS_OPTIONS.map(([key]) => key).filter((key) => legacy?.[legacyAliases[key] ?? key] === true);
}
