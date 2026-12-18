"use client";

import {
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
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

const RecordsExportContext = createContext<{ title: string; target: HTMLDivElement | null } | null>(null);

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
  const [exportTarget, setExportTarget] = useState<HTMLDivElement | null>(null);
  const exportContext = useMemo(() => ({ title, target: exportTarget }), [title, exportTarget]);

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
            <h2 className="font-[family-name:var(--font-display)] text-lg font-semibold text-[oklch(0.16_0.03_230)]">
              {title}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 px-4 py-2">
            {toolbar}
            {paginated && <PaginationControls />}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <div ref={setExportTarget} className="contents" />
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
        <div className="flex min-h-0 flex-1 flex-col overflow-auto px-4 pb-4 [&>*:first-child]:mt-4">
          <RecordsExportContext.Provider value={exportContext}>
            {children}
          </RecordsExportContext.Provider>
        </div>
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
  exportValue?: (row: T) => string | number;
};

function exportCell(node: ReactNode): string | number {
  if (typeof node === "string" || typeof node === "number") return node;
  if (typeof node === "bigint") return String(node);
  if (Array.isArray(node)) return node.map(exportCell).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return exportCell(node.props.children);
  }
  return "";
}

function RecordsExport({
  count,
  getValues,
}: {
  count: number;
  getValues: () => (string | number)[][];
}) {
  const context = useContext(RecordsExportContext);
  const [exporting, setExporting] = useState(false);
  if (!context?.target) return null;
  const { title, target } = context;

  async function download() {
    setExporting(true);
    try {
      const { utils, writeFileXLSX } = await import("xlsx");
      const values = getValues();
      const workbook = utils.book_new();
      const sheet = utils.aoa_to_sheet(values);
      const [headers] = values;
      if (sheet["!ref"]) sheet["!autofilter"] = { ref: sheet["!ref"] };
      const widths = headers.map((header) => String(header).length);
      for (const row of values) {
        row.forEach((value, index) => {
          widths[index] = Math.max(widths[index], String(value).length);
        });
      }
      sheet["!cols"] = widths.map((width) => ({ wch: Math.min(60, Math.max(12, width + 2)) }));
      utils.book_append_sheet(workbook, sheet, "Registros");
      const filename = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").trim() || "Registros";
      writeFileXLSX(workbook, `${filename}.xlsx`);
    } catch {
      toast.error("No se pudo exportar el listado a Excel.");
    } finally {
      setExporting(false);
    }
  }

  return createPortal(
    <Button
      type="button"
      variant="outline"
      className="h-8 border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 hover:text-emerald-900"
      disabled={count === 0 || exporting}
      onClick={() => void download()}
    >
      <Download aria-hidden="true" className="size-4" />
      {exporting ? "Exportando…" : "Exportar a Excel"}
    </Button>,
    target,
  );
}

