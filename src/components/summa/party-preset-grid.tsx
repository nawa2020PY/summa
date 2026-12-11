"use client";

import { useState } from "react";
import { Lock, Pencil, Trash2 } from "lucide-react";
import {
  ACCOUNT_ONLY_IMPUTABLE_TOGGLE,
  RecordFinderModal,
} from "@/components/summa/record-finder-modal";
import { formatPyg } from "@/lib/money";
import {
  presetLineKey,
  type ResolvedPresetLine,
} from "@/lib/party-presets";
import { cn } from "@/lib/utils";

type AccountOpt = {
  id: string;
  code: string;
  name: string;
  type?: string | null;
};

export function PartyPresetGrid({
  title,
  description,
  mode: _mode,
  lines,
  accounts,
  editable,
  onChangeAccount,
  onRemoveLine,
}: {
  title: string;
  description: string;
  mode: ResolvedPresetLine["mode"];
  lines: ResolvedPresetLine[];
  accounts: AccountOpt[];
  editable: boolean;
  onChangeAccount: (lineKey: string, accountId: string) => void;
  onRemoveLine?: (lineKey: string) => void;
}) {
  void _mode;
  const [editKey, setEditKey] = useState<string | null>(null);
  const editing = lines.find((l) => presetLineKey(l) === editKey);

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
              <th className="w-20 px-2 py-1.5 text-center font-medium" />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, i) => {
              const key = presetLineKey(line);
              return (
                <tr
                  key={key}
                  className={cn(
                    "border-t border-black/5",
                    i % 2 === 1 && "bg-[oklch(0.97_0.01_230)]",
                  )}
                >
                  <td className="px-2 py-1.5 font-medium">{line.label}</td>
                  <td className="px-2 py-1.5">
                    {line.account ? (
                      <span className="font-mono text-[11px]">
                        {line.account.code} — {line.account.name}
                      </span>
                    ) : (
                      <span className="text-amber-700">
                        Sin cuenta en el plan
                      </span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-[11px]">
                    {line.sampleDebit > 0 ? formatPyg(line.sampleDebit) : ""}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-[11px]">
                    {line.sampleCredit > 0 ? formatPyg(line.sampleCredit) : ""}
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <div className="inline-flex items-center justify-center gap-1">
                      {line.locked || !editable ? (
                        <Lock
                          className="size-3.5 text-black/35"
                          aria-label="Cuenta fija"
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
                      {editable && line.removable && onRemoveLine ? (
                        <button
                          type="button"
                          className="inline-flex size-7 items-center justify-center rounded-md border border-black/10 bg-white text-rose-700 hover:bg-rose-50"
                          title="Quitar fila"
                          aria-label="Quitar fila"
                          onClick={() => onRemoveLine(key)}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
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
