"use client";

import { useEffect, useMemo, useState } from "react";
import { ModuleBackdrop } from "@/components/summa/module-backdrop";
import { useWindowManager } from "@/components/summa/window-manager";
import {
  RecordsChrome,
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
  MONTH_LABELS,
  QUOTE_CURRENCIES,
  currencyLabel,
  daysInMonth,
  periodLabel,
} from "@/lib/currencies";

type PeriodRow = {
  id: string;
  year: number;
  month: number;
  currency: string;
  filledDays: number;
  dayCount: number;
  updatedAt: string;
};

type DayRow = {
  day: number;
  buy: string;
  sell: string;
};

const columns: ColumnDef<PeriodRow>[] = [
  {
    key: "period",
    header: "Período",
    cell: (p) => periodLabel(p.year, p.month),
    sortValue: (p) => p.year * 100 + p.month,
    filterValue: (p) => periodLabel(p.year, p.month),
  },
  {
    key: "currency",
    header: "Moneda",
    cell: (p) => currencyLabel(p.currency),
    sortValue: (p) => p.currency,
    filterValue: (p) => currencyLabel(p.currency),
  },
  {
    key: "filled",
    header: "Días con cotización",
    cell: (p) => `${p.filledDays} / ${p.dayCount}`,
    sortValue: (p) => p.filledDays,
    filterValue: (p) => String(p.filledDays),
  },
];

function buildEmptyDays(year: number, month: number): DayRow[] {
  const n = daysInMonth(year, month);
  return Array.from({ length: n }, (_, i) => ({
    day: i + 1,
    buy: "",
    sell: "",
  }));
}

