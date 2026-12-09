/**
 * Rama del plan RG 49/14 para activos fijos (bienes de uso).
 *
 * Bajo ACTIVO (01) → ACTIVO NO CORRIENTE (01.02):
 *   01.02.04  PROPIEDAD, PLANTA Y EQUIPO
 *     · INMUEBLES, RODADOS, MUEBLES, MAQUINARIAS, EQUIPOS, HERRAMIENTAS, …
 *     · (-) DEPRECIACIÓN ACUMULADA (contra; no se propone para grupos)
 *
 * Otras ramas de 01.02 (créditos LP, inventarios LP, intangibles, etc.)
 * no son bienes de uso depreciables de este maestro.
 */

export const DEFAULT_FIXED_ASSETS_BRANCH_CODE = "01.02.04";
export const DEFAULT_FIXED_ASSETS_BRANCH_LABEL = "PROPIEDAD, PLANTA Y EQUIPO";

export function resolveFixedAssetsBranchCode(
  companyBranch: string | null | undefined,
): string {
  const raw = companyBranch?.trim();
  return raw || DEFAULT_FIXED_ASSETS_BRANCH_CODE;
}

export function isUnderAccountBranch(accountCode: string, branchCode: string) {
  const code = accountCode.trim();
  const branch = branchCode.trim();
  if (!code || !branch) return false;
  return code === branch || code.startsWith(`${branch}.`);
}

/** Contra-cuenta típica de depreciación acumulada: no asignar a un grupo. */
export function isAccumulatedDepreciationAccount(account: {
  code: string;
  name: string;
}) {
  const name = account.name.toUpperCase();
  if (name.includes("DEPRECIACIÓN ACUMULADA") || name.includes("DEPRECIACION ACUMULADA")) {
    return true;
  }
  if (name.trim().startsWith("(-)") && name.includes("DEPRECI")) return true;
  return false;
}

export type AccountForBranch = {
  id: string;
  code: string;
  name: string;
  type?: string;
  active?: boolean;
};

/** Cuentas imputables de la rama de activos fijos (sin depreciación acumulada). */
export function filterFixedAssetAccounts<T extends AccountForBranch>(
  accounts: T[],
  branchCode: string | null | undefined,
): T[] {
  const branch = resolveFixedAssetsBranchCode(branchCode);
  return accounts.filter((a) => {
    if (a.active === false) return false;
    if (a.type && a.type !== "IMPUTABLE") return false;
    if (!isUnderAccountBranch(a.code, branch)) return false;
    if (isAccumulatedDepreciationAccount(a)) return false;
    return true;
  });
}

/** Mayorizadores candidatos a “rama” (hijos de ACTIVO NO CORRIENTE u otras). */
export function suggestFixedAssetBranchOptions<T extends AccountForBranch>(
  accounts: T[],
): T[] {
  return accounts.filter(
    (a) =>
      a.type === "MAYORIZADOR" &&
      (a.code === "01.02.04" || a.code.startsWith("01.02.")),
  );
}
