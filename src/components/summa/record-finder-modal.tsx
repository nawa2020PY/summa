"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUpDown, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export type RecordFinderColumn<T> = {
  key: string;
  header: string;
  value: (row: T) => string;
  sortValue?: (row: T) => string | number;
  className?: string;
};

/** Filtro opcional para buscadores de cuenta contable. */
export type OnlyImputableToggle<T> = {
  getType: (row: T) => string | null | undefined;
  /** Por defecto true: solo imputables. */
  defaultChecked?: boolean;
  label?: string;
};

/** Configuración estándar del check «Solo imputables» en buscadores de cuenta. */
export const ACCOUNT_ONLY_IMPUTABLE_TOGGLE = {
  getType: (row: unknown) =>
    (row as { type?: string | null } | null | undefined)?.type ?? null,
  defaultChecked: true as boolean,
  label: "Solo imputables",
};

export function RecordFinderModal<T>({
  open,
  onOpenChange,
  title = "BUSCADOR DE REGISTROS",
  rows,
  columns,
  getRowId,
  initialSelectedId,
  onSelect,
  filterPlaceholder = "Filtrar...",
  onlyImputableToggle,
  multiple = false,
  onSelectMany,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  rows: T[];
  columns: RecordFinderColumn<T>[];
  getRowId: (row: T) => string;
  initialSelectedId?: string;
  onSelect: (row: T) => void;
  filterPlaceholder?: string;
  /** Si se pasa, muestra el check «Solo imputables» (marcado por defecto). */
  onlyImputableToggle?: {
    getType: (row: T) => string | null | undefined;
    defaultChecked?: boolean;
    label?: string;
  };
  /** Selección múltiple con casillas; confirma con `onSelectMany`. */
  multiple?: boolean;
  onSelectMany?: (rows: T[]) => void;
}) {
  const imputableDefault = onlyImputableToggle?.defaultChecked !== false;
  const [filter, setFilter] = useState("");
  const [selectedId, setSelectedId] = useState(initialSelectedId || "");
  const [sortKey, setSortKey] = useState(columns[0]?.key || "");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [onlyImputable, setOnlyImputable] = useState(imputableDefault);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setFilter("");
    setCheckedIds([]);
    setSelectedId(initialSelectedId || "");
    setSortKey(columns[0]?.key || "");
    setSortDir("asc");
    setOnlyImputable(onlyImputableToggle?.defaultChecked !== false);
  }, [open, initialSelectedId, columns, onlyImputableToggle?.defaultChecked]);

  const filtered = useMemo(() => {
    let list = rows;
    if (onlyImputableToggle && onlyImputable) {
      list = list.filter(
        (row) => onlyImputableToggle.getType(row) === "IMPUTABLE",
      );
    }
    const q = filter.trim().toLowerCase();
    if (q) {
      list = list.filter((row) =>
        columns.some((col) => col.value(row).toLowerCase().includes(q)),
      );
    }
    const col = columns.find((c) => c.key === sortKey) || columns[0];
    if (!col) return list;
    const getter = col.sortValue || ((r: T) => col.value(r));
    return [...list].sort((a, b) => {
      const av = getter(a);
      const bv = getter(b);
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv), "es", { numeric: true });
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [
    rows,
    columns,
    filter,
    sortKey,
    sortDir,
    onlyImputable,
    onlyImputableToggle,
  ]);

  function toggleSort(key: string) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function toggleChecked(id: string) {
    setCheckedIds((xs) =>
      xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id],
    );
  }

  function confirm() {
    if (multiple) {
      const picked = rows.filter((r) => checkedIds.includes(getRowId(r)));
      if (!picked.length) return;
      onSelectMany?.(picked);
      onOpenChange(false);
      return;
    }
    const row = rows.find((r) => getRowId(r) === selectedId);
    if (!row) return;
    onSelect(row);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(36rem,85vh)] w-[min(36rem,calc(100%-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-xl border-0 bg-white p-0 shadow-2xl ring-0 sm:max-w-none"
      >
        <div className="flex items-center gap-2 bg-[oklch(0.32_0.06_250)] px-3 py-2.5 text-white">
          <img
            src="/summa/lupa-buscar.png"
            alt=""
            className="size-6 shrink-0 object-contain"
          />
          <DialogTitle className="flex-1 text-sm font-semibold tracking-wide text-white">
            {title}
          </DialogTitle>
          <button
            type="button"
            aria-label="Cerrar"
            className="flex size-6 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            onClick={() => onOpenChange(false)}
          >
            <X className="size-3.5" />
          </button>
        </div>

        <div className="border-b border-black/8 bg-[oklch(0.97_0.005_95)] px-3 py-2">
          <Input
            autoFocus
            className="h-9 rounded-lg border-black/15 bg-white"
            placeholder={filterPlaceholder}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {onlyImputableToggle ? (
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12px] text-black/65">
              <input
                type="checkbox"
                className="size-3.5 rounded border-black/25 accent-teal-700"
                checked={onlyImputable}
                onChange={(e) => setOnlyImputable(e.target.checked)}
              />
              <span>{onlyImputableToggle.label || "Solo imputables"}</span>
            </label>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full text-left text-[13px] leading-snug">
            <thead className="sticky top-0 z-10 bg-[oklch(0.90_0.025_210)]">
              <tr>
                {columns.map((col) => (
                  <th key={col.key} className="px-3 py-2 font-semibold text-[oklch(0.18_0.03_230)]">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 hover:text-teal-800"
                      onClick={() => toggleSort(col.key)}
                    >
                      {col.header}
                      {sortKey === col.key ? (
                        <ArrowDown
                          className={cn(
                            "size-3 opacity-70",
                            sortDir === "desc" && "rotate-180",
                          )}
                        />
                      ) : (
                        <ArrowUpDown className="size-3 opacity-40" />
                      )}
                    </button>
                  </th>
                ))}
                {multiple && (
                  <th className="w-10 px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      aria-label="Seleccionar todas"
                      className="size-3.5 accent-teal-700"
                      checked={
                        filtered.length > 0 &&
                        filtered.every((r) => checkedIds.includes(getRowId(r)))
                      }
                      onChange={(e) =>
                        setCheckedIds(
                          e.target.checked ? filtered.map((r) => getRowId(r)) : [],
                        )
                      }
                    />
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length + (multiple ? 1 : 0)}
                    className="px-3 py-8 text-center text-[13px] font-medium text-[oklch(0.35_0.02_250)]"
                  >
                    Sin resultados
                  </td>
                </tr>
              ) : (
                filtered.map((row, i) => {
                  const id = getRowId(row);
                  const selected = multiple
                    ? checkedIds.includes(id)
                    : id === selectedId;
                  return (
                    <tr
                      key={id}
                      className={cn(
                        "cursor-pointer border-l-4 border-transparent",
                        selected
                          ? "border-l-[oklch(0.45_0.12_250)] bg-[oklch(0.72_0.08_245)] text-white"
                          : i % 2 === 0
                            ? "bg-white hover:bg-teal-100/70"
                            : "bg-[oklch(0.93_0.02_210)] hover:bg-teal-100/70",
                      )}
                      onClick={() =>
                        multiple ? toggleChecked(id) : setSelectedId(id)
                      }
                      onDoubleClick={() => {
                        if (multiple) return;
                        setSelectedId(id);
                        onSelect(row);
                        onOpenChange(false);
                      }}
                    >
                      {columns.map((col) => (
                        <td
                          key={col.key}
                          className={cn(
                            "px-3 py-1.5 font-medium",
                            !selected && "text-[oklch(0.16_0.02_250)]",
                            col.className,
                          )}
                        >
                          {col.value(row)}
                        </td>
                      ))}
                      {multiple && (
                        <td className="px-3 py-1.5 text-center">
                          <input
                            type="checkbox"
                            aria-label="Seleccionar"
                            className="size-3.5 accent-teal-700"
                            checked={selected}
                            onChange={() => toggleChecked(id)}
                            onClick={(e) => e.stopPropagation()}
                          />
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end gap-2 border-t border-black/8 bg-[oklch(0.97_0.005_95)] px-3 py-2.5">
          <Button
            type="button"
            disabled={multiple ? checkedIds.length === 0 : !selectedId}
            className="bg-teal-700 text-white hover:bg-teal-600 disabled:opacity-40"
            onClick={confirm}
          >
            Seleccionar
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Cancelar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Botón chiquito solo con icono de lupa (sin texto). */
export function LookupButton({
  onClick,
  disabled,
  title = "Buscar",
}: {
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-black/10 bg-[oklch(0.97_0.005_95)] hover:bg-white disabled:opacity-40"
    >
      <img src="/summa/lupa-buscar.png" alt="" className="size-4 object-contain" />
    </button>
  );
}

/** Botón chiquito con + para alta rápida (p. ej. nueva persona). */
export function AddRecordButton({
  onClick,
  disabled,
  title = "Nuevo",
}: {
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-teal-700/30 bg-teal-700 text-white hover:bg-teal-600 disabled:opacity-40"
    >
      <span className="text-[16px] leading-none font-semibold" aria-hidden>
        +
      </span>
    </button>
  );
}
