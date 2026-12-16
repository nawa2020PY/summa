"use client";

import { useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useActiveCompany } from "@/hooks/use-active-company";

function Form120Filters({ companyId }: { companyId: string }) {
  const [period, setPeriod] = useState(() => new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Asuncion", year: "numeric", month: "2-digit",
  }).format(new Date()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string[]>([]);

  async function download(reviewed = false) {
    setBusy(true);
    setError("");
    try {
      const query = new URLSearchParams({ companyId, period, reviewed: reviewed ? "1" : "0" });
      const response = await fetch(`/api/form-120?${query}`);
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        if (response.status === 422 && Array.isArray(data.pending)) {
          setPending(data.pending);
          return;
        }
        throw new Error(data.error || "No se pudo exportar el F120.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `IVA FORMULARIO 120 - ${period}.xlsx`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo exportar el F120.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-full overflow-auto bg-slate-50 p-3">
      <div className="mx-auto max-w-sm space-y-3 rounded-lg border border-sky-900/20 bg-gradient-to-br from-white to-sky-100 p-3">
        <label className="grid gap-1 text-xs">
          Período
          <Input type="month" value={period} disabled={busy} onChange={(event) => {
            setPeriod(event.target.value);
            setPending([]);
            setError("");
          }} />
        </label>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {pending.length > 0 && (
          <ul aria-label="Datos pendientes de revisión" className="max-h-40 list-disc overflow-auto pl-5 text-sm text-amber-900">
            {pending.map((item, index) => <li key={index}>{item}</li>)}
          </ul>
        )}
        <div className="flex justify-center">
          <Button type="button" disabled={!period || busy} onClick={() => void download(pending.length > 0)} className="bg-emerald-700 hover:bg-emerald-800">
            <FileSpreadsheet /> {busy ? "Exportando…" : pending.length ? "Exportar borrador XLSX" : "Exportar XLSX"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Workspace() {
  const { companyId, loading } = useActiveCompany();
  if (loading) return <p className="p-4 text-sm">Cargando…</p>;
  return companyId ? <Form120Filters key={companyId} companyId={companyId} /> : <p className="p-4 text-sm">Elegí una empresa primero.</p>;
}

export default function Form120Page() {
  useLaunchModule(() => ({ id: "formulario-120", title: "F120 – IVA General", kind: "form", content: <Workspace /> }));
  return null;
}
