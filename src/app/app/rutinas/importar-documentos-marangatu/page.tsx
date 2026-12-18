"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { showAppAlert } from "@/components/summa/app-alert";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import {
  RecordsChrome,
  RecordsHint,
} from "@/components/summa/records-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActiveCompany } from "@/hooks/use-active-company";
import { formatMoneyDisplay } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { MarangatuSalePreviewRow } from "@/lib/marangatu-sales";
import { previewMarangatuWithholdings } from "@/lib/marangatu-retenciones";
import {
  MARANGATU_DOC_TYPES,
  MARANGATU_LOAD_TYPES,
  parseMarangatuPurchaseSheet,
  journalFamilyLabel,
  previewMarangatuPurchases,
  purchaseDuplicateKey,
  type MarangatuDocType,
  type MarangatuLoadType,
  type MarangatuPreviewRow,
} from "@/lib/marangatu-compras";

function monthBounds(d = new Date()) {
  const y = d.getFullYear();
  const m = d.getMonth();
  const from = new Date(y, m, 1);
  const to = new Date(y, m + 1, 0);
  const iso = (x: Date) =>
    `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  return { from: iso(from), to: iso(to) };
}

async function rowsFromFile(file: File): Promise<{
  fileName: string;
  rows: Record<string, unknown>[];
}> {
  const body = new FormData();
  body.append("file", file);
  let res: Response;
  try {
    res = await fetch("/api/rutinas/marangatu/parse", {
      method: "POST",
      body,
    });
  } catch {
    throw new Error(
      "No se pudo conectar con el servidor para leer la planilla. ¿Está corriendo npm run dev?",
    );
  }
  const data = await res.json().catch(() => ({} as { error?: string }));
  if (!res.ok) {
    throw new Error(
      typeof data.error === "string" && data.error.trim()
        ? data.error
        : `No se pudo leer la planilla (HTTP ${res.status}).`,
    );
  }
  return {
    fileName: String(data.fileName || file.name),
    rows: (data.rows || []) as Record<string, unknown>[],
  };
}

type ProcessResult = {
  rowNumber: number;
  status: "created" | "draft" | "posted" | "skip" | "duplicate" | "error";
  message: string;
  purchaseId?: string;
  partyCreated?: boolean;
};

const STATUS_LABEL: Record<string, string> = {
  ok: "Listo",
  skip: "Omitido",
  error: "Error",
  created: "Creado",
  draft: "Borrador",
  posted: "Contabilizado",
  duplicate: "Duplicado",
};

function statusTone(status: string) {
  if (status === "ok" || status === "created" || status === "posted") {
    return "bg-teal-50 text-teal-900 ring-teal-700/15";
  }
  if (status === "skip" || status === "draft") {
    return "bg-amber-50 text-amber-950 ring-amber-700/15";
  }
  if (status === "duplicate") {
    return "bg-orange-50 text-orange-950 ring-orange-700/20";
  }
  return "bg-red-50 text-red-800 ring-red-700/15";
}

function ImportMarangatuWorkspace({ companyId }: { companyId: string }) {
  const bounds = useMemo(() => monthBounds(), []);
  const [from, setFrom] = useState(bounds.from);
  const [to, setTo] = useState(bounds.to);
  const [docType, setDocType] = useState<MarangatuDocType>("FACTURA_COMPRA");
  const [loadType, setLoadType] = useState<MarangatuLoadType>("TODOS");
  const [fileName, setFileName] = useState<string | null>(null);
  const [sheetRows, setSheetRows] = useState<Record<string, unknown>[] | null>(
    null,
  );
  const [preview, setPreview] = useState<MarangatuPreviewRow[]>([]);
  const [knownDocs, setKnownDocs] = useState<Set<string>>(new Set());
  const [existingPurchaseKeys, setExistingPurchaseKeys] = useState<Set<string>>(
    new Set(),
  );
  const [loadingFile, setLoadingFile] = useState(false);
  const [processing, setProcessing] = useState(false);
  /** Por defecto borrador; Contabilizado crea el asiento al importar. */
  const [processAs, setProcessAs] = useState<"DRAFT" | "POSTED">("DRAFT");
  const [results, setResults] = useState<ProcessResult[] | null>(null);
  const [summary, setSummary] = useState<{
    created: number;
    drafts?: number;
    posted?: number;
    duplicates: number;
    errors: number;
    total: number;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [partiesRes, purchasesRes] = await Promise.all([
        fetch(`/api/parties?companyId=${companyId}&reference=1`),
        fetch(`/api/purchases?companyId=${companyId}`),
      ]);
      const partiesData = await partiesRes.json().catch(() => ({}));
      const purchasesData = await purchasesRes.json().catch(() => ({}));
      if (cancelled) return;
      if (partiesRes.ok) {
        const docs = new Set<string>();
        for (const p of partiesData.parties || []) {
          if (
            p.active !== false &&
            (p.kind === "SUPPLIER" || p.kind === "BOTH") &&
            p.document
          ) {
            docs.add(String(p.document));
          }
        }
        setKnownDocs(docs);
      }
      if (purchasesRes.ok) {
        const keys = new Set<string>();
        for (const p of purchasesData.purchases || []) {
          const key = purchaseDuplicateKey({
            supplierDocument: String(p.party?.document || ""),
            timbrado: String(p.timbrado || ""),
            number: String(p.number || ""),
          });
          if (key) keys.add(key);
        }
        setExistingPurchaseKeys(keys);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const enabledType = MARANGATU_DOC_TYPES.find((t) => t.code === docType)?.enabled;

  const showLoadType = docType === "FACTURA_COMPRA";
  const salesMode = docType === "FACTURA_VENTA";
  const [salesPreview, setSalesPreview] = useState<MarangatuSalePreviewRow[]>([]);
  const [salesPending, setSalesPending] = useState(false);
  const [salesError, setSalesError] = useState("");
  const [defaultDueDate, setDefaultDueDate] = useState("");
  const retentionPreview = useMemo(() => docType !== "RETENCION_RECIBIDA" || !sheetRows
    ? [] : previewMarangatuWithholdings(sheetRows, { from, to }), [docType, sheetRows, from, to]);

  const salesRequest = useCallback(async (action: "preview" | "process", signal?: AbortSignal) => {
    const response = await fetch("/api/rutinas/marangatu/ventas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId, from, to, rows: sheetRows, defaultDueDate, action, processAs }),
      signal,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "No se pudieron cargar las facturas de venta.");
    return data.rows as MarangatuSalePreviewRow[];
  }, [companyId, from, to, sheetRows, defaultDueDate, processAs]);

  useEffect(() => {
    if (!salesMode || !sheetRows || !from || !to || from > to) return;
    const controller = new AbortController();
    void salesRequest("preview", controller.signal).then((rows) => {
      if (!controller.signal.aborted) {
        setSalesPreview(rows);
        setSalesPending(false);
      }
    }).catch((error: Error) => {
      if (!controller.signal.aborted) {
        setSalesError(error.message);
        setSalesPending(false);
      }
    });
    return () => controller.abort();
  }, [salesMode, sheetRows, from, to, salesRequest]);

  function invalidateSalesPreview() {
    if (!salesMode) return;
    setSalesPending(true);
    setSalesError("");
    setSalesPreview([]);
  }
  const retentionResult = useMemo(() => new Map(results?.map((row) => [row.rowNumber, row])), [results]);

  const rebuildPreview = useCallback(
    (
      rows: Record<string, unknown>[] | null,
      period: { from: string; to: string },
      docs: Set<string>,
      load: MarangatuLoadType,
      purchaseKeys: Set<string>,
    ) => {
      if (!rows) {
        setPreview([]);
        return;
      }
      const parsed = parseMarangatuPurchaseSheet(rows);
      setPreview(
        previewMarangatuPurchases(parsed, period, {
          knownDocuments: docs,
          loadType: load,
          existingPurchaseKeys: purchaseKeys,
        }),
      );
    },
    [],
  );

  useEffect(() => {
    if (!sheetRows) return;
    setResults(null);
    setSummary(null);
    if (!showLoadType) return;
    rebuildPreview(
      sheetRows,
      { from, to },
      knownDocs,
      loadType,
      existingPurchaseKeys,
    );
  }, [
    from,
    to,
    loadType,
    knownDocs,
    existingPurchaseKeys,
    sheetRows,
    showLoadType,
    rebuildPreview,
  ]);

  const counts = useMemo(() => {
    const ok = preview.filter((r) => r.status === "ok").length;
    const skipPeriod = preview.filter((r) => r.outsidePeriod).length;
    const skipLoad = preview.filter((r) => r.outsideLoadType).length;
    const duplicates = preview.filter((r) => r.status === "duplicate").length;
    const skip = preview.filter((r) => r.status === "skip").length;
    const error = preview.filter((r) => r.status === "error").length;
    return {
      ok,
      skip,
      skipPeriod,
      skipLoad,
      duplicates,
      error,
      total: preview.length,
    };
  }, [preview]);

  function clearSheet() {
    setFileName(null);
    setSheetRows(null);
    setSalesPreview([]);
    setSalesPending(false);
    setSalesError("");
    setPreview([]);
    setResults(null);
    setSummary(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function onPickFile(file: File | null) {
    setResults(null);
    setSummary(null);
    if (!file) {
      clearSheet();
      return;
    }
    if (!enabledType) {
      void showAppAlert("Este tipo de documento todavía no está habilitado.", {
        title: "Tipo no habilitado",
        tone: "error",
      });
      return;
    }
    if (!from || !to || from > to) {
      void showAppAlert("Revisá los filtros de periodo (desde / hasta).", {
        title: "Periodo inválido",
        tone: "error",
      });
      return;
    }
    setLoadingFile(true);
    setFileName(file.name);
    try {
      const parsedFile = await rowsFromFile(file);
      setFileName(parsedFile.fileName);
      invalidateSalesPreview();
      setSheetRows(parsedFile.rows);
      if (!showLoadType) return;
      const parsed = parseMarangatuPurchaseSheet(parsedFile.rows);
      const next = previewMarangatuPurchases(
        parsed,
        { from, to },
        {
          knownDocuments: knownDocs,
          loadType,
          existingPurchaseKeys,
        },
      );
      setPreview(next);
      if (!next.length) {
        void showAppAlert("La planilla no tiene filas reconocibles.", {
          title: "Planilla vacía",
          tone: "info",
        });
      }
    } catch (e) {
      setSheetRows(null);
      setPreview([]);
      setFileName(null);
      void showAppAlert(
        e instanceof Error ? e.message : "No se pudo leer la planilla.",
        { title: "Error al leer planilla", tone: "error" },
      );
    } finally {
      setLoadingFile(false);
    }
  }

  async function processOk() {
    if (!from || !to || from > to) {
      void showAppAlert("Revisá los filtros de periodo (desde / hasta).", {
        title: "Periodo inválido",
        tone: "error",
      });
      return;
    }
    if (salesMode) {
      if (salesPending || !salesPreview.some((row) => row.status === "ok")) return;
      setProcessing(true);
      setSalesError("");
      try {
        setSalesPreview(await salesRequest("process"));
      } catch (cause) {
        setSalesError(cause instanceof Error ? cause.message : "No se pudo importar la planilla.");
      } finally {
        setProcessing(false);
      }
      return;
    }
    if (!showLoadType) {
      if (!sheetRows || !retentionPreview.some((row) => row.status === "ok")) return;
      setProcessing(true);
      setResults(null);
      setSummary(null);
      try {
        const res = await fetch("/api/rutinas/marangatu/retenciones", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ companyId, periodFrom: from, periodTo: to, processAs, rows: sheetRows }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "No se pudieron procesar las retenciones.");
        setResults(data.results);
        setSummary(data.summary);
      } catch (error) {
        void showAppAlert(error instanceof Error ? error.message : "No se pudieron procesar las retenciones.",
          { title: "Error al procesar", tone: "error" });
      } finally {
        setProcessing(false);
      }
      return;
    }
    const rows = preview.filter((r) => r.status === "ok");
    if (!rows.length) {
      void showAppAlert(
        "No hay filas válidas para procesar. Revisá fechas vs periodo y errores.",
        { title: "Sin filas válidas", tone: "error" },
      );
      return;
    }
    setProcessing(true);
    setResults(null);
    setSummary(null);
    try {
      const res = await fetch("/api/rutinas/marangatu/compras/process", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyId,
          periodFrom: from,
          periodTo: to,
          processAs,
          rows: rows.map((r) => ({
            rowNumber: r.rowNumber,
            supplierDocument: r.supplierDocument,
            supplierName: r.supplierName,
            date: r.date,
            timbrado: r.timbrado,
            number: r.number,
            cdc: r.cdc,
            base10Inclusive: r.base10Inclusive,
            base5Inclusive: r.base5Inclusive,
            exempt: r.exempt,
            cash: r.cash,
            journalFamily: r.journalFamily,
            origin: r.origin,
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        void showAppAlert(data.error || "No se pudo procesar la planilla.", {
          title: "Error al procesar",
          tone: "error",
        });
        return;
      }
      setResults(data.results || []);
      setSummary(data.summary || null);
      const created = data.summary?.created ?? 0;
      const dups = data.summary?.duplicates ?? 0;
      const errs = data.summary?.errors ?? 0;
      const createdLabel =
        processAs === "POSTED" ? "contabilizada(s)" : "borrador(es)";
      void showAppAlert(
        `Procesado: ${created} ${createdLabel}, ${dups} duplicado(s), ${errs} error(es).`,
        { title: "Importación confirmada", tone: "success" },
      );
      const [partiesRes, purchasesRes] = await Promise.all([
        fetch(`/api/parties?companyId=${companyId}&reference=1`),
        fetch(`/api/purchases?companyId=${companyId}`),
      ]);
      const partiesData = await partiesRes.json().catch(() => ({}));
      const purchasesData = await purchasesRes.json().catch(() => ({}));
      if (partiesRes.ok) {
        const docs = new Set<string>();
        for (const p of partiesData.parties || []) {
          if (
            p.active !== false &&
            (p.kind === "SUPPLIER" || p.kind === "BOTH") &&
            p.document
          ) {
            docs.add(String(p.document));
          }
        }
        setKnownDocs(docs);
      }
      if (purchasesRes.ok) {
        const keys = new Set<string>();
        for (const p of purchasesData.purchases || []) {
          const key = purchaseDuplicateKey({
            supplierDocument: String(p.party?.document || ""),
            timbrado: String(p.timbrado || ""),
            number: String(p.number || ""),
          });
          if (key) keys.add(key);
        }
        setExistingPurchaseKeys(keys);
      }
    } finally {
      setProcessing(false);
    }
  }

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-black/40">
        Filtros
      </span>
      <label className="flex items-center gap-1.5 text-[12px] text-black/55">
        <span className="whitespace-nowrap">Desde</span>
        <Input
          type="date"
          className="h-8 w-auto text-[12px]"
          value={from}
          disabled={processing || loadingFile}
          onChange={(e) => { invalidateSalesPreview(); setFrom(e.target.value); }}
        />
      </label>
      <label className="flex items-center gap-1.5 text-[12px] text-black/55">
        <span className="whitespace-nowrap">Hasta</span>
        <Input
          type="date"
          className="h-8 w-auto text-[12px]"
          value={to}
          disabled={processing || loadingFile}
          onChange={(e) => { invalidateSalesPreview(); setTo(e.target.value); }}
        />
      </label>
      <label className="flex items-center gap-1.5 text-[12px] text-black/55">
        <span className="whitespace-nowrap">Tipo de Documento</span>
        <select
          className="h-8 max-w-[16rem] rounded-lg border border-black/10 bg-white px-2 text-[12px]"
          value={docType}
          disabled={processing || loadingFile}
          onChange={(e) => {
            const next = e.target.value as MarangatuDocType;
            setDocType(next);
            if (next !== "FACTURA_COMPRA") setLoadType("TODOS");
            clearSheet();
          }}
        >
          {MARANGATU_DOC_TYPES.map((t) => (
            <option key={t.code} value={t.code} disabled={!t.enabled}>
              {t.label}
              {!t.enabled ? " (próximamente)" : ""}
            </option>
          ))}
        </select>
      </label>
      {showLoadType ? (
        <label className="flex items-center gap-1.5 text-[12px] text-black/55">
          <span className="whitespace-nowrap">Tipo de carga</span>
          <select
            className="h-8 max-w-[12rem] rounded-lg border border-black/10 bg-white px-2 text-[12px]"
            value={loadType}
            onChange={(e) => setLoadType(e.target.value as MarangatuLoadType)}
          >
            {MARANGATU_LOAD_TYPES.map((t) => (
              <option key={t.code} value={t.code}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        className="hidden"
        onChange={(e) => void onPickFile(e.target.files?.[0] || null)}
      />
      <Button
        type="button"
        variant="outline"
        className="h-8"
        disabled={processing || loadingFile || !enabledType}
        onClick={() => inputRef.current?.click()}
      >
        {loadingFile ? "Leyendo…" : "Seleccionar planilla"}
      </Button>
      {salesMode && <label className="flex items-center gap-1.5 text-[12px] text-black/55">
        Vencimiento para créditos sin fecha
        <Input type="date" className="h-8 w-auto" value={defaultDueDate}
          disabled={processing || loadingFile}
          onChange={(event) => { invalidateSalesPreview(); setDefaultDueDate(event.target.value); }} />
      </label>}
      <label className="flex items-center gap-1.5 text-[12px] text-black/55">
        <span className="whitespace-nowrap">Procesar como</span>
        <select
          className="h-8 max-w-[12rem] rounded-lg border border-black/10 bg-white px-2 text-[12px]"
          value={processAs}
          disabled={processing}
          onChange={(e) => {
            invalidateSalesPreview();
            setProcessAs(e.target.value === "POSTED" ? "POSTED" : "DRAFT");
          }}
        >
          <option value="DRAFT">Borrador</option>
          <option value="POSTED">Contabilizado</option>
        </select>
      </label>
      <Button
        type="button"
        className="h-8 bg-teal-700 text-white hover:bg-teal-600 disabled:opacity-40"
        disabled={processing || loadingFile || (salesMode
          ? salesPending || !salesPreview.some((row) => row.status === "ok")
          : showLoadType ? counts.ok === 0 : !retentionPreview.some((row) => row.status === "ok"))}
        onClick={() => void processOk()}
      >
        {processing ? "Procesando…" : "Procesar"}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="h-8"
        disabled={processing || loadingFile || (!fileName && preview.length === 0)}
        onClick={clearSheet}
      >
        Limpiar
      </Button>
      {fileName ? (
        <span
          className="max-w-[14rem] truncate text-[12px] text-black/50"
          title={fileName}
        >
          {fileName}
        </span>
      ) : null}
    </div>
  );

  if (salesMode) {
    return (
      <RecordsChrome title="Importar Documentos Marangatu" paginated={false} toolbar={toolbar}>
        <RecordsHint>
          Cargá el reporte de ventas de Marangatu. Se incluyen las facturas del período seleccionado.
          Las operaciones marcadas en moneda extranjera quedan en borrador, en guaraníes y con una observación.
        </RecordsHint>
        {salesError && <p role="alert" className="mb-2 text-sm text-rose-700">{salesError}</p>}
        <div className="min-h-0 overflow-auto rounded-md border border-black/10 bg-white">
          <table className="w-full text-left text-[12px]">
            <thead className="sticky top-0 bg-[oklch(0.97_0.005_95)] text-black/70">
              <tr>{["Fila", "Fecha", "Documento", "Cliente", "Timbrado", "Factura", "Condición", "Total (Gs.)", "Estado", "Detalle"].map((label) =>
                <th key={label} scope="col" className="whitespace-nowrap px-2 py-2">{label}</th>)}</tr>
            </thead>
            <tbody>
              {!salesPreview.length && <tr><td colSpan={10} className="p-8 text-center text-black/50">
                {!sheetRows ? "Seleccioná una planilla de Facturas de Venta."
                  : !from || !to || from > to ? "Revisá el período seleccionado."
                  : salesPending ? "Validando facturas…"
                  : salesError ? "No se pudo generar la vista previa." : "No hay facturas de venta para el período seleccionado."}
              </td></tr>}
              {salesPreview.map((row) => <tr key={row.rowNumber} className="border-t border-black/10">
                {[row.rowNumber, row.date, row.customerDocument, row.customerName, row.timbrado, row.number,
                  row.cash ? "Contado" : "Crédito", row.total === null ? "—" : formatMoneyDisplay(row.total)]
                  .map((value, index) => <td key={index} className="px-2 py-1.5">{value || "—"}</td>)}
                <td className="whitespace-nowrap px-2 py-1.5">
                  <span className={cn("rounded-full px-2 py-0.5 ring-1 ring-inset", statusTone(row.status))}>{STATUS_LABEL[row.status]}</span>
                </td>
                <td className="min-w-48 px-2 py-1.5">{row.message || "—"}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </RecordsChrome>
    );
  }

  if (!showLoadType) {
    return (
      <RecordsChrome title="Importar Documentos Marangatu" paginated={false} toolbar={toolbar}>
        <RecordsHint>
          Borrador guarda todas las filas válidas. Contabilizado calcula el porcentaje sobre el IVA de la factura de venta
          y deja en borrador las retenciones que necesitan revisión.
        </RecordsHint>
        {summary && <p role="status" className="mb-2 rounded-md bg-teal-50 p-2 text-sm text-teal-950">
          {summary.posted ?? 0} contabilizadas · {summary.drafts ?? 0} en borrador · {summary.duplicates} duplicadas · {summary.errors} con error
        </p>}
        <div className="min-h-0 overflow-auto rounded-md border border-black/10 bg-white">
          <table className="w-full text-left text-[12px]">
            <thead className="sticky top-0 bg-[oklch(0.97_0.005_95)] text-black/70">
              <tr>{["Fila", "Fecha", "RUC", "Cliente", "Timbrado", "Retención", "Factura de venta", "IVA retenido (Gs.)", "Estado", "Detalle"].map((label) =>
                <th key={label} scope="col" className="whitespace-nowrap px-2 py-2">{label}</th>
              )}</tr>
            </thead>
            <tbody>
              {!retentionPreview.length && <tr><td colSpan={10} className="p-8 text-center text-black/50">
                Seleccioná una planilla de Retenciones Recibidas para ver la vista previa.
              </td></tr>}
              {retentionPreview.map((row) => {
                const result = retentionResult.get(row.rowNumber);
                const status = result?.status ?? row.status;
                return <tr key={row.rowNumber} className="border-t border-black/10">
                  {[row.rowNumber, row.date, row.customerRuc, row.customerName, row.timbrado, row.number, row.invoice,
                    formatMoneyDisplay(row.withheld)].map((value, index) =>
                      <td key={index} className="px-2 py-1.5">{value || "—"}</td>)}
                  <td className="whitespace-nowrap px-2 py-1.5">
                    <span className={cn("rounded-full px-2 py-0.5 ring-1 ring-inset", statusTone(status))}>{STATUS_LABEL[status]}</span>
                  </td>
                  <td className="min-w-48 px-2 py-1.5">{result?.message || row.message || "—"}</td>
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </RecordsChrome>
    );
  }

  return (
    <RecordsChrome
      title="Importar Documentos Marangatu"
      paginated={false}
      toolbar={toolbar}
    >
      <RecordsHint>
        Definí periodo, tipo de documento
        {showLoadType ? " y tipo de carga" : ""}, seleccioná la planilla y
        revisá la vista previa. Procesar crea compras en borrador; si el
        proveedor no existe, se da de alta.
      </RecordsHint>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[13px] font-semibold text-[oklch(0.32_0.02_250)]">
          Vista previa
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-black/60">
          <span>
            Filas <strong className="text-black/80">{counts.total}</strong>
          </span>
          <span>
            Listas <strong className="text-teal-800">{counts.ok}</strong>
          </span>
          <span>
            Fuera de periodo{" "}
            <strong className="text-amber-800">{counts.skipPeriod}</strong>
          </span>
          {showLoadType ? (
            <span>
              Fuera de carga{" "}
              <strong className="text-amber-800">{counts.skipLoad}</strong>
            </span>
          ) : null}
          <span>
            Duplicados{" "}
            <strong className="text-orange-800">{counts.duplicates}</strong>
          </span>
          <span>
            Error <strong className="text-red-700">{counts.error}</strong>
          </span>
        </div>
      </div>

      {summary && (
        <div className="mb-2 rounded-md border border-teal-700/20 bg-teal-50/70 px-3 py-2 text-sm text-teal-950">
          Resultado del proceso: {summary.created} creadas en borrador,{" "}
          {summary.duplicates} duplicadas, {summary.errors} con error (de{" "}
          {summary.total}).
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-black/10 bg-white">
        <table className="min-w-full text-left text-[12px]">
          <thead className="sticky top-0 bg-[oklch(0.97_0.005_95)] text-black/55">
            <tr>
              <th className="whitespace-nowrap px-2 py-2 font-medium">Fila</th>
              <th className="whitespace-nowrap px-2 py-2 font-medium">Fecha</th>
              <th className="whitespace-nowrap px-2 py-2 font-medium">RUC</th>
              <th className="min-w-[10rem] px-2 py-2 font-medium">Proveedor</th>
              <th className="whitespace-nowrap px-2 py-2 font-medium">
                Timbrado
              </th>
              <th className="whitespace-nowrap px-2 py-2 font-medium">
                Número
              </th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">
                Grav. 10%
              </th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">
                Grav. 5%
              </th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">
                Exento
              </th>
              <th className="whitespace-nowrap px-2 py-2 text-right font-medium">
                Total
              </th>
              <th className="whitespace-nowrap px-2 py-2 font-medium">Cond.</th>
              <th className="whitespace-nowrap px-2 py-2 font-medium">
                Asiento
              </th>
              <th className="whitespace-nowrap px-2 py-2 font-medium">
                Estado
              </th>
              <th className="min-w-[12rem] px-2 py-2 font-medium">Mensaje</th>
            </tr>
          </thead>
          <tbody>
            {preview.length === 0 && (
              <tr>
                <td
                  colSpan={14}
                  className="px-3 py-10 text-center text-sm text-black/45"
                >
                  Ajustá los filtros y seleccioná la planilla para cargar la
                  vista previa.
                </td>
              </tr>
            )}
              {preview.map((r) => {
                const proc = results?.find((x) => x.rowNumber === r.rowNumber);
                const status = proc?.status || r.status;
                const message = proc?.message || r.message;
                const statusLabel = proc
                  ? STATUS_LABEL[status] || status
                  : r.status === "duplicate"
                    ? "Duplicado"
                    : r.outsidePeriod
                      ? "Fuera de periodo"
                      : r.outsideLoadType
                        ? "Fuera de carga"
                        : STATUS_LABEL[status] || status;
                return (
                  <tr
                    key={`${r.rowNumber}-${r.number}-${r.timbrado}`}
                    className="border-t border-black/6 hover:bg-black/[0.015]"
                  >
                  <td className="px-2 py-1.5 font-mono tabular-nums">
                    {r.rowNumber}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 font-mono">
                    {r.date || "—"}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 font-mono">
                    {r.supplierDocument || "—"}
                  </td>
                  <td
                    className="max-w-[14rem] truncate px-2 py-1.5"
                    title={r.supplierName}
                  >
                    {r.supplierName}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 font-mono">
                    {r.timbrado || "—"}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 font-mono">
                    {r.number || "—"}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums">
                    {formatMoneyDisplay(r.base10Inclusive)}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums">
                    {formatMoneyDisplay(r.base5Inclusive)}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums">
                    {formatMoneyDisplay(r.exempt)}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-right font-mono tabular-nums">
                    {formatMoneyDisplay(r.total)}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5">
                    {r.cash ? "Contado" : "Crédito"}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5">
                    {r.journalFamilyError
                      ? "—"
                      : journalFamilyLabel(r.journalFamily)}
                  </td>
                  <td className="px-2 py-1.5">
                    <span
                      className={cn(
                        "inline-flex rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset",
                        statusTone(status),
                      )}
                    >
                      {statusLabel}
                    </span>
                  </td>
                  <td
                    className="max-w-[16rem] truncate px-2 py-1.5 text-black/60"
                    title={message || undefined}
                  >
                    {message || "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </RecordsChrome>
  );
}

export default function Page() {
  const { companyId, loading } = useActiveCompany();
  useLaunchModule(
    () => ({
      id: "rutinas-importar-documentos-marangatu",
      title: "Importar Documentos Marangatu",
      kind: "list",
      maximized: true,
      content: <ImportMarangatuWorkspace companyId={companyId!} />,
    }),
    !loading && Boolean(companyId),
  );
  return null;
}
