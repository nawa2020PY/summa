"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  Filter,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const PAGE_SIZE_OPTIONS = [15, 30, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];

type PaginationCtx = {
  enabled: boolean;
  page: number;
  setPage: (page: number) => void;
  pageSize: PageSize;
  setPageSize: (size: PageSize) => void;
  total: number;
  reportTotal: (total: number) => void;
};

const RecordsPaginationContext = createContext<PaginationCtx | null>(null);

function useRecordsPagination() {
  const ctx = useContext(RecordsPaginationContext);
  if (!ctx) {
    return {
      enabled: false,
      page: 1,
      setPage: () => undefined,
      pageSize: 15 as PageSize,
      setPageSize: () => undefined,
      total: 0,
      reportTotal: () => undefined,
    };
  }
  return ctx;
}

function pageWindow(page: number, pageCount: number) {
  if (pageCount <= 5) {
    return Array.from({ length: pageCount }, (_, i) => i + 1);
  }
  const start = Math.max(1, Math.min(page - 1, pageCount - 4));
  return Array.from({ length: 5 }, (_, i) => start + i).filter((p) => p <= pageCount);
}

function PaginationControls() {
  const { enabled, page, setPage, pageSize, setPageSize, total } = useRecordsPagination();
  if (!enabled) return null;

  const pageCount = Math.max(1, Math.ceil(total / pageSize) || 1);
  const safePage = Math.min(page, pageCount);
  const from = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const to = Math.min(safePage * pageSize, total);
  const pages = pageWindow(safePage, pageCount);

  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px] text-[oklch(0.35_0.03_250)]">
      <label className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="text-black/45">Por página</span>
        <select
          className="h-8 rounded-md border border-black/10 bg-white px-1.5 text-[12px] outline-none focus:border-teal-600"
          value={pageSize}
          onChange={(e) => setPageSize(Number(e.target.value) as PageSize)}
        >
          {PAGE_SIZE_OPTIONS.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>

      <span className="whitespace-nowrap text-black/55">
        Mostrando {from} a {to} de {total} registros
      </span>

      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className="rounded p-1 hover:bg-black/5 disabled:opacity-30"
          disabled={safePage <= 1}
          onClick={() => setPage(1)}
          title="Primera"
        >
          <ChevronsLeft className="size-3.5" />
        </button>
        <button
          type="button"
          className="rounded p-1 hover:bg-black/5 disabled:opacity-30"
          disabled={safePage <= 1}
          onClick={() => setPage(safePage - 1)}
          title="Anterior"
        >
          <ChevronLeft className="size-3.5" />
        </button>
        {pages.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setPage(p)}
            className={cn(
              "min-w-7 rounded px-1.5 py-0.5 font-medium",
              p === safePage
                ? "bg-[oklch(0.32_0.05_230)] text-white"
                : "text-[oklch(0.35_0.03_250)] hover:bg-black/5",
            )}
          >
            {p}
          </button>
        ))}
        <button
          type="button"
          className="rounded p-1 hover:bg-black/5 disabled:opacity-30"
          disabled={safePage >= pageCount}
          onClick={() => setPage(safePage + 1)}
          title="Siguiente"
        >
          <ChevronRight className="size-3.5" />
        </button>
        <button
          type="button"
          className="rounded p-1 hover:bg-black/5 disabled:opacity-30"
          disabled={safePage >= pageCount}
          onClick={() => setPage(pageCount)}
          title="Última"
        >
          <ChevronsRight className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

