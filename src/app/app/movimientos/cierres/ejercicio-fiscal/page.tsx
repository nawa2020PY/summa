"use client";

import { useCallback, useEffect, useState } from "react";
import { useConfirmDialog } from "@/components/summa/confirm-dialog";
import { RecordFormShell } from "@/components/summa/record-form";
import { RecordsChrome, RecordsTable, type ColumnDef } from "@/components/summa/records-list";
import { SearchableSelect } from "@/components/summa/searchable-select";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useWindowManager } from "@/components/summa/window-manager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveCompany } from "@/hooks/use-active-company";
import { MONTH_LABELS } from "@/lib/currencies";
import { journalKindLabel } from "@/lib/journal-kinds";

type Account = { id: string; code: string; name: string };
type Closing = {
  id: string;
  year: number;
  resultAccountId: string;
  resultAccount: Omit<Account, "id">;
  postedAt: string | null;
  postedBy: string | null;
  journals: { id: string; date: string; number: number; memo: string; kind: string }[];
};
type Data = { closings: Closing[]; accounts: Account[]; periods: { year: number; month: number }[] };

const title = "Ejercicio Fiscal";
const columns: ColumnDef<Closing>[] = [
  { key: "year", header: "Ejercicio", cell: (row) => row.year, sortValue: (row) => row.year },
  { key: "account", header: "Cuenta de resultado", cell: (row) => `${row.resultAccount.code} · ${row.resultAccount.name}` },
  { key: "status", header: "Estado", cell: (row) => row.postedAt ? "Contabilizado" : "Borrador" },
];

function ClosingForm({
  companyId, data, initial, onBack, onSaved,
}: {
  companyId: string;
  data: Data;
  initial?: Closing;
  onBack: () => void;
  onSaved: () => void;
}) {
  const currentYear = Number(new Intl.DateTimeFormat("es-PY", {
    year: "numeric", timeZone: "America/Asuncion",
  }).format(new Date()));
  const [record, setRecord] = useState(initial);
  const [year, setYear] = useState(initial?.year ?? currentYear);
  const [resultAccountId, setResultAccountId] = useState(initial?.resultAccountId ??
    data.accounts.find((account) => account.code === "03.03.02")?.id ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const { confirm, dialog } = useConfirmDialog();
  const posted = Boolean(record?.postedAt);
  const missing = MONTH_LABELS.filter((_, index) => !data.periods.some(
    (period) => period.year === year && period.month === index + 1,
  ));
  const account = record?.resultAccount;
  const options = data.accounts.map((row) => ({ value: row.id, label: `${row.code} · ${row.name}` }));
  if (record && account && !options.some((option) => option.value === record.resultAccountId)) {
    options.push({ value: record.resultAccountId, label: `${account.code} · ${account.name}` });
  }

  async function save(post: boolean) {
    if (!Number.isInteger(year) || year < 1900 || year > 9998 || !resultAccountId) {
      setError("Indicá el ejercicio y la cuenta de resultado.");
      return;
    }
    if (post && !await confirm("Contabilizar ejercicio", `¿Contabilizar el ejercicio ${year} y generar la apertura de ${year + 1}?`)) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/fiscal-year-closings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, year, resultAccountId, post }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "No se pudo procesar el cierre.");
      setRecord(body.closing);
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "No se pudo procesar el cierre.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <RecordFormShell onBack={saving ? undefined : onBack} actions={!posted && (
      <>
        <Button type="button" variant="outline" disabled={saving} onClick={() => void save(false)}>Guardar</Button>
        <Button type="button" disabled={saving} onClick={() => void save(true)}>Contabilizar</Button>
      </>
    )}>
      <div className="m-4 space-y-4 rounded-xl border bg-white p-4">
        <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
          <Label className="grid gap-2">
            Ejercicio
            <Input type="number" min={1900} max={9998} value={year || ""}
              disabled={Boolean(record) || saving} onChange={(event) => setYear(Number(event.target.value))} />
          </Label>
          <div className="grid gap-2">
            <p className="text-sm font-medium">Cuenta de resultado del ejercicio</p>
            <SearchableSelect options={options} value={resultAccountId} onChange={setResultAccountId}
              disabled={posted || saving} allowEmpty={false} />
          </div>
        </div>
        {!posted && (
          <p className="text-sm">{missing.length
            ? `Períodos pendientes de cierre: ${missing.join(", ")}.`
            : "Los doce períodos están cerrados."}</p>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        {posted && (
          <div className="space-y-2 text-sm">
            <p>Contabilizado por {record?.postedBy}</p>
            <table className="w-full text-left">
              <thead className="border-b"><tr><th>N.º</th><th>Fecha</th><th>Tipo</th><th>Asiento</th></tr></thead>
              <tbody>
                {record?.journals.map((journal) => (
                  <tr key={journal.id} className="border-b">
                    <td>{journal.number}</td>
                    <td>{journal.date.slice(0, 10).split("-").reverse().join("/")}</td>
                    <td>{journalKindLabel(journal.kind)}</td>
                    <td>{journal.memo}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {dialog}
    </RecordFormShell>
  );
}

function ClosingWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [data, setData] = useState<Data>();
  const [error, setError] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!companyId) return;
    try {
      const response = await fetch(`/api/fiscal-year-closings?companyId=${encodeURIComponent(companyId)}`, { signal });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "No se pudieron cargar los ejercicios.");
      if (signal?.aborted) return;
      setData(body);
      setError("");
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : "No se pudieron cargar los ejercicios.");
    }
  }, [companyId]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load]);

  function open(record?: Closing) {
    if (!companyId || !data) return;
    const id = `ejercicio-fiscal-${companyId}-${record?.id ?? "nuevo"}`;
    openWindow({
      id,
      title: record ? `${title} - ${record.year}` : "Nuevo cierre de ejercicio",
      kind: "form",
      content: <ClosingForm companyId={companyId} data={data} initial={record}
        onBack={() => closeWindow(id)} onSaved={() => void load()} />,
    });
  }

  if (loading || !companyId) {
    return <div className="p-8 text-sm">{loading ? "Cargando empresa…" : "Activá una empresa primero."}</div>;
  }

  return (
    <RecordsChrome title={title} newLabel="+ Nuevo" onNew={data ? () => open() : undefined}>
      {error && <p role="alert" className="p-3 text-sm text-red-700">{error}</p>}
      <RecordsTable columns={columns} rows={data?.closings ?? []} onView={open} />
    </RecordsChrome>
  );
}

export default function FiscalYearClosingPage() {
  useLaunchModule(() => ({
    id: "ejercicio-fiscal-list",
    title,
    kind: "list",
    content: <ClosingWorkspace />,
  }));
  return null;
}
