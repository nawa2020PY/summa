"use client";

import { useEffect, useState } from "react";
import { CalendarDays, FileSpreadsheet, Filter, Printer, Search, SlidersHorizontal } from "lucide-react";
import { SearchableSelect } from "@/components/summa/searchable-select";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActiveCompany } from "@/hooks/use-active-company";
import { COMPANY_ACTIVITIES } from "@/lib/company-activities";
import { FORM_145_OPTIONS, PURCHASE_STAMP_TYPES } from "@/lib/purchases";
import { SALE_TYPES } from "@/lib/sales";

type Party = { id: string; name: string; document: string; kind: string };
type Point = { code: string; name: string };
type Establishment = { number: string; description: string; points?: Point[] };

const selectClass =
  "h-7 w-full rounded-md border border-sky-900/25 bg-white/75 px-1.5 text-[12px]";

const SALE_DOC_TYPES = [
  { value: "TODOS", label: "TODOS" },
  { value: "FACTURA", label: "FACTURAS DE VENTA" },
  { value: "NOTA_CREDITO", label: "NOTAS DE CRÉDITO COMPRA" },
];

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-0.5 text-[11px] text-black/60">
      {label}
      {children}
    </label>
  );
}

function LibroIvaVentasWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [cliente, setCliente] = useState("");
  const [partyId, setPartyId] = useState("");
  const [sucursal, setSucursal] = useState("TODAS");
  const [tipoDoc, setTipoDoc] = useState("TODOS");
  const [puntoEmision, setPuntoEmision] = useState("TODOS");
  const [actividad, setActividad] = useState("TODAS");
  const [tipoOperacion, setTipoOperacion] = useState("TODAS");
  const [declaracion, setDeclaracion] = useState("TODAS");
  const [tipoComprobante, setTipoComprobante] = useState("TODOS");
  const [condicion, setCondicion] = useState("TODAS");
  const [orden, setOrden] = useState("FECHA");
  const [encabezado, setEncabezado] = useState("MOSTRAR_TODO");
  const [moneda, setMoneda] = useState("FISCAL");
  const [pageMode, setPageMode] = useState<"pages" | "number" | "hide">("pages");
  const [parties, setParties] = useState<Party[]>([]);
  const [establishments, setEstablishments] = useState<Establishment[]>([]);
  const [finderOpen, setFinderOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!companyId) return;
    void Promise.all([
      fetch(`/api/parties?companyId=${companyId}&reference=1`).then((res) => res.json()),
      fetch(`/api/companies/${companyId}`).then((res) => res.json()),
    ]).then(([partyData, companyData]) => {
      setParties(partyData.parties || []);
      setActividad(companyData.company?.activity || "TODAS");
      setEstablishments(companyData.company?.establishments || []);
    });
  }, [companyId]);

  function query() {
    const params = new URLSearchParams({
      companyId: companyId || "",
      desde,
      hasta,
      partyId,
      cliente: partyId ? "" : cliente,
      sucursal,
      tipoDoc,
      puntoEmision,
      actividad,
      tipoOperacion,
      declaracion,
      tipoComprobante,
      condicion,
      orden,
      moneda,
    });
    return params.toString();
  }

  async function printReport() {
    if (!companyId) return;
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams(query());
      params.set("format", "pdf");
      params.set("encabezado", encabezado);
      params.set("paginas", pageMode);
      const res = await fetch(`/api/vat-book/ventas?${params}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "No se pudo imprimir.");
      }
      const blob = new Blob([await res.arrayBuffer()], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      setPreview((current) => {
        if (current) URL.revokeObjectURL(current);
        return url;
      });
      window.open(url, "_blank");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo imprimir.");
    } finally {
      setBusy(false);
    }
  }

  async function exportXls() {
    if (!companyId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/vat-book/ventas?${query()}&format=xlsx`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "No se pudo exportar.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "libro-ventas.xlsx";
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo exportar.");
    } finally {
      setBusy(false);
    }
  }

  const customers = parties.filter((party) => {
    if (tipoDoc === "FACTURA" && party.kind === "SUPPLIER") return false;
    if (tipoDoc === "NOTA_CREDITO" && party.kind === "CUSTOMER") return false;
    const queryText = cliente.trim().toLowerCase();
    if (!queryText) return true;
    return `${party.name} ${party.document}`.toLowerCase().includes(queryText);
  });

  const points = establishments.flatMap((item) =>
    (item.points || []).map((point) => ({
      key: `${item.number}-${point.code}`,
      code: point.code,
      label: `${item.number}-${point.code} · ${point.name}`,
    })),
  );
  const uniquePoints = [...new Map(points.map((point) => [point.code, point])).values()];

  if (loading) return <div className="p-6 text-sm text-black/50">Cargando…</div>;
  if (!companyId) {
    return <div className="p-6 text-sm text-black/50">Elegí una empresa primero.</div>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto bg-[oklch(0.97_0.01_230)] p-3">
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-lg border border-sky-900/20 bg-gradient-to-br from-white/80 to-sky-100 p-3">
          <h2 className="mb-2 flex items-center gap-2 border-b border-sky-900/10 pb-2 text-[13px] font-semibold text-teal-900"><CalendarDays className="size-3.5" aria-hidden="true" />Período y documentos</h2>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Fecha Inicial">
              <Input type="date" className="h-7 text-[12px]" value={desde} onChange={(e) => setDesde(e.target.value)} />
            </Field>
            <Field label="Fecha Final">
              <Input type="date" className="h-7 text-[12px]" value={hasta} onChange={(e) => setHasta(e.target.value)} />
            </Field>
          </div>
          <div className="mt-2">
            <Field label="Cliente">
              <div className="flex gap-1">
                <Input
                  className="h-7 text-[12px]"
                  value={cliente}
                  onChange={(e) => {
                    setCliente(e.target.value);
                    setPartyId("");
                  }}
                />
                <button
                  type="button"
                  aria-label="Buscar cliente"
                  className="flex h-7 w-7 items-center justify-center rounded-md border border-black/10 bg-white"
                  onClick={() => setFinderOpen((open) => !open)}
                >
                  <Search className="h-3.5 w-3.5" />
                </button>
              </div>
            </Field>
            {finderOpen && (
              <div className="mt-1 max-h-36 overflow-auto rounded-md border border-black/10 bg-white">
                {customers.length === 0 ? (
                  <p className="px-2 py-1 text-[12px] text-black/45">Sin clientes</p>
                ) : (
                  customers.map((party) => (
                    <button
                      key={party.id}
                      type="button"
                      className="block w-full px-2 py-1 text-left text-[12px] hover:bg-teal-50"
                      onClick={() => {
                        setPartyId(party.id);
                        setCliente(`${party.name} (${party.document})`);
                        setFinderOpen(false);
                      }}
                    >
                      {party.name} · {party.document}
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Field label="Sucursal">
              <select className={selectClass} value={sucursal} onChange={(e) => setSucursal(e.target.value)}>
                <option value="TODAS">TODAS</option>
                {establishments.map((item) => (
                  <option key={item.number} value={item.number}>
                    {item.number} · {item.description}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tipo de Doc">
              <SearchableSelect options={SALE_DOC_TYPES} value={tipoDoc} onChange={setTipoDoc} allowEmpty={false} />
            </Field>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <Field label="Punto de Emisión">
              <select
                className={selectClass}
                value={puntoEmision}
                onChange={(e) => setPuntoEmision(e.target.value)}
              >
                <option value="TODOS">TODOS</option>
                {uniquePoints.map((point) => (
                  <option key={point.key} value={point.code}>
                    {point.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </section>

        <section className="rounded-lg border border-sky-900/20 bg-gradient-to-br from-white/80 to-sky-100 p-3">
          <h2 className="mb-2 flex items-center gap-2 border-b border-sky-900/10 pb-2 text-[13px] font-semibold text-teal-900"><Filter className="size-3.5" aria-hidden="true" />Clasificación de las ventas</h2>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Actividad">
              <select className={selectClass} value={actividad} onChange={(e) => setActividad(e.target.value)}>
                <option value="TODAS">TODAS</option>
                {COMPANY_ACTIVITIES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tipo de Operación">
              <select className={selectClass} value={tipoOperacion} onChange={(e) => setTipoOperacion(e.target.value)}>
                <option value="TODAS">TODAS</option>
                {SALE_TYPES.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Declaraciones">
              <select className={selectClass} value={declaracion} onChange={(e) => setDeclaracion(e.target.value)}>
                <option value="TODAS">TODAS</option>
                {FORM_145_OPTIONS.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tipo Comprobante">
              <select className={selectClass} value={tipoComprobante} onChange={(e) => setTipoComprobante(e.target.value)}>
                <option value="TODOS">TODOS</option>
                {PURCHASE_STAMP_TYPES.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Cond. de Pago">
              <select className={selectClass} value={condicion} onChange={(e) => setCondicion(e.target.value)}>
                <option value="TODAS">TODAS</option>
                <option value="CONTADO">Contado</option>
                <option value="CREDITO">Crédito</option>
              </select>
            </Field>
          </div>
        </section>
      </div>

      <section className="rounded-lg border border-sky-900/20 bg-gradient-to-br from-white/80 to-sky-100 p-3">
        <h2 className="mb-2 flex items-center gap-2 border-b border-sky-900/10 pb-2 text-[13px] font-semibold text-teal-900"><SlidersHorizontal className="size-3.5" aria-hidden="true" />Presentación del informe</h2>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Ordenar por">
            <select className={selectClass} value={orden} onChange={(e) => setOrden(e.target.value)}>
              <option value="FECHA">FECHA</option>
              <option value="DOCUMENTO">DOCUMENTO</option>
              <option value="CLIENTE">CLIENTE</option>
              <option value="TOTAL">TOTAL</option>
            </select>
          </Field>
          <Field label="Encabezado">
            <select className={selectClass} value={encabezado} onChange={(e) => setEncabezado(e.target.value)}>
              <option value="MOSTRAR_TODO">MOSTRAR TODO</option>
              <option value="SOLO_IDENTIFICACION">SOLO IDENTIFICACIÓN</option>
              <option value="SIN_ENCABEZADO">SIN ENCABEZADO</option>
            </select>
          </Field>
          <Field label="Moneda">
            <div className="flex h-7 items-center gap-1">
              <button
                type="button"
                className={`h-7 rounded-md border px-2 text-[12px] ${moneda === "FISCAL" ? "border-sky-700 bg-sky-50 text-sky-900" : "border-black/10 bg-white"}`}
                onClick={() => setMoneda("FISCAL")}
              >
                Fiscal
              </button>
              <button
                type="button"
                className={`h-7 rounded-md border px-2 text-[12px] ${moneda === "ORIGEN" ? "border-sky-700 bg-sky-50 text-sky-900" : "border-black/10 bg-white"}`}
                onClick={() => setMoneda("ORIGEN")}
              >
                Origen
              </button>
            </div>
          </Field>
          <Field label="N° de Página">
            <div className="flex h-7 items-center gap-1">
              <button
                type="button"
                className={`h-7 rounded-md border px-2 text-[12px] ${pageMode === "pages" ? "border-sky-700 bg-sky-50" : "border-black/10 bg-white"}`}
                onClick={() => setPageMode("pages")}
              >
                #/#
              </button>
              <button
                type="button"
                className={`h-7 rounded-md border px-2 text-[12px] ${pageMode === "number" ? "border-sky-700 bg-sky-50" : "border-black/10 bg-white"}`}
                onClick={() => setPageMode("number")}
              >
                #
              </button>
              <button
                type="button"
                className={`h-7 rounded-md border px-2 text-[12px] ${pageMode === "hide" ? "border-sky-700 bg-sky-50" : "border-black/10 bg-white"}`}
                onClick={() => setPageMode("hide")}
              >
                Ocultar
              </button>
            </div>
          </Field>
        </div>
      </section>

      {error && <p className="text-[12px] text-rose-700">{error}</p>}

      <div className="flex justify-center gap-2">
        <Button
          type="button"
          disabled={busy}
          className="h-8 bg-sky-800 px-4 text-[12px] text-white hover:bg-sky-700"
          onClick={() => void printReport()}
        >
          <Printer className="size-3.5" aria-hidden="true" /> Imprimir
        </Button>
        <Button
          type="button"
          disabled={busy}
          className="h-8 bg-emerald-700 px-4 text-[12px] text-white hover:bg-emerald-600"
          onClick={() => void exportXls()}
        >
          <FileSpreadsheet className="size-3.5" aria-hidden="true" /> Exportar XLS
        </Button>
      </div>

      {preview && (
        <iframe
          title="LIBRO VENTAS"
          className="min-h-[560px] w-full rounded-md border border-black/10 bg-white"
          src={preview}
        />
      )}
    </div>
  );
}

export default function LibroIvaVentasPage() {
  const { companyId, loading } = useActiveCompany();
  useLaunchModule(
    () => ({
      id: "libro-iva-ventas",
      title: "Libro IVA ventas",
      kind: "report",
      content: <LibroIvaVentasWorkspace />,
    }),
    !loading && Boolean(companyId),
  );
  return null;
}
