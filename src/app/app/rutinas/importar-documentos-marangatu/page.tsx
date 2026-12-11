"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { toast } from "sonner";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { RecordsChrome } from "@/components/summa/records-list";
import { Field, CompactInput, fieldWidth } from "@/components/summa/form-fields";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useActiveCompany } from "@/hooks/use-active-company";
import { formatMoneyDisplay } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  MARANGATU_DOC_TYPES,
  parseMarangatuPurchaseSheet,
  previewMarangatuPurchases,
  type MarangatuDocType,
  type MarangatuPreviewRow,
} from "@/lib/marangatu-compras";

function monthBounds(d = new Date()) {
  const y = d.getFullYear();
  const m = d.getMonth();
  const from = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
  return { from, to };
}

function rowsFromFile(file: File): Promise<Record<string, unknown>[]> {
  return file.arrayBuffer().then((buf) => {
    const wb = XLSX.read(buf, { type: "array", cellDates: true });
    const name = wb.SheetNames[0];
    if (!name) return [];
    return XLSX.utils.sheet_to_json(wb.Sheets[name], {
      defval: "",
      raw: true,
    }) as Record<string, unknown>[];
  });
}

type ProcessResult = {
  rowNumber: number;
  status: "created" | "duplicate" | "error";
  message: string;
  purchaseId?: string;
  partyCreated?: boolean;
};