export function RecordsColumnsExport<T>({ columns, rows }: { columns: ColumnDef<T>[]; rows: T[] }) {
  return (
    <RecordsExport
      count={rows.length}
      getValues={() => [
        columns.map((column) => column.header),
        ...rows.map((row) => columns.map((column) => column.exportValue?.(row) ?? exportCell(column.cell(row)))),
      ]}
    />
  );
}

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

  const actionCols = onView || onDelete ? 1 : 0;

  return (
    <div className="overflow-visible rounded-xl border border-black/10 bg-white shadow-sm">
      <RecordsColumnsExport columns={columns} rows={filtered} />
      <table className="w-full text-left text-[13px] leading-snug">
        <thead className="bg-[oklch(0.90_0.025_210)] text-[oklch(0.18_0.03_230)]">
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                className={cn(
                  "sticky top-0 z-[2] bg-[oklch(0.90_0.025_210)] px-2.5 py-2 font-semibold tracking-wide shadow-[0_1px_0_rgba(0,0,0,0.08)]",
                  col.className,
                )}
              >
                <div className="flex items-center gap-0.5">
                  <span>{col.header}</span>
                  {col.sortable !== false && (
                    <button
                      type="button"
                      className="rounded p-0.5 text-[oklch(0.28_0.03_230)] hover:bg-black/5"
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
                        <ArrowUpDown className="size-3.5 opacity-55" />
                      )}
                    </button>
                  )}
                  {col.filterable !== false && (
                    <button
                      type="button"
                      className="rounded p-0.5 text-[oklch(0.28_0.03_230)] hover:bg-black/5"
                      onClick={() => setOpenFilter((k) => (k === col.key ? null : col.key))}
                      title="Filtrar"
                    >
                      <Filter
                        className={cn(
                          "size-3.5",
                          filters[col.key] ? "text-teal-800" : "opacity-55",
                        )}
                      />
                    </button>
                  )}
                </div>
                {openFilter === col.key && (
                  <Input
                    autoFocus
                    className="mt-1 h-7 text-[12px] text-[oklch(0.16_0.02_250)]"
                    placeholder={`Filtrar ${col.header}…`}
                    value={filters[col.key] || ""}
                    onChange={(e) =>
                      setFilters((f) => ({ ...f, [col.key]: e.target.value }))
                    }
                  />
                )}
              </th>
            ))}
            {actionCols > 0 && (
              <th className="sticky top-0 z-[2] bg-[oklch(0.90_0.025_210)] px-2.5 py-2 font-semibold tracking-wide shadow-[0_1px_0_rgba(0,0,0,0.08)]">
                Acciones
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {paged.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length + actionCols}
                className="px-2.5 py-8 text-center text-[13px] font-medium text-[oklch(0.35_0.02_250)]"
              >
                No hay registros para mostrar.
              </td>
            </tr>
          ) : (
            paged.map((row, i) => (
              <tr
                key={row.id}
                className={cn(
                  "border-t border-black/10 transition hover:bg-teal-100/70",
                  i % 2 === 0 ? "bg-white" : "bg-[oklch(0.93_0.02_210)]",
                )}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={cn(
                      "px-2.5 py-1.5 align-middle font-medium text-[oklch(0.16_0.02_250)]",
                      col.className,
                    )}
                  >
                    {col.cell(row)}
                  </td>
                ))}
                {actionCols > 0 && (
                  <td className="px-2.5 py-1.5">
                    <div className="flex items-center gap-1.5">
                      {onView && (
                        <button
                          type="button"
                          className="rounded-full bg-teal-700 p-1 text-white hover:bg-teal-600"
                          title="Visualizar"
                          onClick={() => onView(row)}
                        >
                          <Eye className="size-3.5" />
                        </button>
                      )}
                      {onDelete && (canDelete?.(row) ?? true) && (
                        <button
                          type="button"
                          className="rounded-full bg-amber-500 p-1 text-white hover:bg-amber-400"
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
  rows: ReactNode[][];
}) {
  const paged = usePagedRows(rows);

  return (
    <div className="overflow-visible rounded-xl border border-black/10 bg-white shadow-sm">
      <RecordsExport count={rows.length} getValues={() => [headers, ...rows.map((row) => row.map(exportCell))]} />
      <table className="w-full text-left text-[13px] leading-snug">
        <thead className="bg-[oklch(0.90_0.025_210)] text-[oklch(0.18_0.03_230)]">
          <tr>
            {headers.map((h) => (
              <th
                key={h}
                className="sticky top-0 z-[2] bg-[oklch(0.90_0.025_210)] px-2.5 py-2 font-semibold tracking-wide shadow-[0_1px_0_rgba(0,0,0,0.08)]"
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {paged.length === 0 ? (
            <tr>
              <td
                colSpan={headers.length}
                className="px-2.5 py-8 text-center text-[13px] font-medium text-[oklch(0.35_0.02_250)]"
              >
                No hay registros para mostrar.
              </td>
            </tr>
          ) : (
            paged.map((row, i) => (
              <tr
                key={i}
                className={cn(
                  "border-t border-black/10 transition hover:bg-teal-100/70",
                  i % 2 === 0 ? "bg-white" : "bg-[oklch(0.93_0.02_210)]",
                )}
              >
                {row.map((cell, j) => (
                  <td
                    key={j}
                    className="px-2.5 py-1.5 align-middle font-medium text-[oklch(0.16_0.02_250)]"
                  >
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
        "h-8 max-w-xs border-black/15 bg-white text-[13px] font-medium text-[oklch(0.16_0.02_250)]",
        props.className,
      )}
    />
  );
}

/** Texto de ayuda bajo el toolbar de listas (más legible que text-black/50). */
export function RecordsHint({ children }: { children: ReactNode }) {
  return (
    <p className="mb-3 shrink-0 text-[13px] font-medium leading-snug text-[oklch(0.32_0.02_250)]">
      {children}
    </p>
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
        className="h-8 w-56 max-w-full border-black/15 bg-white text-[13px] font-medium text-[oklch(0.16_0.02_250)] placeholder:text-black/40"
      />
      <Button
        type="button"
        variant="outline"
        onClick={apply}
        className="h-8 px-3 text-[13px] font-medium"
      >
        Buscar
      </Button>
    </div>
  );
}
