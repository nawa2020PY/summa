import type { UserKind } from "@prisma/client";

export type PermissionKey =
  | "empresas"
  | "personas"
  | "plan_cuentas"
  | "cotizaciones"
  | "grupos_bienes"
  | "coeficientes_revaluo"
  | "bienes_uso"
  | "timbrados"
  | "asientos"
  | "libros_iva";

export function hasPermission(
  user: { kind: UserKind; permissions?: unknown },
  key: PermissionKey,
): boolean {
  if (user.kind === "SUBSCRIBER") return true;
  const perms = (user.permissions || {}) as Record<string, boolean>;
  return Boolean(perms[key]);
}
