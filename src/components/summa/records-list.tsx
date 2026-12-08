"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Eye, Filter, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function RecordsChrome({
  title,
  toolbar,
  children,
  onNew,
  newLabel = "+ Nuevo",
  onDeleteSelected,
  deleteDisabled,
}: {
  title: string;
  toolbar?: React.ReactNode;
  children: React.ReactNode;
  onNew?: () => void;
  newLabel?: string;
  onDeleteSelected?: () => void;
  deleteDisabled?: boolean;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-black/5 bg-white/80 px-4 py-3 backdrop-blur">
        <h2 className="mr-auto font-[family-name:var(--font-display)] text-xl text-[oklch(0.22_0.03_250)]">
          {title}
        </h2>
        {toolbar}
        {onNew && (
          <Button onClick={onNew} className="bg-teal-700 text-white hover:bg-teal-600">
            {newLabel}
          </Button>
        )}
        {onDeleteSelected && (
          <Button
            variant="outline"
            disabled={deleteDisabled}
            onClick={onDeleteSelected}
            className="border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
          >
            Eliminar
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
    </div>
  );
}

export type ColumnDef<T> = {
  key: string;
  header: string;
  sortable?: boolean;
  filterable?: boolean;
  className?: string;
  cell: (row: T) => React.ReactNode;
  sortValue?: (row: T) => string | number;
  filterValue?: (row: T) => string;
};

export function RecordsTable<T extends { id: string }>({
  columns,
  rows,
  onView,
  onDelete,
  canDelete,
}: {
  columns: ColumnDef<T>[];
  rows: T[];
  onView?: (row: T) => void;
  onDelete?: (row: T) => void;
  canDelete?: (row: T) => boolean;
}) {
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [openFilter, setOpenFilter] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});

  const filtered = useMemo(() => {
    let data = [...rows];
    for (const [key, q] of Object.entries(filters)) {
      if (!q.trim()) continue;
      const col = columns.find((c) => c.key === key);
      data = data.filter((row) => {
        const raw = col?.filterValue?.(row) ?? String(col?.cell(row) ?? "");
        return raw.toLowerCase().includes(q.toLowerCase());
      });
    }
    if (sortKey) {
      const col = columns.find((c) => c.key === sortKey);
      data.sort((a, b) => {
        const av = col?.sortValue?.(a) ?? "";
        const bv = col?.sortValue?.(b) ?? "";
        if (av < bv) return sortDir === "asc" ? -1 : 1;
        if (av > bv) return sortDir === "asc" ? 1 : -1;
        return 0;
      });
    }
    return data;
  }, [rows, filters, sortKey, sortDir, columns]);

  function toggleSort(key: string) {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir("asc");
      return;
    }
    setSortDir((d) => (d === "asc" ? "desc" : "asc"));
  }

  const allSelected = filtered.length > 0 && filtered.every((r) => selected[r.id]);

  return (
    <div className="overflow-hidden rounded-xl border border-black/8 bg-white shadow-sm">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-[oklch(0.94_0.02_210)] text-[oklch(0.35_0.03_250)]">
          <tr>
            <th className="w-10 px-3 py-2">
              <input
                type="checkbox"
                checked={allSelected}
                onChange={(e) => {
                  const next: Record<string, boolean> = {};
                  if (e.target.checked) filtered.forEach((r) => (next[r.id] = true));
                  setSelected(next);
                }}
              />
            </th>
            {columns.map((col) => (
              <th key={col.key} className={cn("px-3 py-2.5 font-medium", col.className)}>
                <div className="flex items-center gap-1">
                  <span>{col.header}</span>
                  {col.sortable !== false && (
                    <button
                      type="button"
                      className="rounded p-0.5 hover:bg-black/5"
                      onClick={() => toggleSort(col.key)}
                      title="Ordenar"
                    >
                      {sortKey === col.key ? (
                        sortDir === "asc" ? (
                          <ArrowUp className="size-3.5" />
                        ) : (
                          <ArrowDown className="size-3.5" />
                        )
                      ) : (
                        <ArrowUpDown className="size-3.5 opacity-40" />
                      )}
                    </button>
                  )}
                  {col.filterable !== false && (
                    <button
                      type="button"
                      className="rounded p-0.5 hover:bg-black/5"
                      onClick={() => setOpenFilter((k) => (k === col.key ? null : col.key))}
                      title="Filtrar"
                    >
                      <Filter
                        className={cn(
                          "size-3.5",
                          filters[col.key] ? "text-teal-700" : "opacity-40",
                        )}
                      />
                    </button>
                  )}
                </div>
                {openFilter === col.key && (
                  <Input
                    autoFocus
                    className="mt-1 h-7 text-xs"
                    placeholder={`Filtrar ${col.header}…`}
                    value={filters[col.key] || ""}
                    onChange={(e) =>
                      setFilters((f) => ({ ...f, [col.key]: e.target.value }))
                    }
                  />
                )}
              </th>
            ))}
            {(onView || onDelete) && (
              <th className="px-3 py-2.5 font-medium">Acciones</th>
            )}
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length + 2}
                className="px-3 py-8 text-center text-black/40"
              >
                Sin datos
              </td>
            </tr>
          ) : (
            filtered.map((row, i) => (
              <tr
                key={row.id}
                className={cn(
                  "border-t border-black/5 transition hover:bg-teal-50/60",
                  i % 2 === 1 && "bg-black/[0.015]",
                )}
              >
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    checked={Boolean(selected[row.id])}
                    onChange={(e) =>
                      setSelected((s) => ({ ...s, [row.id]: e.target.checked }))
                    }
                  />
                </td>
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className="px-3 py-2 align-middle text-[oklch(0.28_0.02_250)]"
                  >
                    {col.cell(row)}
                  </td>
                ))}
                {(onView || onDelete) && (
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1">
                      {onView && (
                        <button
                          type="button"
                          className="rounded-full bg-teal-100 p-1.5 text-teal-800 hover:bg-teal-200"
                          title="Visualizar"
                          onClick={() => onView(row)}
                        >
                          <Eye className="size-3.5" />
                        </button>
                      )}
                      {onDelete && (canDelete?.(row) ?? true) && (
                        <button
                          type="button"
                          className="rounded-full bg-rose-100 p-1.5 text-rose-800 hover:bg-rose-200"
                          title="Eliminar"
                          onClick={() => onDelete(row)}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Compatibilidad con tablas simples previas */
export function DataTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: React.ReactNode[][];
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-black/8 bg-white shadow-sm">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-[oklch(0.94_0.02_210)] text-[oklch(0.35_0.03_250)]">
          <tr>
            {headers.map((h) => (
              <th key={h} className="px-3 py-2.5 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={headers.length} className="px-3 py-8 text-center text-black/40">
                Sin datos
              </td>
            </tr>
          ) : (
            rows.map((row, i) => (
              <tr
                key={i}
                className={cn(
                  "border-t border-black/5 transition hover:bg-teal-50/60",
                  i % 2 === 1 && "bg-black/[0.015]",
                )}
              >
                {row.map((cell, j) => (
                  <td key={j} className="px-3 py-2 align-middle text-[oklch(0.28_0.02_250)]">
                    {cell}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function FilterInput(props: React.ComponentProps<typeof Input>) {
  return (
    <Input
      {...props}
      className={cn(
        "h-9 max-w-xs border-black/10 bg-white text-[oklch(0.25_0.02_250)]",
        props.className,
      )}
    />
  );
}
