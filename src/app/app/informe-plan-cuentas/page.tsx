"use client";

import { useEffect, useState } from "react";
import { FileSpreadsheet, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SearchableSelect } from "@/components/summa/searchable-select";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useActiveCompany } from "@/hooks/use-active-company";

type Options = { activity: string; resolution: string; accounts: { code: string; name: string }[] };

function Filters({ companyId }: { companyId: string }) {
  const [options, setOptions] = useState<Options>();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [paginas, setPaginas] = useState("pages");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ companyId, format: "options" });
    fetch(`/api/chart-report?${query}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "No se pudo cargar el plan de cuentas.");
        setOptions(data);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudo cargar el plan de cuentas.");
      });
    return () => controller.abort();
  }, [companyId]);

  const invalid = Boolean(from && to && from.localeCompare(to, "es", { numeric: true }) > 0);
  const accounts = options?.accounts.map(({ code, name }) => ({ value: code, label: `${code} · ${name}` })) ?? [];
  function url(format: "pdf" | "xlsx") {
    return `/api/chart-report?${new URLSearchParams({ companyId, from, to, format, paginas })}`;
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
      link.download = "plan-de-cuentas.xlsx";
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
          <label className="grid gap-1 text-xs">Actividad
            <input readOnly value={options?.activity ?? ""} className="h-8 w-full rounded border border-sky-900/25 bg-white/80 px-2" />
          </label>
          <label className="grid gap-1 text-xs">Resolución
            <input readOnly value={options?.resolution ?? ""} className="h-8 w-full rounded border border-sky-900/25 bg-white/80 px-2" />
          </label>
        </div>
        <label className="grid gap-1 text-xs">Cuenta inicial
          <SearchableSelect value={from} onChange={setFrom} options={accounts} placeholder="Desde la primera cuenta" />
        </label>
        <label className="grid gap-1 text-xs">Cuenta final
          <SearchableSelect value={to} onChange={setTo} options={accounts} placeholder="Hasta la última cuenta" />
        </label>
        <fieldset className="flex flex-wrap gap-5 rounded border border-sky-900/15 px-3 pb-2 text-xs">
          <legend className="px-1">N.º de página</legend>
          {[["pages", "#/#"], ["number", "#"], ["hide", "No mostrar"]].map(([value, label]) => (
            <label key={value} className="flex items-center gap-1">
              <input type="radio" name="paginas-plan" checked={paginas === value} onChange={() => setPaginas(value)} />{label}
            </label>
          ))}
        </fieldset>
        {(error || invalid) && <p role="alert" className="text-sm text-red-700">{error || "La cuenta inicial debe preceder a la cuenta final."}</p>}
        <div className="flex justify-center gap-2">
          <Button type="button" disabled={!options || invalid} onClick={() => window.open(url("pdf"), "_blank", "noopener,noreferrer")} className="bg-sky-700 hover:bg-sky-800">
            <Printer /> Imprimir
          </Button>
          <Button type="button" disabled={!options || invalid || exporting} onClick={() => void download()} className="bg-emerald-700 hover:bg-emerald-800">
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

export default function ChartReportPage() {
  useLaunchModule(() => ({ id: "informe-plan-cuentas", title: "Informe de Plan de Cuentas", kind: "form", content: <Workspace /> }));
  return null;
}
