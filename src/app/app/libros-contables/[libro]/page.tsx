"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useParams } from "next/navigation";
import { CalendarDays, FileSpreadsheet, Filter, Printer, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/summa/searchable-select";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useActiveCompany } from "@/hooks/use-active-company";
import { COMPANY_ACTIVITIES } from "@/lib/company-activities";
import { DOCUMENT_TYPES, LEDGER_MODES, type AccountingBook } from "@/lib/accounting-book-options";

const selectStyle = "h-8 w-full rounded-md border border-sky-900/25 bg-white/80 px-2 text-xs";
const titles = { diario: "Libro Diario", mayor: "Libro Mayor" };
type Options = {
  activity: string | null;
  parties: { id: string; name: string; document: string }[];
  accounts: { id: string; code: string; name: string; type: string }[];
  branches: { number: string; description: string }[];
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid min-w-0 gap-1 text-[11px] text-slate-700">{label}{children}</label>;
}

function Panel({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-lg border border-sky-900/20 bg-gradient-to-br from-white/80 to-sky-100 p-3">
      <h2 className="mb-3 flex items-center gap-2 border-b border-sky-900/10 pb-2 text-xs font-semibold text-sky-950">
        {icon}{title}
      </h2>
      {children}
    </section>
  );
}

function BookWorkspace({ kind }: { kind: AccountingBook }) {
  const { companyId, loading } = useActiveCompany();
  const year = new Date().getFullYear();
  const [from, setFrom] = useState(`${year}-01-01`);
  const [to, setTo] = useState(`${year}-12-31`);
  const [party, setParty] = useState("");
  const [branch, setBranch] = useState("");
  const [type, setType] = useState("TODOS");
  const [activity, setActivity] = useState("");
  const [account, setAccount] = useState("");
  const [parentCode, setParentCode] = useState("");
  const [mode, setMode] = useState("detalle");
  const [includeClosing, setIncludeClosing] = useState(true);
  const [initial, setInitial] = useState("1");
  const [group, setGroup] = useState("asiento");
  const [order, setOrder] = useState("fecha");
  const [description, setDescription] = useState("operacion");
  const [encabezado, setEncabezado] = useState("MOSTRAR_TODO");
  const [paginas, setPaginas] = useState("pages");
  const [options, setOptions] = useState<Options>();
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!companyId) return;
    const abort = new AbortController();
    const params = new URLSearchParams({ companyId, libro: kind, format: "opciones" });
    setOptions(undefined);
    setParty("");
    setBranch("");
    setAccount("");
    setParentCode("");
    fetch(`/api/accounting-books?${params}`, { signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("No se pudieron cargar los filtros.");
        const data: Options = await response.json();
        setOptions(data);
        setActivity(data.activity ?? "");
      })
      .catch((cause) => {
        if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "No se pudieron cargar los filtros.");
      });
    return () => abort.abort();
  }, [companyId, kind]);

  const ready = Boolean(companyId && options && from && to && from <= to && (kind === "mayor" || Number(initial) >= 1));
  function url(format: "pdf" | "xlsx") {
    const params = new URLSearchParams({
      companyId: companyId ?? "", libro: kind, format, from, to, party, branch, type, activity, account,
      parentCode, mode, includeClosing: includeClosing ? "si" : "no", initial: kind === "diario" ? initial : "1",
      group, order, description, encabezado, paginas,
    });
    return `/api/accounting-books?${params}`;
  }

  async function exportBook() {
    setExporting(true);
    setError("");
    try {
      const response = await fetch(url("xlsx"));
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "No se pudo exportar el libro.");
      }
      const target = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = target;
      link.download = `libro-${kind}.xlsx`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(target), 1000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo exportar el libro.");
    } finally {
      setExporting(false);
    }
  }

  if (loading) return <p className="p-4 text-sm">Cargando…</p>;
  if (!companyId) return <p className="p-4 text-sm">Elegí una empresa primero.</p>;
  const accountOptions = (options?.accounts ?? []).filter(({ type, code }) =>
    type === "IMPUTABLE" && (!parentCode || code.startsWith(`${parentCode}.`)));

  return (
    <div className="flex h-full flex-col gap-3 overflow-auto bg-sky-50 p-3 text-xs">
      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Período y documentos" icon={<CalendarDays className="size-4" />}>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Fecha inicial"><Input type="date" className="h-8" value={from}
              onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="Fecha final"><Input type="date" className="h-8" value={to}
              onChange={(e) => setTo(e.target.value)} /></Field>
            <div className="col-span-2">
              <Field label="Cliente / Proveedor">
                <SearchableSelect value={party} onChange={setParty} allowEmpty={false} options={[
                  { value: "", label: "TODOS" },
                  ...(options?.parties ?? []).map((p) => ({ value: p.id, label: `${p.name} · ${p.document}` })),
                ]} />
              </Field>
            </div>
            <Field label="Sucursal">
              <select className={selectStyle} value={branch} onChange={(e) => setBranch(e.target.value)}>
                <option value="">TODAS</option>
                {options?.branches.map((b) => <option key={b.number} value={b.number}>{b.number} · {b.description}</option>)}
              </select>
            </Field>
            <Field label="Tipo de Doc.">
              <SearchableSelect value={type} onChange={setType} allowEmpty={false} options={[...DOCUMENT_TYPES]} />
            </Field>
          </div>
        </Panel>
        <Panel title={kind === "diario" ? "Clasificación de los asientos" : "Cuentas y actividad"} icon={<Filter className="size-4" />}>
          <div className="grid grid-cols-2 gap-2">
            {kind === "mayor" && <>
              <Field label="Cuenta mayorizadora">
                <SearchableSelect value={parentCode} allowEmpty={false}
                  onChange={(value) => { setParentCode(value); setAccount(""); }} options={[
                    { value: "", label: "TODAS" },
                    ...(options?.accounts ?? []).filter((a) => a.type === "MAYORIZADOR")
                      .map((a) => ({ value: a.code, label: `${a.code} · ${a.name}` })),
                  ]} />
              </Field>
              <Field label="Cuenta">
                <SearchableSelect value={account} onChange={setAccount} allowEmpty={false} options={[
                  { value: "", label: "TODAS" },
                  ...accountOptions.map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` })),
                ]} />
              </Field>
            </>}
            <Field label="Actividad">
              <select className={selectStyle} value={activity} onChange={(e) => setActivity(e.target.value)}>
                <option value="">TODAS</option>
                {Array.from(new Set([...COMPANY_ACTIVITIES, ...(options?.activity ? [options.activity] : [])]))
                  .map((value) => <option key={value}>{value}</option>)}
              </select>
            </Field>
            {kind === "mayor" ? (
              <Field label="Tipo"><SearchableSelect value={mode} onChange={setMode}
                options={[...LEDGER_MODES]} allowEmpty={false} /></Field>
            ) : <>
              <Field label="Asiento inicial"><Input type="number" min={1} max={9999999} className="h-8"
                value={initial} onChange={(e) => setInitial(e.target.value)} /></Field>
              <Field label="Agrupado por">
                <select className={selectStyle} value={group} onChange={(e) => setGroup(e.target.value)}>
                  <option value="asiento">ASIENTO</option><option value="fecha">FECHA</option>
                </select>
              </Field>
            </>}
          </div>
        </Panel>
      </div>

      <Panel title="Presentación del informe" icon={<SlidersHorizontal className="size-4" />}>
        <div className="flex flex-wrap items-end gap-3">
          {kind === "diario" ? (
            <Field label="Ordenado por">
              <select className={selectStyle} value={order} onChange={(e) => setOrder(e.target.value)}>
                <option value="fecha">FECHA DEL DOCUMENTO</option><option value="asiento">NÚMERO DE ASIENTO</option>
              </select>
            </Field>
          ) : (
            <Field label="Descripción">
              <select className={selectStyle} value={description} onChange={(e) => setDescription(e.target.value)}>
                <option value="operacion">OPERACIÓN Y NÚMERO DOCUMENTO</option>
                <option value="asiento">DESCRIPCIÓN DEL ASIENTO</option>
              </select>
            </Field>
          )}
          <Field label="Encabezado">
            <select className={selectStyle} value={encabezado} onChange={(e) => setEncabezado(e.target.value)}>
              <option value="MOSTRAR_TODO">MOSTRAR TODO</option>
              <option value="SOLO_IDENTIFICACION">SOLO IDENTIFICACIÓN</option>
              <option value="SIN_ENCABEZADO">SIN ENCABEZADO</option>
            </select>
          </Field>
          {kind === "mayor" && (
            <label className="flex h-8 items-center gap-2">
              <input type="checkbox" checked={includeClosing} onChange={(e) => setIncludeClosing(e.target.checked)} />
              Incluir asientos de cierre del ejercicio
            </label>
          )}
          <Field label="Nº de página">
            <select className={selectStyle} value={paginas} onChange={(e) => setPaginas(e.target.value)}>
              <option value="pages">#/#</option><option value="number">#</option><option value="hide">No mostrar</option>
            </select>
          </Field>
        </div>
      </Panel>

      {error && <p role="alert" className="text-rose-700">{error}</p>}
      <div className="flex justify-center gap-2">
        <Button disabled={!ready || exporting} onClick={() => window.open(url("pdf"), "_blank", "noopener")}>
          <Printer className="mr-1 size-4" aria-hidden="true" /> Imprimir
        </Button>
        <Button className="bg-emerald-700 hover:bg-emerald-800" disabled={!ready || exporting} onClick={() => void exportBook()}>
          <FileSpreadsheet className="mr-1 size-4" aria-hidden="true" /> Exportar XLS
        </Button>
      </div>
    </div>
  );
}

export default function AccountingBookPage() {
  const { libro } = useParams<{ libro: AccountingBook }>();
  useLaunchModule(() => ({
    id: `libro-${libro}`, title: titles[libro], kind: "report", content: <BookWorkspace kind={libro} />,
  }), libro === "diario" || libro === "mayor");
  return null;
}