function QuoteEditor({
  companyId,
  initial,
  onSaved,
  onCancel,
}: {
  companyId: string;
  initial?: {
    id: string;
    year: number;
    month: number;
    currency: string;
    days: Array<{ day: number; buy: string | number | null; sell: string | number | null }>;
  } | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const now = new Date();
  const isExisting = Boolean(initial?.id);
  const [year, setYear] = useState(initial?.year || now.getFullYear());
  const [month, setMonth] = useState(initial?.month || now.getMonth() + 1);
  const [currency, setCurrency] = useState(initial?.currency || "USD");
  const [days, setDays] = useState<DayRow[]>(() => {
    if (initial?.days?.length) {
      const map = new Map(initial.days.map((d) => [d.day, d]));
      return buildEmptyDays(initial.year, initial.month).map((row) => {
        const found = map.get(row.day);
        return {
          day: row.day,
          buy: found?.buy != null && found.buy !== "" ? String(found.buy) : "",
          sell: found?.sell != null && found.sell !== "" ? String(found.sell) : "",
        };
      });
    }
    return buildEmptyDays(year, month);
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loadingDnit, setLoadingDnit] = useState(false);

  useEffect(() => {
    if (isExisting) return;
    setDays(buildEmptyDays(year, month));
  }, [year, month, isExisting]);

  function updateDay(day: number, patch: Partial<DayRow>) {
    setDays((prev) => prev.map((d) => (d.day === day ? { ...d, ...patch } : d)));
  }

  function formatRate(n: number | null | undefined) {
    if (n == null || Number.isNaN(n)) return "";
    return String(n);
  }

  async function loadFromDnit() {
    setLoadingDnit(true);
    setError(null);
    setNotice(null);
    const res = await fetch(
      `/api/exchange-rates/dnit?year=${year}&month=${month}&currency=${encodeURIComponent(currency)}&companyId=${encodeURIComponent(companyId)}&force=1`,
    );
    const data = await res.json();
    setLoadingDnit(false);
    if (!res.ok) {
      setError(data.error || "No se pudieron cargar cotizaciones de la DNIT");
      return;
    }
    const incoming = (data.result?.days || []) as Array<{
      day: number;
      buy: number | null;
      sell: number | null;
    }>;
    const map = new Map(incoming.map((d) => [d.day, d]));
    setDays((prev) =>
      prev.map((row) => {
        const found = map.get(row.day);
        if (!found) return row;
        return {
          ...row,
          buy: formatRate(found.buy),
          sell: formatRate(found.sell),
        };
      }),
    );
    setNotice(data.message || "Se cargaron las cotizaciones de DNIT disponibles.");
  }

  async function save() {
    setSaving(true);
    setError(null);

    if (!isExisting) {
      const createRes = await fetch("/api/exchange-rates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ companyId, year, month, currency }),
      });
      const createData = await createRes.json();
      if (!createRes.ok) {
        setSaving(false);
        setError(createData.error || "No se pudo crear la cotización");
        return;
      }
      const periodId = createData.period.id as string;
      const patchRes = await fetch(`/api/exchange-rates/${periodId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          days: days.map((d) => ({
            day: d.day,
            buy: d.buy === "" ? null : Number(d.buy),
            sell: d.sell === "" ? null : Number(d.sell),
          })),
        }),
      });
      const patchData = await patchRes.json();
      setSaving(false);
      if (!patchRes.ok) {
        setError(patchData.error || "No se pudieron guardar los días");
        return;
      }
      onSaved();
      return;
    }

    const res = await fetch(`/api/exchange-rates/${initial!.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        days: days.map((d) => ({
          day: d.day,
          buy: d.buy === "" ? null : Number(d.buy),
          sell: d.sell === "" ? null : Number(d.sell),
        })),
      }),
    });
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
      badge={`Cotizaciones - ${periodLabel(year, month)}`}
      onBack={onCancel}
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={saving || loadingDnit}
            onClick={() => void loadFromDnit()}
          >
            {loadingDnit ? "Consultando DNIT…" : "Cargar DNIT"}
          </Button>
          <Button
            type="button"
            disabled={saving || loadingDnit}
            className="bg-teal-700 text-white hover:bg-teal-600"
            onClick={() => void save()}
          >
            Guardar
          </Button>
          <Button type="button" variant="outline" disabled={saving || loadingDnit} onClick={onCancel}>
            Cancelar
          </Button>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden">
        {error && <p className="shrink-0 text-sm text-rose-600">{error}</p>}
        {notice && (
          <div className="flex shrink-0 items-start justify-between gap-3 rounded-xl border border-teal-700/20 bg-teal-50 px-3 py-2 text-sm text-teal-900">
            <div>
              <p className="font-medium">Aviso</p>
              <p>{notice}</p>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => setNotice(null)}>
              Ok
            </Button>
          </div>
        )}

        <div className="flex shrink-0 flex-wrap items-end gap-4 rounded-xl border border-black/10 bg-white p-3">
          <div>
            <Label>Año</Label>
            <Input
              className="mt-1 w-24"
              type="number"
              min={2000}
              max={2100}
              value={year}
              disabled={isExisting}
              onChange={(e) => setYear(Number(e.target.value) || year)}
            />
          </div>
          <div>
            <Label>Mes</Label>
            <select
              className="mt-1 h-8 w-40 rounded-lg border border-black/10 bg-white px-2 text-sm"
              value={month}
              disabled={isExisting}
              onChange={(e) => setMonth(Number(e.target.value))}
            >
              {MONTH_LABELS.map((label, i) => (
                <option key={label} value={i + 1}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label>Moneda</Label>
            <select
              className="mt-1 h-8 w-64 rounded-lg border border-black/10 bg-white px-2 text-sm"
              value={currency}
              disabled={isExisting}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {QUOTE_CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <p className="max-w-xs text-[11px] leading-snug text-black/45">
            Fuente oficial: portal DNIT. Completá el mes y moneda, luego usá «Cargar DNIT».
          </p>
        </div>

        <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-black/10 bg-white">
          <table className="w-full text-left text-[12px] leading-tight">
            <thead className="sticky top-0 z-[1] bg-[oklch(0.94_0.02_210)]">
              <tr>
                <th className="px-3 py-1.5 font-medium">Fecha</th>
                <th className="px-3 py-1.5 font-medium">Compra</th>
                <th className="px-3 py-1.5 font-medium">Venta</th>
              </tr>
            </thead>
            <tbody>
              {days.map((row) => {
                const dateLabel = `${String(row.day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
                return (
                  <tr key={row.day} className="border-t border-black/5">
                    <td className="px-3 py-1 font-mono text-[11px] text-black/70">
                      {dateLabel}
                    </td>
                    <td className="px-2 py-1">
                      <Input
                        className="h-7 w-36 font-mono text-[12px]"
                        inputMode="decimal"
                        value={row.buy}
                        onChange={(e) => updateDay(row.day, { buy: e.target.value })}
                      />
                    </td>
                    <td className="px-2 py-1">
                      <Input
                        className="h-7 w-36 font-mono text-[12px]"
                        inputMode="decimal"
                        value={row.sell}
                        onChange={(e) => updateDay(row.day, { sell: e.target.value })}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </RecordFormShell>
  );
}

function CotizacionesWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [periods, setPeriods] = useState<PeriodRow[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!companyId) return;
    setBusy(true);
    const res = await fetch(`/api/exchange-rates?companyId=${companyId}`);
    const data = await res.json();
    setPeriods(data.periods || []);
    setBusy(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  function openNew() {
    if (!companyId) return;
    openWindow({
      id: "cotizacion-nueva",
      title: "Nueva cotización",
      kind: "form",
      content: (
        <QuoteEditor
          companyId={companyId}
          onCancel={() => closeWindow("cotizacion-nueva")}
          onSaved={() => {
            closeWindow("cotizacion-nueva");
            void load();
          }}
        />
      ),
    });
  }

  async function openEdit(row: PeriodRow) {
    if (!companyId) return;
    const res = await fetch(`/api/exchange-rates/${row.id}`);
    const data = await res.json();
    if (!res.ok) {
      window.alert(data.error || "No se pudo abrir");
      return;
    }
    openWindow({
      id: `cotizacion-${row.id}`,
      title: `Cotizaciones - ${periodLabel(row.year, row.month)}`,
      kind: "form",
      content: (
        <QuoteEditor
          companyId={companyId}
          initial={data.period}
          onCancel={() => closeWindow(`cotizacion-${row.id}`)}
          onSaved={() => {
            closeWindow(`cotizacion-${row.id}`);
            void load();
          }}
        />
      ),
    });
  }

  const q = filter.toLowerCase();
  const visible = useMemo(
    () =>
      periods.filter(
        (p) =>
          !q ||
          periodLabel(p.year, p.month).includes(filter) ||
          currencyLabel(p.currency).toLowerCase().includes(q) ||
          p.currency.toLowerCase().includes(q),
      ),
    [periods, filter, q],
  );

  if (loading || busy) {
    return <div className="p-8 text-sm text-black/50">Cargando cotizaciones…</div>;
  }
  if (!companyId) {
    return <div className="p-8 text-sm text-black/50">Activá una empresa primero.</div>;
  }

  return (
    <RecordsChrome
      title="Cotizaciones"
      onNew={openNew}
      newLabel="+ Nuevo"
      toolbar={
        <RecordsSearch placeholder="Período o moneda…" onSearch={setFilter} />
      }
    >
      <p className="mb-3 text-sm text-black/50">
        Cotización diaria de compra y venta por mes y moneda (empresa activa).
      </p>
      <RecordsTable
        columns={columns}
        rows={visible}
        onView={(row) => void openEdit(row)}
        canDelete={() => true}
        onDelete={(row) => {
          void (async () => {
            if (
              !window.confirm(
                `¿Eliminar cotización ${periodLabel(row.year, row.month)} · ${row.currency}?`,
              )
            ) {
              return;
            }
            const res = await fetch(`/api/exchange-rates/${row.id}`, {
              method: "DELETE",
            });
            const data = await res.json();
            if (!res.ok) {
              window.alert(data.error || "No se pudo eliminar");
              return;
            }
            closeWindow(`cotizacion-${row.id}`);
            void load();
          })();
        }}
      />
    </RecordsChrome>
  );
}

export default function CotizacionesPage() {
  const { openWindow } = useWindowManager();

  useEffect(() => {
    openWindow({
      id: "cotizaciones-list",
      title: "Cotizaciones",
      kind: "list",
      content: <CotizacionesWorkspace />,
    });
  }, [openWindow]);

  return <ModuleBackdrop title="Cotizaciones" />;
}
