"use client";

import { Printer } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useActiveCompany } from "@/hooks/use-active-company";
import type { buildFinancialStatements, FiscalPeriod } from "@/lib/financial-statements";
import { equityColumns } from "@/lib/equity-statement";
import { inventoryNoteField, maxNoteLength, noteFields, type FinancialNotes, type NoteKey } from "@/lib/financial-notes";
import { inventoryBookRows } from "@/lib/inventory-book";
import { inventoryStockTotals, type InventoryStockFile } from "@/lib/inventory-stock";

type Payload = ReturnType<typeof buildFinancialStatements> & {
  periods: { current: FiscalPeriod; previous: FiscalPeriod };
  notes: FinancialNotes;
  stock: InventoryStockFile | null;
};

const tabs = [
  ["trial", "Balance de comprobación"],
  ["balance", "Balance general"],
  ["results", "Estado de resultados"],
  ["cashAux", "Hoja auxiliar de flujo"],
  ["cashFlow", "Estado de flujo de efectivo"],
  ["equity", "Cambios del patrimonio neto"],
  ["notes", "Notas a los estados financieros"],
  ["reconciliation", "Conciliación"],
  ["inventory", "Libro Inventario"],
] as const;

const amount = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 2 });

function StatementsWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [tab, setTab] = useState<(typeof tabs)[number][0]>("balance");
  const [result, setResult] = useState<{ companyId: string; data: Payload } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<FinancialNotes>({});
  const [noteStatus, setNoteStatus] = useState("");
  const [stockFile, setStockFile] = useState<{ file: File; cutoff: string; companyId: string } | null>(null);
  const [stockStatus, setStockStatus] = useState("");
  const report = result?.companyId === companyId ? result?.data : undefined;
  const notesPeriodLoaded = report?.periods.current.from === from && report?.periods.current.to === to;
  const notesDirty = notesPeriodLoaded && [...noteFields, inventoryNoteField].some(([key]) => (draft[key] ?? "") !== (report.notes[key] ?? ""));
  const stockDraft = stockFile?.cutoff === to && stockFile?.companyId === companyId ? stockFile.file : null;
  const stockEndpoint = `/api/inventory-stock?companyId=${encodeURIComponent(companyId ?? "")}`;

  async function importStock() {
    if (!companyId || !report || !notesPeriodLoaded || !stockDraft) return;
    setBusy(true);
    setError("");
    setStockStatus("");
    try {
      const form = new FormData();
      form.append("file", stockDraft);
      const response = await fetch(`${stockEndpoint}&cutoff=${encodeURIComponent(to)}`, { method: "POST", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo importar la planilla.");
      setResult({ companyId, data: { ...report, stock: data } });
      setStockFile(null);
      setStockStatus("Planilla guardada.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo importar la planilla.");
    } finally { setBusy(false); }
  }

  function editNote(key: NoteKey, value: string) {
    setDraft((sections) => ({ ...sections, [key]: value }));
    setNoteStatus("");
  }

  async function saveNotes() {
    if (!companyId || !report || !notesPeriodLoaded) return;
    setBusy(true);
    setError("");
    setNoteStatus("");
    try {
      const sections = Object.fromEntries(Object.entries(draft).filter(([key, value]) =>
        value !== report.notes[key as NoteKey]));
      const response = await fetch("/api/financial-statements", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, desde: from, hasta: to, sections }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "No se pudieron guardar las notas.");
      const saved = { entity: report.notes.entity, ...payload.notes };
      setResult({ companyId, data: { ...report, notes: saved } });
      setDraft(saved);
      setNoteStatus(tab === "inventory" ? "Detalle de inventario guardado." : "Notas guardadas.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudieron guardar las notas.");
    } finally {
      setBusy(false);
    }
  }

  function printReport() {
    if (!companyId || !from || !to) return;
    const params = new URLSearchParams({ companyId, desde: from, hasta: to, format: "pdf", report: tab });
    window.open(`/api/financial-statements?${params}`, "_blank", "noopener");
  }

  async function run(exporting: boolean) {
    if (!companyId) return;
    setBusy(true);
    setError("");
    const params = new URLSearchParams({ companyId, desde: from, hasta: to });
    if (exporting) params.set("format", "xlsx");
    try {
      const response = await fetch(`/api/financial-statements?${params}`);
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        throw new Error(problem.error || "No se pudo generar el informe.");
      }
      if (!exporting) {
        const data: Payload = await response.json();
        setResult({ companyId, data });
        setDraft(data.notes);
        setNoteStatus("");
        setStockStatus("");
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "estados-financieros.xlsx";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo generar el informe.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="p-6 text-sm">Cargando…</div>;
  if (!companyId) return <div className="p-6 text-sm">Elegí una empresa primero.</div>;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto bg-slate-50 p-4 text-sm">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-white p-3">
        <label className="grid gap-1">Desde
          <Input type="date" value={from} disabled={busy || notesDirty} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="grid gap-1">Hasta
          <Input type="date" value={to} disabled={busy || notesDirty} onChange={(event) => setTo(event.target.value)} />
        </label>
        <Button disabled={busy || notesDirty || !from || !to} onClick={() => void run(false)}>Consultar</Button>
        <Button variant="outline" disabled={busy || !from || !to || ((tab === "notes" || tab === "inventory") && (!notesPeriodLoaded || notesDirty)) ||
          (tab === "reconciliation" && !notesPeriodLoaded)} onClick={printReport}>
          <Printer className="mr-1.5 size-4" aria-hidden="true" /> Imprimir PDF
        </Button>
        <Button variant="outline" disabled={busy || notesDirty || !from || !to} onClick={() => void run(true)}>Exportar XLS</Button>
      </div>
      {error && <p role="alert" className="text-rose-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {tabs.map(([id, label]) => (
          <Button key={id} variant={tab === id ? "default" : "outline"} aria-pressed={tab === id}
            onClick={() => setTab(id)}>{label}</Button>
        ))}
      </div>
      {tab === "notes" && !notesPeriodLoaded && <p>Consultá el período para editar sus notas.</p>}
      {tab === "inventory" && (
        <a className="self-start text-sm font-medium text-sky-800 underline" href={`${stockEndpoint}&template=1`}>
          Descargar plantilla XLSX
        </a>
      )}
      {tab === "inventory" && !notesPeriodLoaded && <p>Consultá el ejercicio para ver el Libro Inventario.</p>}
      {tab === "inventory" && report && notesPeriodLoaded && (
        <section className="space-y-3 rounded-lg border bg-white p-3">
          {!report.checks.current.closed && <p className="text-sm text-amber-800">Ejercicio sin cierre contabilizado.</p>}
          <div className="space-y-2 rounded-md border border-slate-200 p-3">
            <p className="font-medium">Planilla de mercaderías al cierre</p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-xs">Planilla completada
                <Input type="file" accept=".xlsx" key={`${companyId}:${to}:${report.stock?.id ?? ""}`} disabled={busy}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    setStockFile(file ? { file, cutoff: to, companyId } : null);
                    setStockStatus("");
                  }} />
              </label>
              <Button disabled={busy || !stockDraft} onClick={() => void importStock()}>
                {report.stock ? "Importar nueva versión" : "Importar planilla"}
              </Button>
              <span role="status">{stockStatus}</span>
            </div>
            {report.stock ? <>
              <a className="block text-sm text-sky-800 underline" href={`${stockEndpoint}&id=${encodeURIComponent(report.stock.id)}`}>
                Descargar original · {report.stock.filename}
              </a>
              <p className="text-xs text-slate-700">{report.stock.rows.length} artículos. El detalle completo se incluye en PDF y Excel.</p>
              <dl className="grid gap-2 sm:grid-cols-3">
                {inventoryStockTotals(report.stock, report.trial).map(({ label, value }) => (
                  <div className="rounded-md bg-slate-50 p-2" key={label}>
                    <dt className="text-xs text-slate-700">{label}</dt>
                    <dd className="font-medium tabular-nums">Gs. {amount.format(value)}</dd>
                  </div>
                ))}
              </dl>
            </> : <p className="text-xs text-slate-700">Sin planilla importada para este cierre.</p>}
          </div>
          <label className="grid gap-1">
            <span className="font-medium">{inventoryNoteField[1]}</span>
            <span className="text-xs text-slate-600">Cargá el detalle de existencias al corte o identificá el registro donde consta. Si no hay existencias, podés dejar constancia aquí.</span>
            <textarea className="min-h-24 rounded-md border p-2" value={draft.inventory ?? ""}
              disabled={busy} maxLength={maxNoteLength} onChange={(event) => editNote("inventory", event.target.value)} />
          </label>
          <div className="flex items-center gap-2">
            <Button disabled={busy || !notesDirty} onClick={() => void saveNotes()}>Guardar detalle</Button>
            <Button variant="outline" disabled={busy || !notesDirty} onClick={() => { setDraft(report.notes); setNoteStatus(""); }}>Descartar cambios</Button>
            <span role="status">{notesDirty ? "Cambios sin guardar." : noteStatus}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-sky-100 text-left">
                <tr><th className="p-2">Código</th><th className="p-2">Concepto</th>
                  <th className="p-2 text-right">Al inicio (Gs.)</th><th className="p-2 text-right">Al cierre (Gs.)</th></tr>
              </thead>
              <tbody>
                {inventoryBookRows(report, report.notes.inventory || report.stock?.filename).map((row, index) => row.section ? (
                  <tr key={index} className="border-t bg-sky-50"><th colSpan={4} scope="rowgroup" className="p-2 text-left">{row.label}</th></tr>
                ) : (
                  <tr key={index} className="border-t">
                    <td className="p-2">{row.code}</td><td className="p-2">{row.label}</td>
                    <td className="p-2 text-right tabular-nums">{row.opening === null ? "" : amount.format(row.opening)}</td>
                    <td className="p-2 text-right tabular-nums">{row.closing === null ? "" : amount.format(row.closing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {tab === "reconciliation" && !notesPeriodLoaded && <p>Consultá el período para ver la conciliación.</p>}
      {tab === "reconciliation" && report && notesPeriodLoaded && (
        <section className="space-y-3 overflow-auto rounded-lg border bg-white p-3">
          <table className="w-full border-collapse text-xs">
            <thead className="bg-sky-100 text-left">
              <tr>
                <th className="p-2">Control contable</th>
                <th className="p-2 text-right">{report.periods.current.to.slice(0, 4)}</th>
                <th className="p-2 text-right">{report.periods.previous.to.slice(0, 4)}</th>
              </tr>
            </thead>
            <tbody>
              {report.reconciliation.current.controls.map(({ label, amount: current }, index) => (
                <tr key={label} className="border-t">
                  <td className="p-2">{label}</td>
                  {[current, report.reconciliation.previous.controls[index].amount].map((value, col) => (
                    <td key={col} className={`p-2 text-right tabular-nums ${value !== 0 && label.startsWith("Diferencia") ? "font-semibold text-red-700" : ""}`}>
                      {amount.format(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {(["current", "previous"] as const).map((key) => (
            <div key={key} className="overflow-x-auto">
              <h3 className="mb-1 font-semibold">Cuentas excluidas · {report.periods[key].from} a {report.periods[key].to}</h3>
              {report.reconciliation[key].excluded.length === 0 ? <p>Sin cuentas excluidas con saldo o movimiento neto.</p> : (
                <table className="w-full border-collapse whitespace-nowrap text-xs">
                  <thead className="bg-sky-100 text-left">
                    <tr>{["Código", "Cuenta", "Motivo", "Saldo inicial", "Debe", "Haber", "Saldo final", "Importe excluido"]
                      .map((label, index) => <th className={index >= 3 ? "p-2 text-right" : "p-2"} key={label}>{label}</th>)}</tr>
                  </thead>
                  <tbody>
                    {report.reconciliation[key].excluded.map((row) => (
                      <tr key={row.code} className="border-t">
                        <td className="p-2">{row.code}</td><td className="p-2">{row.name}</td><td className="p-2">{row.reason}</td>
                        {[row.opening, row.debit, row.credit, row.closing, row.excludedAmount].map((value, index) =>
                          <td key={index} className="p-2 text-right tabular-nums">{amount.format(value)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ))}
        </section>
      )}
      {tab === "notes" && report && notesPeriodLoaded && (
        <div className="space-y-4">
          <section className="overflow-auto rounded-lg border bg-white">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-sky-100">
                <tr>
                  <th className="p-2 text-left">Referencias contables (Gs.)</th>
                  <th className="p-2 text-right">{report.periods.current.to.slice(0, 4)}</th>
                  <th className="p-2 text-right">{report.periods.previous.to.slice(0, 4)}</th>
                </tr>
              </thead>
              <tbody>
                {report.notesAmounts.current.map(({ label, value }, index) => (
                  <tr key={label} className="border-t">
                    <td className="p-2">{label}</td>
                    {[value, report.notesAmounts.previous[index].value].map((number, column) => (
                      <td key={column} className={`p-2 text-right tabular-nums ${number < 0 ? "text-red-600" : ""}`}>{amount.format(number)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className="grid gap-3 rounded-lg border bg-white p-3 sm:grid-cols-2">
            {noteFields.map(([key, label, help]) => (
              <label key={key} className="grid content-start gap-1">
                <span className="font-medium">{label}</span>
                <span className="text-xs text-slate-600">{help}</span>
                <textarea className="min-h-24 rounded-md border bg-white p-2" value={draft[key] ?? ""}
                  maxLength={maxNoteLength} disabled={busy} onChange={(event) => editNote(key, event.target.value)} />
              </label>
            ))}
            <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
              <Button disabled={busy || !notesDirty} onClick={() => void saveNotes()}>Guardar notas</Button>
              <Button variant="outline" disabled={busy || !notesDirty} onClick={() => { setDraft(report.notes); setNoteStatus(""); }}>
                Descartar cambios
              </Button>
              <span role="status">{notesDirty ? "Cambios sin guardar." : noteStatus}</span>
            </div>
          </section>
        </div>
      )}
      {report && tab !== "notes" && tab !== "reconciliation" && tab !== "inventory" && (
        <>
          <div className="grid gap-1">
            {(["current", "previous"] as const).map((key) => {
              const period = report.periods[key];
              const check = report.checks[key];
              return (
                <p key={key} className="text-xs text-slate-700">
                  {period.from} a {period.to} · {check.closed ? "Cierre registrado" : "Sin cierre contabilizado"}
                  {check.difference !== 0 && ` · Diferencia del Balance: ${amount.format(check.difference)}`}
                  {(tab === "cashAux" || tab === "cashFlow") &&
                    ` · Diferencia de efectivo con Balance General: ${amount.format(report.cashChecks[key])}`}
                  {(tab === "cashAux" || tab === "cashFlow") && report.cashExchangeReview[key] > 0 &&
                    ` · Asientos de revalúo por revisar: ${report.cashExchangeReview[key]}`}
                  {check.unmapped.length > 0 && ` · Cuentas sin rubro: ${check.unmapped.join(", ")}`}
                </p>
              );
            })}
          </div>
          {(tab === "cashAux" || tab === "cashFlow") && (
            <p className="text-xs text-slate-700">
              Los ajustes de Caja y Bancos se toman del registro contabilizado en Movimientos → Revalúo de moneda extranjera.
            </p>
          )}
          <div className="min-h-0 overflow-auto rounded-lg border bg-white">
            <table className="w-full border-collapse text-xs">
              {tab === "equity" ? <>
                <thead className="sticky top-0 bg-sky-100 text-left">
                  <tr>
                    <th className="p-2">Concepto</th>
                    {equityColumns.map((heading) => <th className="p-2 text-right" key={heading}>{heading}</th>)}
                  </tr>
                </thead>
                {(["previous", "current"] as const).map((key) => (
                  <tbody key={key}>
                    <tr className="bg-sky-50 font-semibold">
                      <th colSpan={8} className="p-2 text-left">
                        {report.periods[key].from} a {report.periods[key].to}
                      </th>
                    </tr>
                    {report.equity[key].map((row) => (
                      <tr key={row.code} className={row.code === "closing" ? "border-t font-semibold" : "border-t border-slate-100"}>
                        <td className="p-2">{row.name}</td>
                        {row.values.map((value, index) => (
                          <td key={index} className={`whitespace-nowrap p-2 text-right tabular-nums ${value < 0 ? "text-red-600" : ""}`}>
                            {row.code === "check" && index < 6 ? "" : amount.format(value)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                ))}
              </> : <>
              <thead className="sticky top-0 bg-sky-100 text-left">
                <tr>
                  <th className="p-2">Código</th><th className="p-2">Cuenta o rubro</th>
                  {(tab === "trial"
                    ? ["Saldo inicial", "Debe", "Haber", "Saldo final"]
                    : [report.periods.current.to.slice(0, 4), report.periods.previous.to.slice(0, 4)]
                  ).map((heading) => <th className="p-2 text-right" key={heading}>{heading}</th>)}
                </tr>
              </thead>
              <tbody>
                {report[tab].map((row) => (
                  <tr key={row.code} className="border-t border-slate-100 even:bg-slate-50">
                    <td className="p-2 tabular-nums">{tab === "cashAux" || tab === "cashFlow" ? "" : row.code}</td><td className="p-2">{row.name}</td>
                    {("opening" in row ? [row.opening, row.debit, row.credit, row.closing] : [row.current, row.previous])
                      .map((value, index) => <td className="whitespace-nowrap p-2 text-right tabular-nums"
                        key={index}>{amount.format(value)}</td>)}
                  </tr>
                ))}
              </tbody>
              </>}
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export default function FinancialStatementsPage() {
  useLaunchModule(() => ({
    id: "estados-financieros",
    title: "Estados financieros",
    kind: "report",
    content: <StatementsWorkspace />,
  }));
  return null;
}
