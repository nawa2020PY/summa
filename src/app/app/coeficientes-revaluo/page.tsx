"use client";

import { useEffect, useMemo, useState } from "react";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useWindowManager } from "@/components/summa/window-manager";
import {
  RecordsChrome,
  RecordsHint,
  RecordsSearch,
  RecordsTable,
  type ColumnDef,
} from "@/components/summa/records-list";
import { RecordFormShell } from "@/components/summa/record-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveCompany } from "@/hooks/use-active-company";
import {
  formatCoefficient,
  parseCoefficientInput,
} from "@/lib/revaluation-coefficients";

type CoefficientRow = {
  id: string;
  year: number;
  decemberCoefficient: number;
  juneCoefficient: number;
  updatedAt?: string;
};

const columns: ColumnDef<CoefficientRow>[] = [
  {
    key: "year",
    header: "Año",
    cell: (r) => <span className="font-mono text-[12px]">{r.year}</span>,
    sortValue: (r) => r.year,
    filterValue: (r) => String(r.year),
  },
  {
    key: "december",
    header: "Coeficiente diciembre",
    cell: (r) => formatCoefficient(r.decemberCoefficient),
    sortValue: (r) => r.decemberCoefficient,
    exportValue: (r) => r.decemberCoefficient,
    filterValue: (r) => formatCoefficient(r.decemberCoefficient),
  },
  {
    key: "june",
    header: "Coeficiente junio",
    cell: (r) => formatCoefficient(r.juneCoefficient),
    sortValue: (r) => r.juneCoefficient,
    exportValue: (r) => r.juneCoefficient,
    filterValue: (r) => formatCoefficient(r.juneCoefficient),
  },
];

function CoefficientEditor({
  companyId,
  initial,
  onSaved,
  onCancel,
}: {
  companyId: string;
  initial?: CoefficientRow | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const isExisting = Boolean(initial?.id);
  const nowYear = new Date().getFullYear();
  const [year, setYear] = useState(String(initial?.year || nowYear));
  const [december, setDecember] = useState(
    initial?.decemberCoefficient != null ? String(initial.decemberCoefficient) : "",
  );
  const [june, setJune] = useState(
    initial?.juneCoefficient != null ? String(initial.juneCoefficient) : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    setError(null);

    const yearNum = Number(year.trim());
    const decNum = parseCoefficientInput(december);
    const junNum = parseCoefficientInput(june);
    if (!Number.isInteger(yearNum)) {
      setSaving(false);
      setError("El año debe ser un número entero.");
      return;
    }
    if (decNum == null) {
      setSaving(false);
      setError("Ingresá el coeficiente de diciembre.");
      return;
    }
    if (junNum == null) {
      setSaving(false);
      setError("Ingresá el coeficiente de junio.");
      return;
    }

    const res = await fetch(
      isExisting
        ? `/api/revaluation-coefficients/${initial!.id}`
        : "/api/revaluation-coefficients",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExisting
            ? {
                year: yearNum,
                decemberCoefficient: decNum,
                juneCoefficient: junNum,
              }
            : {
                companyId,
                year: yearNum,
                decemberCoefficient: decNum,
                juneCoefficient: junNum,
              },
        ),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "No se pudo guardar");
      return;
    }
    onSaved();
  }

  return (
    <RecordFormShell
      badge={
        isExisting
          ? `Coeficiente de revalúo - ${initial?.year}`
          : "Coeficiente de revalúo - nuevo"
      }
      onBack={onCancel}
      actions={
        <>
          <Button
            type="button"
            disabled={saving}
            className="bg-teal-700 text-white hover:bg-teal-600"
            onClick={() => void save()}
          >
            Guardar
          </Button>
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            Cancelar
          </Button>
        </>
      }
    >
      <div className="min-h-0 flex-1 space-y-4 overflow-auto">
        {error && <p className="text-sm text-rose-600">{error}</p>}

        <div className="rounded-xl border border-black/10 bg-white p-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <Label>Año</Label>
              <Input
                className="mt-1 w-28 font-mono text-[12px]"
                inputMode="numeric"
                value={year}
                onChange={(e) => setYear(e.target.value)}
              />
            </div>
            <div>
              <Label>Coeficiente diciembre</Label>
              <Input
                className="mt-1 w-40 font-mono text-[12px]"
                inputMode="decimal"
                value={december}
                onChange={(e) => setDecember(e.target.value)}
                placeholder="1,0000"
              />
            </div>
            <div>
              <Label>Coeficiente junio</Label>
              <Input
                className="mt-1 w-40 font-mono text-[12px]"
                inputMode="decimal"
                value={june}
                onChange={(e) => setJune(e.target.value)}
                placeholder="1,0000"
              />
            </div>
          </div>
        </div>
      </div>
    </RecordFormShell>
  );
}

function CoeficientesRevaluoWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [rows, setRows] = useState<CoefficientRow[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!companyId) return;
    setBusy(true);
    const res = await fetch(`/api/revaluation-coefficients?companyId=${companyId}`);
    const data = await res.json();
    setRows(data.coefficients || []);
    setBusy(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  function openNew() {
    if (!companyId) return;
    openWindow({
      id: "coeficiente-revaluo-nuevo",
      title: "Nuevo coeficiente de revalúo",
      kind: "form",
      content: (
        <CoefficientEditor
          companyId={companyId}
          onCancel={() => closeWindow("coeficiente-revaluo-nuevo")}
          onSaved={() => {
            closeWindow("coeficiente-revaluo-nuevo");
            void load();
          }}
        />
      ),
    });
  }

  function openEdit(row: CoefficientRow) {
    openWindow({
      id: `coeficiente-revaluo-${row.id}`,
      title: `Coeficiente de revalúo - ${row.year}`,
      kind: "form",
      content: (
        <CoefficientEditor
          companyId={companyId!}
          initial={row}
          onCancel={() => closeWindow(`coeficiente-revaluo-${row.id}`)}
          onSaved={() => {
            closeWindow(`coeficiente-revaluo-${row.id}`);
            void load();
          }}
        />
      ),
    });
  }

  const q = filter.toLowerCase();
  const visible = useMemo(
    () =>
      rows.filter(
        (r) =>
          !q ||
          String(r.year).includes(q) ||
          formatCoefficient(r.decemberCoefficient).toLowerCase().includes(q) ||
          formatCoefficient(r.juneCoefficient).toLowerCase().includes(q),
      ),
    [rows, q],
  );

  if (loading || busy) {
    return <div className="p-8 text-sm font-medium text-[oklch(0.35_0.02_250)]">Cargando…</div>;
  }
  if (!companyId) {
    return (
      <div className="p-8 text-sm font-medium text-[oklch(0.35_0.02_250)]">
        Activá una empresa primero.
      </div>
    );
  }

  return (
    <RecordsChrome
      title="Coeficientes de revalúo"
      onNew={openNew}
      newLabel="+ Nuevo"
      toolbar={<RecordsSearch placeholder="Buscar por año…" onSearch={setFilter} />}
    >
      <RecordsHint>
        Maestro anual de coeficientes de revalúo (diciembre y junio) para el cuadro de revalúo y
        depreciación de bienes del activo fijo.
      </RecordsHint>
      <RecordsTable
        columns={columns}
        rows={visible}
        onView={openEdit}
        canDelete={() => true}
        onDelete={(row) => {
          void (async () => {
            if (!window.confirm(`¿Eliminar el coeficiente del año ${row.year}?`)) return;
            const res = await fetch(`/api/revaluation-coefficients/${row.id}`, {
              method: "DELETE",
            });
            const data = await res.json();
            if (!res.ok) {
              window.alert(data.error || "No se pudo eliminar");
              return;
            }
            closeWindow(`coeficiente-revaluo-${row.id}`);
            void load();
          })();
        }}
      />
    </RecordsChrome>
  );
}

export default function CoeficientesRevaluoPage() {
  useLaunchModule(() => ({
    id: "coeficientes-revaluo-list",
    title: "Coeficientes de revalúo",
    kind: "list",
    content: <CoeficientesRevaluoWorkspace />,
  }));
  return null;
}
