"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { FileSpreadsheet, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/summa/searchable-select";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useActiveCompany } from "@/hooks/use-active-company";
import type { OpenInvoiceKind } from "@/lib/open-invoices";

const titles = { cobrar: "Cuentas a Cobrar", pagar: "Cuentas a Pagar" };
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Asuncion", dateStyle: "short" }).format(new Date());
const control = "h-8 w-full rounded border border-sky-900/25 bg-white/80 px-2 text-xs";

type Options = {
  activity: string | null;
  activities: string[];
  parties: { id: string; document: string; name: string }[];
  accounts: { id: string; code: string; name: string }[];
  currencies: string[];
  branches: { number: string; description: string }[];
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-xs text-slate-800">{label}{children}</label>;
}

function ReportWorkspace({ kind }: { kind: OpenInvoiceKind }) {
  const { companyId, loading } = useActiveCompany();
  if (loading) return <p className="p-4 text-sm">Cargando…</p>;
  if (!companyId) return <p className="p-4 text-sm">Elegí una empresa primero.</p>;
  return <ReportFilters key={companyId} companyId={companyId} kind={kind} />;
}

function ReportFilters({ companyId, kind }: { companyId: string; kind: OpenInvoiceKind }) {
  const [options, setOptions] = useState<Options>();
  const [cutoff, setCutoff] = useState(today);
  const [from, setFrom] = useState(() => `${today().slice(0, 4)}-01-01`);
  const [to, setTo] = useState("");
  const [party, setParty] = useState("");
  const [account, setAccount] = useState("");
  const [currency, setCurrency] = useState("");
  const [activity, setActivity] = useState("");
  const [branch, setBranch] = useState("");
  const [order, setOrder] = useState("fecha");
  const [mode, setMode] = useState("resumido");
  const [grouped, setGrouped] = useState(false);
  const [paginas, setPaginas] = useState("pages");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  const partyLabel = kind === "cobrar" ? "Cliente" : "Proveedor";
  useEffect(() => {
    const abort = new AbortController();
    const query = new URLSearchParams({ companyId, tipo: kind, format: "opciones" });
    fetch(`/api/open-invoices?${query}`, { signal: abort.signal })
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

  const rangeError = Boolean(from && ((to && from > to) || (cutoff && from > cutoff)));
  const ready = Boolean(options && cutoff && !rangeError);
  function exportUrl(format: "pdf" | "xlsx") {
    const query = new URLSearchParams({
      companyId, tipo: kind, format, cutoff, from, to, party, account, currency, activity, branch, order,
      mode, grouped: grouped ? "1" : "0", paginas,
    });
    return `/api/open-invoices?${query}`;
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
      link.download = `documentos-a-${kind}.xlsx`;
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
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Saldo a la fecha"><Input type="date" className={control} value={cutoff} onChange={(event) => setCutoff(event.target.value)} /></Field>
          <Field label="Facturas desde"><Input type="date" className={control} value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
          <Field label="Hasta"><Input type="date" className={control} value={to} onChange={(event) => setTo(event.target.value)} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={partyLabel}>
            <SearchableSelect value={party} onChange={setParty} placeholder={kind === "cobrar" ? "Todos los clientes" : "Todos los proveedores"}
              options={(options?.parties ?? []).map(({ id, name, document }) => ({ value: id, label: `${name} · ${document}` }))} />
          </Field>
          <Field label="Cuenta">
            <SearchableSelect value={account} onChange={setAccount} placeholder="Todas las cuentas"
              options={(options?.accounts ?? []).map(({ id, code, name }) => ({ value: id, label: `${code} · ${name}` }))} />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Moneda"><select className={control} value={currency} onChange={(event) => setCurrency(event.target.value)}>
            <option value="">Todas</option>{options?.currencies.map((code) => <option key={code}>{code}</option>)}
          </select></Field>
          <Field label="Ordenar por"><select className={control} value={order} onChange={(event) => setOrder(event.target.value)}>
            <option value="fecha">Fecha</option><option value="vencimiento">Vencimiento</option>
            <option value="documento">Documento</option><option value="nombre">{partyLabel}</option>
          </select></Field>
          <Field label="Actividad"><select className={control} value={activity} onChange={(event) => setActivity(event.target.value)}>
            <option value="">Todas</option>{options?.activities.map((item) => <option key={item}>{item}</option>)}
          </select></Field>
          <Field label="Sucursal"><select className={control} value={branch} onChange={(event) => setBranch(event.target.value)}>
            <option value="">Todas</option>
            {options?.branches.map(({ number, description }) => <option key={number} value={number}>{number} · {description}</option>)}
          </select></Field>
        </div>
        <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded border border-sky-900/15 px-3 pb-2 text-xs">
          <legend className="px-1">Tipo</legend>
          {["Resumido", "Detallado"].map((label) => <label key={label} className="flex items-center gap-1">
            <input type="radio" name={`mode-${kind}`} checked={mode === label.toLowerCase()}
              onChange={() => setMode(label.toLowerCase())} />{label}
          </label>)}
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={grouped} disabled={mode !== "detallado"} onChange={(event) => setGrouped(event.target.checked)} />
            Agrupar por {kind === "cobrar" ? "clientes" : "proveedores"}
          </label>
        </fieldset>
        <fieldset className="flex flex-wrap gap-5 rounded border border-sky-900/15 px-3 pb-2 text-xs">
          <legend className="px-1">N.º de página</legend>
          {[["pages", "#/#"], ["number", "#"], ["hide", "No mostrar"]].map(([value, label]) => <label key={value} className="flex items-center gap-1">
            <input type="radio" name={`pages-${kind}`} checked={paginas === value} onChange={() => setPaginas(value)} />{label}
          </label>)}
        </fieldset>
        {(error || rangeError) && <p role="alert" className="text-sm text-red-700">{error || "Revisá el rango de fechas de las facturas."}</p>}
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

export default function OpenInvoicesPage() {
  const { tipo } = useParams<{ tipo: string }>();
  const valid = tipo === "cobrar" || tipo === "pagar";
  const kind = tipo === "pagar" ? tipo : "cobrar";
  useLaunchModule(() => ({
    id: `cuentas-${kind}`, title: titles[kind], kind: "form", content: <ReportWorkspace kind={kind} />,
  }), valid);
  return null;
}