export function RecordsChrome({
  title,
  toolbar,
  children,
  onNew,
  newLabel = "+ Nuevo",
  onDeleteSelected,
  deleteDisabled,
  paginated = true,
}: {
  title: string;
  toolbar?: ReactNode;
  children: ReactNode;
  onNew?: () => void;
  newLabel?: string;
  onDeleteSelected?: () => void;
  deleteDisabled?: boolean;
  /** Activa paginación en la barra (por defecto sí). */
  paginated?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<PageSize>(15);
  const [total, setTotal] = useState(0);

  const reportTotal = useCallback((next: number) => {
    setTotal(next);
  }, []);

  const setPageSizeAndReset = useCallback((size: PageSize) => {
    setPageSize(size);
    setPage(1);
  }, []);

  useEffect(() => {
    const pageCount = Math.max(1, Math.ceil(total / pageSize) || 1);
    if (page > pageCount) setPage(pageCount);
  }, [total, pageSize, page]);

  const ctx = useMemo<PaginationCtx>(
    () => ({
      enabled: paginated,
      page,
      setPage,
      pageSize,
      setPageSize: setPageSizeAndReset,
      total,
      reportTotal,
    }),
    [paginated, page, pageSize, total, reportTotal, setPageSizeAndReset],
  );

  return (
    <RecordsPaginationContext.Provider value={ctx}>
      <div className="flex h-full flex-col">
        <div className="shrink-0 border-b border-black/5 bg-white/80 backdrop-blur">
          <div className="px-4 pt-2.5">
            <h2 className="font-[family-name:var(--font-display)] text-lg text-[oklch(0.22_0.03_250)]">
              {title}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 px-4 py-2">
            {toolbar}
            {paginated && <PaginationControls />}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {onNew && (
                <Button
                  onClick={onNew}
                  className="h-8 bg-teal-700 px-3 text-sm text-white hover:bg-teal-600"
                >
                  {newLabel}
                </Button>
              )}
              {onDeleteSelected && (
                <Button
                  variant="outline"
                  disabled={deleteDisabled}
                  onClick={onDeleteSelected}
                  className="h-8 border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                >
                  Eliminar
                </Button>
              )}
            </div>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
      </div>
    </RecordsPaginationContext.Provider>
  );
}

export type ColumnDef<T> = {
  key: string;
  header: string;
  sortable?: boolean;
  filterable?: boolean;
  className?: string;
  cell: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number;
  filterValue?: (row: T) => string;
};

function usePagedRows<T>(rows: T[]) {
  const { enabled, page, pageSize, reportTotal, setPage } = useRecordsPagination();
  const total = rows.length;

  useEffect(() => {
    reportTotal(total);
  }, [total, reportTotal]);

  // Si cambia el universo de filas (búsqueda/filtro), volver a la primera página.
  useEffect(() => {
    setPage(1);
  }, [total, setPage]);

  return useMemo(() => {
    if (!enabled) return rows;
    const start = (page - 1) * pageSize;
    return rows.slice(start, start + pageSize);
  }, [enabled, rows, page, pageSize]);
}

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

  const paged = usePagedRows(filtered);

  function toggleSort(key: string) {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir("asc");
      return;
    }
    setSortDir((d) => (d === "asc" ? "desc" : "asc"));
  }

  return (
    <div className="overflow-hidden rounded-xl border border-black/8 bg-white shadow-sm">
      <table className="w-full text-left text-[12px] leading-tight">
        <thead className="sticky top-0 bg-[oklch(0.94_0.02_210)] text-[oklch(0.35_0.03_250)]">
          <tr>
            {columns.map((col) => (
              <th key={col.key} className={cn("px-2 py-1.5 font-medium", col.className)}>
                <div className="flex items-center gap-0.5">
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
                          <ArrowUp className="size-3" />
                        ) : (
                          <ArrowDown className="size-3" />
                        )
                      ) : (
                        <ArrowUpDown className="size-3 opacity-40" />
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
                          "size-3",
                          filters[col.key] ? "text-teal-700" : "opacity-40",
                        )}
                      />
                    </button>
                  )}
                </div>
                {openFilter === col.key && (
                  <Input
                    autoFocus
                    className="mt-1 h-6 text-[11px]"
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
              <th className="px-2 py-1.5 font-medium">Acciones</th>
            )}
          </tr>
        </thead>
        <tbody>
          {paged.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length + 1}
                className="px-2 py-6 text-center text-black/40"
              >
                Sin datos
              </td>
            </tr>
          ) : (
            paged.map((row, i) => (
              <tr
                key={row.id}
                className={cn(
                  "border-t border-black/5 transition hover:bg-teal-50/60",
                  i % 2 === 1 && "bg-black/[0.015]",
                )}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className="px-2 py-1 align-middle text-[oklch(0.28_0.02_250)]"
                  >
                    {col.cell(row)}
                  </td>
                ))}
                {(onView || onDelete) && (
                  <td className="px-2 py-1">
                    <div className="flex items-center gap-1">
                      {onView && (
                        <button
                          type="button"
                          className="rounded-full bg-teal-100 p-1 text-teal-800 hover:bg-teal-200"
                          title="Visualizar"
                          onClick={() => onView(row)}
                        >
                          <Eye className="size-3" />
                        </button>
                      )}
                      {onDelete && (canDelete?.(row) ?? true) && (
                        <button
                          type="button"
                          className="rounded-full bg-rose-100 p-1 text-rose-800 hover:bg-rose-200"
                          title="Eliminar"
                          onClick={() => onDelete(row)}
                        >
                          <Trash2 className="size-3" />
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
  rows: ReactNode[][];
}) {
  const paged = usePagedRows(rows);

  return (
    <div className="overflow-hidden rounded-xl border border-black/8 bg-white shadow-sm">
      <table className="w-full text-left text-[12px] leading-tight">
        <thead className="sticky top-0 bg-[oklch(0.94_0.02_210)] text-[oklch(0.35_0.03_250)]">
          <tr>
            {headers.map((h) => (
              <th key={h} className="px-2 py-1.5 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {paged.length === 0 ? (
            <tr>
              <td colSpan={headers.length} className="px-2 py-6 text-center text-black/40">
                Sin datos
              </td>
            </tr>
          ) : (
            paged.map((row, i) => (
              <tr
                key={i}
                className={cn(
                  "border-t border-black/5 transition hover:bg-teal-50/60",
                  i % 2 === 1 && "bg-black/[0.015]",
                )}
              >
                {row.map((cell, j) => (
                  <td key={j} className="px-2 py-1 align-middle text-[oklch(0.28_0.02_250)]">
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
        "h-8 max-w-xs border-black/10 bg-white text-[12px] text-[oklch(0.25_0.02_250)]",
        props.className,
      )}
    />
  );
}

/** Búsqueda explícita: no filtra al tipear; aplica con Buscar o Enter. */
export function RecordsSearch({
  placeholder = "Buscar…",
  onSearch,
  initialValue = "",
}: {
  placeholder?: string;
  onSearch: (query: string) => void;
  initialValue?: string;
}) {
  const [draft, setDraft] = useState(initialValue);

  function apply() {
    onSearch(draft.trim());
  }

  return (
    <div className="flex items-center gap-1.5">
      <Input
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            apply();
          }
        }}
        className="h-8 w-56 max-w-full border-black/10 bg-white text-[12px] text-[oklch(0.25_0.02_250)]"
      />
      <Button
        type="button"
        variant="outline"
        onClick={apply}
        className="h-8 px-3 text-[12px]"
      >
        Buscar
      </Button>
    </div>
  );
}
