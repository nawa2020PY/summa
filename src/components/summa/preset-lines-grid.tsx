"use client";

import { useState } from "react";
import { Lock, Pencil } from "lucide-react";
import {
  ACCOUNT_ONLY_IMPUTABLE_TOGGLE,
  RecordFinderModal,
} from "@/components/summa/record-finder-modal";
import { formatPyg } from "@/lib/money";
import { cn } from "@/lib/utils";

type AccountOpt = {
  id: string;
  code: string;
  name: string;
  type?: string | null;
};

export type PresetLineRow = {
  mode: string;
  role: string;
  family?: string;
  label?: string;
  accountId: string;
  account: AccountOpt | null;
  locked: boolean;
  sortOrder: number;
  sampleDebit: number;
  sampleCredit: number;
};

function defaultLineKey(line: PresetLineRow): string {
  return `${line.mode}|${line.family || "COMMON"}|${line.role}|${line.sortOrder}`;
}

export function PresetLinesGrid({
  title,
  description,
  lines,
  accounts,
  editable,
  roleLabel,
  onChangeAccount,
  lineKey = defaultLineKey,
}: {
  title: string;
  description: string;
  lines: PresetLineRow[];
  accounts: AccountOpt[];
  editable: boolean;
  roleLabel: (role: string, line: PresetLineRow) => string;
  onChangeAccount: (lineKey: string, accountId: string) => void;
  lineKey?: (line: PresetLineRow) => string;
}) {
  const [editKey, setEditKey] = useState<string | null>(null);
  const editing = lines.find((l) => lineKey(l) === editKey);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      <div className="shrink-0">
        <h3 className="text-sm font-semibold text-[oklch(0.28_0.03_250)]">{title}</h3>
        <p className="mt-0.5 text-[12px] text-black/50">{description}</p>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-black/10">
        <table className="w-full text-left text-[12px] leading-tight">
          <thead className="sticky top-0 z-[1] bg-[oklch(0.94_0.02_210)]">
            <tr>
              <th className="px-2 py-1.5 font-medium">Tipo</th>
              <th className="px-2 py-1.5 font-medium">Cuenta</th>
              <th className="px-2 py-1.5 text-right font-medium">Debe</th>
              <th className="px-2 py-1.5 text-right font-medium">Haber</th>
              <th className="w-12 px-2 py-1.5 text-center font-medium" />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, i) => {
              const key = lineKey(line);
              return (
                <tr
                  key={key}
                  className={cn(
                    "border-t border-black/5",
                    i % 2 === 1 && "bg-[oklch(0.97_0.01_230)]",
                  )}
                >
                  <td className="px-2 py-1.5 font-medium">
                    {line.label || roleLabel(line.role, line)}
                  </td>
                  <td className="px-2 py-1.5">
                    {line.account ? (
                      <span className="font-mono text-[11px]">
                        {line.account.code} — {line.account.name}
                      </span>
                    ) : (
                      <span className="text-amber-700">Sin cuenta en el plan</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-[11px]">
                    {line.sampleDebit > 0 ? formatPyg(line.sampleDebit) : ""}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-[11px]">
                    {line.sampleCredit > 0 ? formatPyg(line.sampleCredit) : ""}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    {line.locked || !editable ? (
                      <Lock
                        className="mx-auto size-3.5 text-black/35"
                        aria-label="Fija"
                      />
                    ) : (
                      <button
                        type="button"
                        className="inline-flex size-7 items-center justify-center rounded-md border border-black/10 bg-white text-teal-800 hover:bg-teal-50"
                        title="Cambiar cuenta"
                        aria-label="Cambiar cuenta"
                        onClick={() => setEditKey(key)}
                      >
                        <Pencil className="size-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <RecordFinderModal
        open={Boolean(editKey)}
        onOpenChange={(open) => {
          if (!open) setEditKey(null);
        }}
        title="Buscar cuenta contable"
        filterPlaceholder="Código o nombre…"
        rows={accounts}
        getRowId={(a) => a.id}
        initialSelectedId={editing?.accountId}
        onlyImputableToggle={ACCOUNT_ONLY_IMPUTABLE_TOGGLE}
        onSelect={(a) => {
          if (editKey) onChangeAccount(editKey, a.id);
          setEditKey(null);
        }}
        columns={[
          {
            key: "code",
            header: "Código",
            value: (a) => a.code,
            className: "font-mono whitespace-nowrap",
            sortValue: (a) => a.code,
          },
          {
            key: "name",
            header: "Cuenta",
            value: (a) => a.name,
            sortValue: (a) => a.name,
          },
        ]}
      />
    </div>
  );
}
