"use client";

import { useEffect, useMemo, useState } from "react";
import { Minus, Plus } from "lucide-react";
import {
  accountLevel,
  ancestorCodes,
  buildAccountTree,
  type AccountLike,
  type AccountNode,
} from "@/lib/account-tree";
import { cn } from "@/lib/utils";

function flattenVisible(
  nodes: AccountNode[],
  expanded: Set<string>,
  depth = 0,
): { node: AccountNode; depth: number }[] {
  const out: { node: AccountNode; depth: number }[] = [];
  for (const node of nodes) {
    out.push({ node, depth });
    if (node.children.length > 0 && expanded.has(node.code)) {
      out.push(...flattenVisible(node.children, expanded, depth + 1));
    }
  }
  return out;
}

export function AccountTreeView({
  accounts,
  selectedCode,
  onSelect,
  className,
}: {
  accounts: AccountLike[];
  selectedCode?: string;
  onSelect?: (account: AccountLike) => void;
  className?: string;
}) {
  const tree = useMemo(() => buildAccountTree(accounts), [accounts]);

  const [expanded, setExpanded] = useState<Set<string>>(() => {
    // Por defecto: solo primer nivel visible (raíces contraídas).
    const initial = new Set<string>();
    if (selectedCode) {
      for (const code of ancestorCodes(selectedCode)) initial.add(code);
    }
    return initial;
  });

  useEffect(() => {
    if (!selectedCode) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const code of ancestorCodes(selectedCode)) next.add(code);
      return next;
    });
  }, [selectedCode]);

  const rows = useMemo(
    () => flattenVisible(tree, expanded),
    [tree, expanded],
  );

  function toggle(code: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  }

  function expandAll() {
    setExpanded(new Set(accounts.map((a) => a.code)));
  }

  function collapseToRoots() {
    setExpanded(new Set());
  }

  if (tree.length === 0) {
    return <p className="text-sm text-black/45">Sin cuentas para mostrar.</p>;
  }

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col gap-2", className)}>
      <div className="flex shrink-0 flex-wrap gap-2 text-[12px]">
        <button
          type="button"
          className="rounded-md border border-black/10 bg-white px-2 py-1 hover:bg-black/[0.03]"
          onClick={expandAll}
        >
          Expandir todo
        </button>
        <button
          type="button"
          className="rounded-md border border-black/10 bg-white px-2 py-1 hover:bg-black/[0.03]"
          onClick={collapseToRoots}
        >
          Solo raíces
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-black/10 bg-white shadow-sm">
        <table className="w-full text-left text-[13px] leading-snug">
          <thead className="bg-[oklch(0.90_0.025_210)] text-[oklch(0.18_0.03_230)]">
            <tr>
              <th className="sticky top-0 z-[2] bg-[oklch(0.90_0.025_210)] px-2.5 py-2 font-semibold tracking-wide">Código</th>
              <th className="sticky top-0 z-[2] bg-[oklch(0.90_0.025_210)] px-2.5 py-2 font-semibold tracking-wide">Nombre</th>
              <th className="sticky top-0 z-[2] w-16 bg-[oklch(0.90_0.025_210)] px-2.5 py-2 font-semibold tracking-wide">Nivel</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ node, depth }, i) => {
              const hasChildren = node.children.length > 0;
              const isOpen = expanded.has(node.code);
              const selected = selectedCode === node.code;
              const level = Math.max(0, accountLevel(node.code) - 1);

              return (
                <tr
                  key={node.id}
                  className={cn(
                    "border-t border-black/10 hover:bg-teal-100/70",
                    selected
                      ? "bg-teal-100"
                      : i % 2 === 0
                        ? "bg-white"
                        : "bg-[oklch(0.93_0.02_210)]",
                  )}
                >
                  <td className="px-2.5 py-1.5 align-middle font-medium text-[oklch(0.16_0.02_250)]">
                    <div
                      className="flex items-center gap-1 font-mono text-[12px]"
                      style={{ paddingLeft: `${depth * 0.85}rem` }}
                    >
                      {hasChildren ? (
                        <button
                          type="button"
                          className="inline-flex size-4 shrink-0 items-center justify-center rounded border border-black/25 bg-white text-[oklch(0.25_0.02_250)] hover:bg-black/[0.04]"
                          onClick={() => toggle(node.code)}
                          aria-label={isOpen ? "Contraer" : "Expandir"}
                          title={isOpen ? "Contraer" : "Expandir"}
                        >
                          {isOpen ? (
                            <Minus className="size-2.5" />
                          ) : (
                            <Plus className="size-2.5" />
                          )}
                        </button>
                      ) : (
                        <span className="inline-block size-4 shrink-0" />
                      )}
                      <span>{node.code}</span>
                    </div>
                  </td>
                  <td className="px-2.5 py-1.5 align-middle font-medium text-[oklch(0.16_0.02_250)]">
                    {onSelect ? (
                      <button
                        type="button"
                        className="text-left font-medium text-teal-900 underline-offset-2 hover:underline"
                        onClick={() => onSelect(node)}
                      >
                        {node.name}
                      </button>
                    ) : (
                      node.name
                    )}
                  </td>
                  <td className="px-2.5 py-1.5 align-middle font-medium text-[oklch(0.28_0.02_250)]">
                    {level}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
