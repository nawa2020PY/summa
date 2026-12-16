"use client";

import { useEffect, useState } from "react";
import { FileSpreadsheet, Printer } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useActiveCompany } from "@/hooks/use-active-company";

type Contributor = { id: string; legalName: string; ruc: string };

function Filters({ companyId }: { companyId: string }) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Asuncion", dateStyle: "short" }).format(new Date());
  const [options, setOptions] = useState<Contributor[]>([]);
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(`${Number(today.slice(0, 4)) + 1}-12-31`);
  const [contributor, setContributor] = useState(companyId);
  const [order, setOrder] = useState("vencimiento");
  const [paginas, setPaginas] = useState("pages");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ companyId, format: "options" });
    fetch(`/api/stamp-expiry-report?${query}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "No se pudieron cargar los contribuyentes.");
        setOptions(data.companies);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudieron cargar los contribuyentes.");
      });
    return () => controller.abort();
  }, [companyId]);

  const invalid = Boolean(from && to && from > to);
  const ready = Boolean(options.length && contributor && from && to && !invalid);
  function url(format: "pdf" | "xlsx") {
    return `/api/stamp-expiry-report?${new URLSearchParams({ companyId: contributor, from, to, order, format, paginas })}`;
  }
  async function download() {
    setExporting(true);
    setError("");
    try {
      const response = await fetch(url("xlsx"));
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "No se pudo exportar el informe.");
      }
      const target = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = target;
      link.download = "vencimientos-timbrados.xlsx";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(target), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo exportar el informe.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="h-full overflow-auto bg-slate-50 p-3">
      <div className="mx-auto max-w-3xl space-y-3 rounded-lg border border-sky-900/20 bg-gradient-to-br from-white to-sky-100 p-3 text-slate-800">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-xs">Desde <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
          <label className="grid gap-1 text-xs">Hasta <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
          <label className="grid gap-1 text-xs">Contribuyente
            <select value={contributor} onChange={(event) => setContributor(event.target.value)} className="h-8 rounded border border-sky-900/25 bg-white px-2">
              {options.map(({ id, legalName, ruc }) => <option key={id} value={id}>{legalName} · {ruc}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs">Ordenar por
            <select value={order} onChange={(event) => setOrder(event.target.value)} className="h-8 rounded border border-sky-900/25 bg-white px-2">
              <option value="vencimiento">Vencimiento</option><option value="timbrado">Timbrado</option>
              <option value="sucursal">Sucursal</option><option value="documento">Tipo de documento</option>
            </select>
          </label>
        </div>
        <fieldset className="flex flex-wrap gap-5 rounded border border-sky-900/15 px-3 pb-2 text-xs">
          <legend className="px-1">N.º de página</legend>
          {[["pages", "#/#"], ["number", "#"], ["hide", "No mostrar"]].map(([value, label]) => (
            <label key={value} className="flex items-center gap-1">
              <input type="radio" name="paginas-vencimientos" checked={paginas === value} onChange={() => setPaginas(value)} />{label}
            </label>
          ))}
        </fieldset>
        {(error || invalid) && <p role="alert" className="text-sm text-red-700">{error || "La fecha inicial debe ser anterior o igual a la final."}</p>}
        <div className="flex justify-center gap-2">
          <Button type="button" disabled={!ready} onClick={() => window.open(url("pdf"), "_blank", "noopener,noreferrer")} className="bg-sky-700 hover:bg-sky-800">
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

function Workspace() {
  const { companyId, loading } = useActiveCompany();
  if (loading) return <p className="p-4 text-sm">Cargando…</p>;
  return companyId ? <Filters key={companyId} companyId={companyId} /> : <p className="p-4 text-sm">Elegí una empresa primero.</p>;
}

export default function StampExpiryReportPage() {
  useLaunchModule(() => ({ id: "informe-vencimientos-timbrados", title: "Vencimientos de timbrados", kind: "form", content: <Workspace /> }));
  return null;
}
