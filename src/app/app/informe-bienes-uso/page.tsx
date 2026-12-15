"use client";

import { useEffect, useState } from "react";
import { FileSpreadsheet, Printer } from "lucide-react";
import { COMPANY_ACTIVITIES } from "@/lib/company-activities";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useActiveCompany } from "@/hooks/use-active-company";

type Options = { activity: string; groups: { id: string; name: string }[] };

function Filters({ companyId }: { companyId: string }) {
  const [options, setOptions] = useState<Options>();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [group, setGroup] = useState("");
  const [activity, setActivity] = useState("");
  const [paginas, setPaginas] = useState("pages");
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ companyId, format: "options" });
    fetch(`/api/fixed-asset-report?${query}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "No se pudieron cargar los filtros de bienes de uso.");
        setOptions(data);
        setActivity(data.activity);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudieron cargar los filtros de bienes de uso.");
      });
    return () => controller.abort();
  }, [companyId]);

  const invalid = Boolean(from && to && from > to);
  function url(format: "pdf" | "xlsx") {
    return `/api/fixed-asset-report?${new URLSearchParams({ companyId, from, to, group, activity, format, paginas })}`;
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
      link.download = "bienes-de-uso.xlsx";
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
          <label className="grid gap-1 text-xs">Fecha de compra inicial
            <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label className="grid gap-1 text-xs">Fecha de compra final
            <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <label className="grid gap-1 text-xs">Grupo de bienes
            <select value={group} onChange={(event) => setGroup(event.target.value)} className="h-8 rounded border bg-white px-2">
              <option value="">Todos</option>
              {options?.groups.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs">Actividad
            <select value={activity} onChange={(event) => setActivity(event.target.value)} className="h-8 rounded border bg-white px-2">
              {COMPANY_ACTIVITIES.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
        </div>
        <fieldset className="flex flex-wrap gap-5 rounded border border-sky-900/15 px-3 pb-2 text-xs">
          <legend className="px-1">N.º de página</legend>
          {[["pages", "#/#"], ["number", "#"], ["hide", "No mostrar"]].map(([value, label]) => (
            <label key={value} className="flex items-center gap-1">
              <input type="radio" name="paginas-bienes" checked={paginas === value} onChange={() => setPaginas(value)} />{label}
            </label>
          ))}
        </fieldset>
        {(error || invalid) && <p role="alert" className="text-sm text-red-700">{error || "La fecha inicial debe ser anterior o igual a la fecha final."}</p>}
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

export default function FixedAssetReportPage() {
  useLaunchModule(() => ({ id: "informe-bienes-uso", title: "Informe de Bienes de Uso", kind: "form", content: <Workspace /> }));
  return null;
}
