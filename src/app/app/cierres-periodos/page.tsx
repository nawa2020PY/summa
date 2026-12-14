"use client";

import { useCallback, useEffect, useState } from "react";
import { useConfirmDialog } from "@/components/summa/confirm-dialog";
import { RecordFormShell } from "@/components/summa/record-form";
import { RecordsChrome, RecordsTable, type ColumnDef } from "@/components/summa/records-list";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useWindowManager } from "@/components/summa/window-manager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveCompany } from "@/hooks/use-active-company";
import { MONTH_LABELS, periodLabel } from "@/lib/currencies";

type Period = {
  year: number;
  month: number;
  closed: boolean;
  updatedAt: string;
  updatedBy: string;
};

type PeriodRow = Period & { id: string };

const paraguayDate = new Intl.DateTimeFormat("es-PY", {
  timeZone: "America/Asuncion",
  dateStyle: "short",
  timeStyle: "short",
});

const columns: ColumnDef<PeriodRow>[] = [
  {
    key: "period",
    header: "Período",
    cell: ({ year, month }) => periodLabel(year, month),
    sortValue: ({ year, month }) => year * 100 + month,
  },
  { key: "closed", header: "Estado", cell: (period) => period.closed ? "Cerrado" : "Abierto" },
  { key: "updatedBy", header: "Usuario", cell: (period) => period.updatedBy },
  {
    key: "updatedAt",
    header: "Último cambio",
    cell: (period) => paraguayDate.format(new Date(period.updatedAt)),
    sortValue: (period) => period.updatedAt,
  },
];

function PeriodForm({
  companyId,
  period,
  onBack,
  onSaved,
}: {
  companyId: string;
  period?: Period;
  onBack: () => void;
  onSaved: () => void;
}) {
  const [currentYear, currentMonth] = new Date().toLocaleDateString("sv-SE", {
    timeZone: "America/Asuncion",
  }).split("-").map(Number);
  const [year, setYear] = useState(period?.year ?? currentYear);
  const [month, setMonth] = useState(period?.month ?? currentMonth);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { confirm, dialog } = useConfirmDialog();
  const closing = !period?.closed;
  const action = closing ? "Cerrar período" : "Reabrir período";

  async function save() {
    if (!Number.isInteger(year) || year < 1900 || year > 9999) {
      setError("Ingresá un año válido.");
      return;
    }
    const label = periodLabel(year, month);
    const accepted = await confirm(action, closing
      ? `¿Cerrar ${label}? Se bloquearán los cambios a los asientos de ese mes.`
      : `¿Reabrir ${label}? Se habilitarán los cambios a los asientos de ese mes.`);
    if (!accepted) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/accounting-periods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, year, month, closed: closing }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "No se pudo guardar el período.");
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "No se pudo guardar el período.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <RecordFormShell onBack={saving ? undefined : onBack} actions={
      <Button type="button" disabled={saving} onClick={() => void save()}>{action}</Button>
    }>
      <div className="m-4 grid max-w-md grid-cols-2 gap-4 rounded-xl border bg-white p-4">
        <Label className="grid gap-2">
          Mes
          <select
            value={month}
            disabled={Boolean(period) || saving}
            onChange={(event) => setMonth(Number(event.target.value))}
            className="h-9 rounded-md border bg-transparent px-3 text-sm"
          >
            {MONTH_LABELS.map((label, index) => (
              <option key={label} value={index + 1}>{label}</option>
            ))}
          </select>
        </Label>
        <Label className="grid gap-2">
          Año
          <Input type="number" min={1900} max={9999} value={year || ""}
            disabled={Boolean(period) || saving} onChange={(event) => setYear(Number(event.target.value))} />
        </Label>
        {error && <p role="alert" className="col-span-2 text-sm text-red-700">{error}</p>}
      </div>
      {dialog}
    </RecordFormShell>
  );
}

function PeriodWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [rows, setRows] = useState<PeriodRow[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!companyId) return;
    try {
      const response = await fetch(`/api/accounting-periods?companyId=${encodeURIComponent(companyId)}`, { signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "No se pudieron cargar los cierres.");
      if (signal?.aborted) return;
      setError("");
      setRows((data.periods as Period[]).map((period) => ({
        ...period, id: periodLabel(period.year, period.month),
      })));
    } catch (failure) {
      if (!signal?.aborted) {
        setError(failure instanceof Error ? failure.message : "No se pudieron cargar los cierres.");
      }
    }
  }, [companyId]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load]);

  function openPeriod(period?: PeriodRow) {
    if (!companyId) return;
    const id = `cierre-periodo-${companyId}-${period?.id ?? "nuevo"}`;
    openWindow({
      id,
      title: period ? `Cierre de períodos - ${period.id}` : "Nuevo cierre de período",
      kind: "form",
      content: <PeriodForm companyId={companyId} period={period}
        onBack={() => closeWindow(id)}
        onSaved={() => { closeWindow(id); void load(); }}
      />,
    });
  }

  if (loading || !companyId) {
    return <div className="p-8 text-sm">{loading ? "Cargando empresa…" : "Activá una empresa primero."}</div>;
  }

  return (
    <RecordsChrome title="Cierre de períodos" newLabel="+ Nuevo" onNew={() => openPeriod()}>
      {error && <p role="alert" className="p-3 text-sm text-red-700">{error}</p>}
      <RecordsTable columns={columns} rows={rows} onView={openPeriod} />
    </RecordsChrome>
  );
}

export default function AccountingPeriodsPage() {
  useLaunchModule(() => ({
    id: "cierres-periodos-list",
    title: "Cierre de períodos",
    kind: "list",
    content: <PeriodWorkspace />,
  }));
  return null;
}
