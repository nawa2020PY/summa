export type AccountLike = {
  id: string;
  code: string;
  name: string;
  type: string;
  parentCode?: string | null;
};

export type AccountNode = AccountLike & { children: AccountNode[] };

export function parentCodeOf(code: string): string | null {
  const parts = code.split(".");
  return parts.length > 1 ? parts.slice(0, -1).join(".") : null;
}

export function accountLevel(code: string): number {
  return code.split(".").length;
}

export function resolveParentCode(account: AccountLike): string | null {
  if (account.parentCode) return account.parentCode;
  return parentCodeOf(account.code);
}

/** Construye el árbol del plan a partir de códigos / parentCode. */
export function buildAccountTree(accounts: AccountLike[]): AccountNode[] {
  const byCode = new Map<string, AccountNode>();
  for (const a of accounts) {
    byCode.set(a.code, { ...a, children: [] });
  }

  const roots: AccountNode[] = [];
  for (const node of byCode.values()) {
    const parent = resolveParentCode(node);
    if (parent && byCode.has(parent)) {
      byCode.get(parent)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  function sortRec(nodes: AccountNode[]) {
    nodes.sort((a, b) =>
      a.code.localeCompare(b.code, "es", { numeric: true, sensitivity: "base" }),
    );
    for (const n of nodes) sortRec(n.children);
  }
  sortRec(roots);
  return roots;
}

/** Códigos ancestros (sin incluir el propio) para expandir el camino. */
export function ancestorCodes(code: string): string[] {
  const parts = code.split(".");
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    out.push(parts.slice(0, i).join("."));
  }
  return out;
}

export function findAccountName(
  accounts: AccountLike[],
  code: string | null | undefined,
): string | null {
  if (!code) return null;
  return accounts.find((a) => a.code === code)?.name ?? null;
}
