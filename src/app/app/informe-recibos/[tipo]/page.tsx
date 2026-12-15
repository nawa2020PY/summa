"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { FileSpreadsheet, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/summa/searchable-select";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useActiveCompany } from "@/hooks/use-active-company";
type ReceiptReportKind = "cobros" | "pagos";

const titles = { cobros: "Recibos de Cobros", pagos: "Recibos de Pagos" };
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Asuncion", dateStyle: "short" }).format(new Date());
const control = "h-8 w-full rounded border border-sky-900/25 bg-white/80 px-2 text-xs";

type Options = {
  activity: string | null;
  activities: string[];
  parties: { id: string; document: string; name: string }[];
  currencies: string[];
  branches: { number: string; description: string }[];
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-xs text-slate-800">{label}{children}</label>;
}

function ReportWorkspace({ kind }: { kind: ReceiptReportKind }) {
  const { companyId, loading } = useActiveCompany();
  if (loading) return <p className="p-4 text-sm">Cargando…</p>;
  if (!companyId) return <p className="p-4 text-sm">Elegí una empresa primero.</p>;
  return <ReportFilters key={companyId} companyId={companyId} kind={kind} />;
}

function ReportFilters({ companyId, kind }: { companyId: string; kind: ReceiptReportKind }) {
  const [options, setOptions] = useState<Options>();
  const [from, setFrom] = useState(() => `${today().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(() => `${today().slice(0, 4)}-12-31`);
  const [party, setParty] = useState("");
  const [currency, setCurrency] = useState("");
  const [activity, setActivity] = useState("");
  const [branch, setBranch] = useState("");
  const [order, setOrder] = useState("fecha");
  const [mode, setMode] = useState("resumido");
  const [other, setOther] = useState(false);
  const [paginas, setPaginas] = useState("pages");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  const partyLabel = kind === "cobros" ? "Cliente" : "Proveedor";
  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ companyId, tipo: kind, format: "opciones" });
    fetch(`/api/receipt-report?${query}`, { signal: abort.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        setOptions(data);
        setActivity(data.activity ?? "");
      })
      .catch((cause) => {
        if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudieron cargar los filtros.");
      });
    return () => abort.abort();
  }, [companyId, kind]);

  const rangeError = Boolean(from && to && from > to);
  const ready = Boolean(options && from && to && !rangeError);
  function exportUrl(format: "pdf" | "xlsx") {
    const query = new URLSearchParams({
      companyId, tipo: kind, format, from, to, party, currency, activity, branch, order,
      mode, other: other ? "1" : "0", paginas,
    });
    return `/api/receipt-report?${query}`;
  }

  async function download() {
    setExporting(true);
    setError("");
    try {
      const response = await fetch(exportUrl("xlsx"));
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "No se pudo exportar el informe.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `recibos-${kind}.xlsx`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo exportar el informe.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="h-full overflow-auto bg-slate-50 p-3">
      <div className="mx-auto max-w-3xl space-y-3 rounded-lg border border-sky-900/20 bg-gradient-to-br from-white to-sky-100 p-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Fecha inicial"><Input type="date" className={control} value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
          <Field label="Fecha final"><Input type="date" className={control} value={to} onChange={(event) => setTo(event.target.value)} /></Field>
        </div>
        <Field label={partyLabel}>
          <SearchableSelect value={party} onChange={setParty} placeholder={kind === "cobros" ? "Todos los clientes" : "Todos los proveedores"}
            options={(options?.parties ?? []).map(({ id, name, document }) => ({ value: id, label: `${name} · ${document}` }))} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Moneda"><select className={control} value={currency} onChange={(event) => setCurrency(event.target.value)}>
            <option value="">Todas</option>{options?.currencies.map((code) => <option key={code}>{code}</option>)}
          </select></Field>
          <Field label="Ordenar por"><select className={control} value={order} onChange={(event) => setOrder(event.target.value)}>
            <option value="fecha">Fecha</option><option value="recibo">Número de recibo</option><option value="nombre">{partyLabel}</option>
          </select></Field>
          <Field label="Actividad"><select className={control} value={activity} onChange={(event) => setActivity(event.target.value)}>
            <option value="">Todas</option>{options?.activities.map((item) => <option key={item}>{item}</option>)}
          </select></Field>
          <Field label="Sucursal"><select className={control} value={branch} onChange={(event) => setBranch(event.target.value)}>
            <option value="">Todas</option>
            {options?.branches.map(({ number, description }) => <option key={number} value={number}>{number} · {description}</option>)}
          </select></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded border border-sky-900/15 px-3 pb-2 text-xs">
            <legend className="px-1">Tipo</legend>
            {["Resumido", "Detallado"].map((label) => <label key={label} className="flex items-center gap-1">
              <input type="radio" name={`mode-${kind}`} checked={mode === label.toLowerCase()}
                onChange={() => setMode(label.toLowerCase())} />{label}
            </label>)}
          </fieldset>
          <fieldset className="flex flex-wrap gap-5 rounded border border-sky-900/15 px-3 pb-2 text-xs">
            <legend className="px-1">N.º de página</legend>
            {[["pages", "#/#"], ["number", "#"], ["hide", "No mostrar"]].map(([value, label]) => <label key={value} className="flex items-center gap-1">
              <input type="radio" name={`pages-${kind}`} checked={paginas === value} onChange={() => setPaginas(value)} />{label}
            </label>)}
          </fieldset>
        </div>
        <fieldset className="rounded border border-sky-900/15 px-3 pb-2 text-xs">
          <legend className="px-1">Modo</legend>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={other} onChange={(event) => setOther(event.target.checked)} />
            Solo con otras facturas
          </label>
        </fieldset>
        {(error || rangeError) && <p role="alert" className="text-sm text-red-700">{error || "Revisá el rango de fechas de los recibos."}</p>}
        <div className="flex justify-center gap-2">
          <Button type="button" disabled={!ready} onClick={() => window.open(exportUrl("pdf"), "_blank", "noopener,noreferrer")} className="bg-sky-700 hover:bg-sky-800">
            <Printer /> Imprimir
          </Button>
          <Button type="button" disabled={!ready || exporting} onClick={() => void download()} className="bg-emerald-700 hover:bg-emerald-800">
            <FileSpreadsheet /> {exporting ? "Exportando…" : "Exportar XLSX"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function ReceiptReportPage() {
  const { tipo } = useParams<{ tipo: string }>();
  const valid = tipo === "cobros" || tipo === "pagos";
  const kind = tipo === "pagos" ? tipo : "cobros";
  useLaunchModule(() => ({
    id: `informe-recibos-${kind}`, title: titles[kind], kind: "form", content: <ReportWorkspace kind={kind} />,
  }), valid);
  return null;
}