function ImportMarangatuWorkspace({ companyId }: { companyId: string }) {
  const bounds = useMemo(() => monthBounds(), []);
  const [from, setFrom] = useState(bounds.from);
  const [to, setTo] = useState(bounds.to);
  const [docType, setDocType] = useState<MarangatuDocType>("COMPRA_ELECTRONICA");
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<MarangatuPreviewRow[]>([]);
  const [knownDocs, setKnownDocs] = useState<Set<string>>(new Set());
  const [loadingFile, setLoadingFile] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [results, setResults] = useState<ProcessResult[] | null>(null);
  const [summary, setSummary] = useState<{
    created: number;
    duplicates: number;
    errors: number;
    total: number;
  } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetch(`/api/parties?companyId=${companyId}`);
      const data = await res.json().catch(() => ({}));
      if (cancelled || !res.ok) return;
      const docs = new Set<string>();
      for (const p of data.parties || []) {
        if (
          p.active !== false &&
          (p.kind === "SUPPLIER" || p.kind === "BOTH") &&
          p.document
        ) {
          docs.add(String(p.document));
        }
      }
      setKnownDocs(docs);
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const enabledType = MARANGATU_DOC_TYPES.find((t) => t.code === docType)?.enabled;

  const counts = useMemo(() => {
    const ok = preview.filter((r) => r.status === "ok").length;
    const skip = preview.filter((r) => r.status === "skip").length;
    const error = preview.filter((r) => r.status === "error").length;
    return { ok, skip, error, total: preview.length };
  }, [preview]);

  async function onPickFile(file: File | null) {
    setResults(null);
    setSummary(null);
    if (!file) {
      setFileName(null);
      setPreview([]);
      return;
    }
    if (!enabledType) {
      toast.error("Este tipo de documento todavía no está habilitado.");
      return;
    }
    if (!from || !to || from > to) {
      toast.error("Revisá el periodo (desde / hasta).");
      return;
    }
    setLoadingFile(true);
    setFileName(file.name);
    try {
      const sheetRows = await rowsFromFile(file);
      const parsed = parseMarangatuPurchaseSheet(sheetRows);
      const next = previewMarangatuPurchases(
        parsed,
        { from, to },
        { knownDocuments: knownDocs },
      );
      setPreview(next);
      if (!next.length) {
        toast.message("La planilla no tiene filas reconocibles.");
      }
    } catch (e) {
      setPreview([]);
      toast.error(
        e instanceof Error ? e.message : "No se pudo leer la planilla.",
      );
    } finally {
      setLoadingFile(false);
    }
  }

  async function processOk() {
    const rows = preview.filter((r) => r.status === "ok");
    if (!rows.length) {
      toast.error("No hay filas válidas para procesar.");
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
          })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "No se pudo procesar la planilla.");
        return;
      }
      setResults(data.results || []);
      setSummary(data.summary || null);
      const created = data.summary?.created ?? 0;
      const dups = data.summary?.duplicates ?? 0;
      const errs = data.summary?.errors ?? 0;
      toast.success(
        `Procesado: ${created} borrador(es), ${dups} duplicado(s), ${errs} error(es).`,
      );
      // refrescar proveedores conocidos
      const partiesRes = await fetch(`/api/parties?companyId=${companyId}`);
      const partiesData = await partiesRes.json().catch(() => ({}));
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
    } finally {
      setProcessing(false);
    }
  }

  function statusClass(status: string) {
    if (status === "ok" || status === "created") return "text-teal-800";
    if (status === "skip" || status === "duplicate") return "text-amber-800";
    return "text-red-700";
  }

  return (
    <RecordsChrome title="Importar Documentos Marangatu" paginated={false}>
      <div className="space-y-4 p-1">
        <p className="max-w-3xl text-sm text-black/60">
          Subí la planilla de Marangatu (consulta de comprobantes electrónicos
          recibidos). Se crean facturas de compra en borrador; los proveedores
          inexistentes se dan de alta automáticamente.
        </p>

        <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
          <Field label="Desde" className={fieldWidth.date}>
            <CompactInput
              width="date"
              type="date"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPreview([]);
                setResults(null);
              }}
            />
          </Field>
          <Field label="Hasta" className={fieldWidth.date}>
            <CompactInput
              width="date"
              type="date"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setPreview([]);
                setResults(null);
              }}
            />
          </Field>
          <Field label="Tipo de documento" className="w-[22rem] max-w-full">
            <select
              className="h-9 w-full rounded-md border border-black/15 bg-white px-2 text-sm"
              value={docType}
              onChange={(e) => {
                setDocType(e.target.value as MarangatuDocType);
                setPreview([]);
                setFileName(null);
                setResults(null);
                if (inputRef.current) inputRef.current.value = "";
              }}
            >
              {MARANGATU_DOC_TYPES.map((t) => (
                <option key={t.code} value={t.code} disabled={!t.enabled}>
                  {t.label}
                  {!t.enabled ? " (próximamente)" : ""}
                </option>
              ))}
            </select>
          </Field>
          <div className="min-w-0">
            <Label className="text-sm text-black/65">Planilla</Label>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                className="hidden"
                onChange={(e) => void onPickFile(e.target.files?.[0] || null)}
              />
              <Button
                type="button"
                disabled={loadingFile || !enabledType}
                onClick={() => inputRef.current?.click()}
                className="bg-teal-700 text-white hover:bg-teal-600"
              >
                {loadingFile ? "Leyendo…" : "Seleccionar planilla"}
              </Button>
              <span className="text-sm text-black/55">
                {fileName || "Ningún archivo seleccionado"}
              </span>
            </div>
          </div>
        </div>

        {preview.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-sm text-black/65">
            <span>
              Filas: <strong className="text-black/80">{counts.total}</strong>
            </span>
            <span>
              OK: <strong className="text-teal-800">{counts.ok}</strong>
            </span>
            <span>
              Fuera de periodo:{" "}
              <strong className="text-amber-800">{counts.skip}</strong>
            </span>
            <span>
              Error: <strong className="text-red-700">{counts.error}</strong>
            </span>
            <Button
              type="button"
              disabled={processing || counts.ok === 0}
              onClick={() => void processOk()}
              className="bg-teal-700 text-white hover:bg-teal-600"
            >
              {processing ? "Procesando…" : "Procesar"}
            </Button>
          </div>
        )}

        {summary && (
          <div className="rounded-md border border-teal-700/20 bg-teal-50/60 px-3 py-2 text-sm text-teal-950">
            Resultado: {summary.created} creadas en borrador,{" "}
            {summary.duplicates} duplicadas, {summary.errors} con error (de{" "}
            {summary.total}).
          </div>
        )}

        <div className="overflow-auto rounded-md border border-black/10 bg-white">
          <table className="min-w-full text-left text-[12px]">
            <thead className="bg-black/[0.03] text-black/55">
              <tr>
                <th className="px-2 py-2 font-medium">Fila</th>
                <th className="px-2 py-2 font-medium">Fecha</th>
                <th className="px-2 py-2 font-medium">RUC</th>
                <th className="px-2 py-2 font-medium">Proveedor</th>
                <th className="px-2 py-2 font-medium">Timbrado</th>
                <th className="px-2 py-2 font-medium">Número</th>
                <th className="px-2 py-2 font-medium text-right">Total</th>
                <th className="px-2 py-2 font-medium">Cond.</th>
                <th className="px-2 py-2 font-medium">Estado</th>
                <th className="px-2 py-2 font-medium">Mensaje</th>
              </tr>
            </thead>
            <tbody>
              {preview.length === 0 && (
                <tr>
                  <td
                    colSpan={10}
                    className="px-3 py-8 text-center text-sm text-black/45"
                  >
                    Elegí periodo, tipo y planilla para ver la vista previa.
                  </td>
                </tr>
              )}
              {preview.map((r) => {
                const proc = results?.find((x) => x.rowNumber === r.rowNumber);
                const status = proc?.status || r.status;
                const message = proc?.message || r.message;
                return (
                  <tr
                    key={`${r.rowNumber}-${r.number}-${r.timbrado}`}
                    className="border-t border-black/6"
                  >
                    <td className="px-2 py-1.5 font-mono">{r.rowNumber}</td>
                    <td className="px-2 py-1.5 font-mono">{r.date || "—"}</td>
                    <td className="px-2 py-1.5 font-mono">
                      {r.supplierDocument || "—"}
                    </td>
                    <td className="max-w-[14rem] truncate px-2 py-1.5">
                      {r.supplierName}
                    </td>
                    <td className="px-2 py-1.5 font-mono">{r.timbrado || "—"}</td>
                    <td className="px-2 py-1.5 font-mono">{r.number || "—"}</td>
                    <td className="px-2 py-1.5 text-right font-mono">
                      {formatMoneyDisplay(r.total)}
                    </td>
                    <td className="px-2 py-1.5">
                      {r.cash ? "Contado" : "Crédito"}
                    </td>
                    <td
                      className={cn(
                        "px-2 py-1.5 font-medium uppercase",
                        statusClass(status),
                      )}
                    >
                      {status}
                    </td>
                    <td className="max-w-[16rem] truncate px-2 py-1.5 text-black/60">
                      {message || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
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
