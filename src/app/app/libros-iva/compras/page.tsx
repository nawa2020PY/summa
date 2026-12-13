"use client";

import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActiveCompany } from "@/hooks/use-active-company";
import { PURCHASE_BOOK_DOCUMENT_TYPES } from "@/lib/purchase-book-filters";
import { COMPANY_ACTIVITIES } from "@/lib/company-activities";
import {
  FORM_120_OPTIONS,
  FORM_145_OPTIONS,
  PURCHASE_STAMP_TYPES,
} from "@/lib/purchases";
import {
  formatBookAmount,
  formatBookDate,
  type PurchaseBookRow,
} from "@/lib/purchase-vat-book";

type Party = { id: string; name: string; document: string; kind: string };
type Establishment = { number: string; description: string };
type Totals = {
  taxed10: number;
  taxed5: number;
  vat10: number;
  vat5: number;
  exempt: number;
  taxableBase: number;
  total: number;
};
type Header = {
  legalName: string;
  ruc: string;
  representativeName: string;
  accountantName: string;
  accountantDocument: string;
  activity: string;
  desde: string;
  hasta: string;
};

const selectClass =
  "h-7 w-full rounded-md border border-black/10 bg-white px-1.5 text-[12px]";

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

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function reportHtml(args: {
  header: Header;
  rows: PurchaseBookRow[];
  totals: Totals;
  encabezado: string;
  pageNumbers: boolean;
}) {
  const showAll = args.encabezado !== "SIN_ENCABEZADO";
  const showIdentity = showAll;
  const showRest = args.encabezado !== "SOLO_IDENTIFICACION" && showAll;
  const header = args.header;
  const rows = args.rows
    .map(
      (row) => `<tr>
        <td>${escapeHtml(row.dayMonth)}</td>
        <td>${escapeHtml(row.document)}</td>
        <td>${escapeHtml(row.timbrado)}</td>
        <td class="left">${escapeHtml(row.supplierName)}</td>
        <td>${escapeHtml(row.supplierRuc)}</td>
        <td>${escapeHtml(row.supplierDv)}</td>
        <td>${row.condition}</td>
        <td class="num">${formatBookAmount(row.taxed10)}</td>
        <td class="num">${formatBookAmount(row.taxed5)}</td>
        <td class="num">${formatBookAmount(row.vat10)}</td>
        <td class="num">${formatBookAmount(row.vat5)}</td>
        <td class="num">${formatBookAmount(row.exempt)}</td>
        <td class="num">${formatBookAmount(row.taxableBase)}</td>
        <td class="num">${formatBookAmount(row.total)}</td>
      </tr>`,
    )
    .join("");
  const pageCss = args.pageNumbers
    ? `@page { size: A4 landscape; margin: 8mm 8mm 12mm; @bottom-right { content: counter(page) "/" counter(pages); } }`
    : `@page { size: A4 landscape; margin: 8mm; }`;

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>LIBRO COMPRAS</title>
  <style>
    ${pageCss}
    html, body { margin: 0; padding: 0; background: #fff; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 9px; }
    .sheet { width: 277mm; max-width: 100%; margin: 0 auto; padding: 8mm 6mm; box-sizing: border-box; }
    h1 { text-align: center; font-size: 15px; margin: 0; font-weight: 700; letter-spacing: 0.2px; }
    .activity { text-align: center; font-size: 11px; font-weight: 700; margin: 2px 0 8px; }
    .boxes { display: flex; gap: 8px; align-items: flex-end; margin-bottom: 8px; }
    .box { min-width: 0; }
    .box.contrib { flex: 1.7; }
    .box.period { flex: 0.85; }
    .box.rep { flex: 1; }
    .box.acc { flex: 1.35; }
    .box-title { font-weight: 700; font-size: 9px; padding: 0 0 2px; }
    .box table { width: 100%; border: 1px solid #222; border-collapse: collapse; }
    .box th, .box td { border: 1px solid #222; padding: 2px 4px; text-align: center; font-size: 8px; }
    .box th { font-weight: 700; }
    table.book { width: 100%; border-collapse: collapse; }
    table.book th, table.book td { border: 1px solid #222; padding: 2px 3px; text-align: center; }
    table.book th { font-weight: 700; font-size: 8px; }
    td.left { text-align: left; }
    td.num { text-align: right; white-space: nowrap; }
    .total td { font-weight: 700; }
    .toolbar { padding: 8px 12px; background: #f3f4f6; border-bottom: 1px solid #ddd; }
    .toolbar button { height: 28px; padding: 0 12px; }
    @media print { .toolbar { display: none; } .sheet { width: 100%; padding: 0; } }
  </style>
</head>
<body>
  <div class="toolbar"><button type="button" onclick="window.print()">Imprimir</button></div>
  <div class="sheet">
  <h1>LIBRO COMPRAS</h1>
  ${showIdentity ? `<div class="activity">ACTIVIDAD: ${escapeHtml(header.activity || "")}</div>` : ""}
  ${
    showIdentity
      ? `<div class="boxes">
    <div class="box contrib">
      <div class="box-title">1. Identificador del Contribuyente</div>
      <table>
        <tr><th>RAZÓN SOCIAL/NOMBRES Y APELLIDOS</th><th>RUC</th></tr>
        <tr><td>${escapeHtml(header.legalName)}</td><td>${escapeHtml(header.ruc)}</td></tr>
      </table>
    </div>
    ${
      showRest
        ? `<div class="box period">
      <div class="box-title">2. Período Fiscal</div>
      <table>
        <tr><th>DESDE</th><th>HASTA</th></tr>
        <tr><td>${escapeHtml(formatBookDate(header.desde))}</td><td>${escapeHtml(formatBookDate(header.hasta))}</td></tr>
      </table>
    </div>
    <div class="box rep">
      <div class="box-title">3. Representante Legal</div>
      <table>
        <tr><th>NOMBRES Y APELLIDOS</th></tr>
        <tr><td>${escapeHtml(header.representativeName)}</td></tr>
      </table>
    </div>
    <div class="box acc">
      <div class="box-title">4. Identificador del Contador</div>
      <table>
        <tr><th>NOMBRES Y APELLIDOS</th><th>RUC</th></tr>
        <tr><td>${escapeHtml(header.accountantName)}</td><td>${escapeHtml(header.accountantDocument)}</td></tr>
      </table>
    </div>`
        : ""
    }
  </div>`
      : ""
  }
  <table class="book" style="margin-top:8px">
    <thead>
      <tr>
        <th rowspan="2">DIA-MES</th>
        <th rowspan="2">DOCUMENTO</th>
        <th rowspan="2">TIMB.</th>
        <th colspan="3">PROVEEDOR</th>
        <th rowspan="2">COND.</th>
        <th colspan="7">VALORES DE COMPRAS</th>
      </tr>
      <tr>
        <th>RAZÓN SOCIAL</th>
        <th>RUC</th>
        <th>DV</th>
        <th>GRAV. 10%</th>
        <th>GRAV. 5%</th>
        <th>IVA 10%</th>
        <th>IVA 5%</th>
        <th>EXENTAS</th>
        <th>BASE IMP.</th>
        <th>TOTAL</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
      <tr class="total">
        <td colspan="7" class="left">TOTAL GENERAL</td>
        <td class="num">${formatBookAmount(args.totals.taxed10)}</td>
        <td class="num">${formatBookAmount(args.totals.taxed5)}</td>
        <td class="num">${formatBookAmount(args.totals.vat10)}</td>
        <td class="num">${formatBookAmount(args.totals.vat5)}</td>
        <td class="num">${formatBookAmount(args.totals.exempt)}</td>
        <td class="num">${formatBookAmount(args.totals.taxableBase)}</td>
        <td class="num">${formatBookAmount(args.totals.total)}</td>
      </tr>
    </tbody>
  </table>
  </div>
</body>
</html>`;
}

function LibroIvaComprasWorkspace() {
  const { companyId, companies, loading } = useActiveCompany();
  const company = companies.find((item) => item.id === companyId);
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [proveedor, setProveedor] = useState("");
  const [partyId, setPartyId] = useState("");
  const [sucursal, setSucursal] = useState("TODAS");
  const [tipoDoc, setTipoDoc] = useState("todos");
  const [actividad, setActividad] = useState("IRE-GENERAL/IRACIS");
  const [tipoOperacion, setTipoOperacion] = useState("TODAS");
  const [declaracion, setDeclaracion] = useState("TODAS");
  const [tipoComprobante, setTipoComprobante] = useState("TODOS");
  const [condicion, setCondicion] = useState("TODAS");
  const [orden, setOrden] = useState("FECHA");
  const [encabezado, setEncabezado] = useState("MOSTRAR_TODO");
  const [moneda, setMoneda] = useState("FISCAL");
  const [origen, setOrigen] = useState("TODOS");
  const [pageNumbers, setPageNumbers] = useState(false);
  const [hidePages, setHidePages] = useState(false);
  const [parties, setParties] = useState<Party[]>([]);
  const [establishments, setEstablishments] = useState<Establishment[]>([]);
  const [finderOpen, setFinderOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!company?.activity) return;
    const timer = window.setTimeout(() => setActividad(company.activity || "IRE-GENERAL/IRACIS"), 0);
    return () => window.clearTimeout(timer);
  }, [company?.activity]);

  useEffect(() => {
    if (!companyId) return;
    void Promise.all([
      fetch(`/api/parties?companyId=${companyId}`).then((res) => res.json()),
      fetch(`/api/companies/${companyId}`).then((res) => res.json()),
    ]).then(([partyData, companyData]) => {
      setParties(
        (partyData.parties || []).filter(
          (party: Party) => party.kind === "SUPPLIER" || party.kind === "BOTH",
        ),
      );
      setEstablishments(companyData.company?.establishments || companyData.establishments || []);
    });
  }, [companyId]);

  function query() {
    const params = new URLSearchParams({
      companyId: companyId || "",
      desde,
      hasta,
      partyId,
      proveedor: partyId ? "" : proveedor,
      sucursal,
      tipoDoc,
      actividad,
      tipoOperacion,
      declaracion,
      tipoComprobante,
      condicion,
      orden,
      moneda,
      origen,
    });
    return params.toString();
  }

  async function loadReport() {
    const res = await fetch(`/api/vat-book/compras?${query()}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "No se pudo generar el libro.");
    return data as { header: Header; rows: PurchaseBookRow[]; totals: Totals };
  }

  async function printReport() {
    if (!companyId) return;
    setBusy(true);
    setError(null);
    try {
      const data = await loadReport();
      const html = reportHtml({
        header: data.header,
        rows: data.rows,
        totals: data.totals,
        encabezado,
        pageNumbers: pageNumbers && !hidePages,
      });
      setPreview(html);
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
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
      const res = await fetch(`/api/vat-book/compras?${query()}&format=xlsx`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "No se pudo exportar.");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "libro-compras.xlsx";
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo exportar.");
    } finally {
      setBusy(false);
    }
  }

  const suppliers = parties.filter((party) => {
    const queryText = proveedor.trim().toLowerCase();
    if (!queryText) return true;
    return `${party.name} ${party.document}`.toLowerCase().includes(queryText);
  });

  if (loading) return <div className="p-6 text-sm text-black/50">Cargando…</div>;
  if (!companyId) {
    return <div className="p-6 text-sm text-black/50">Elegí una empresa primero.</div>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-auto bg-[oklch(0.97_0.01_230)] p-3">
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-lg border border-black/10 bg-white p-3">
          <h2 className="mb-2 text-[13px] font-semibold text-teal-900">Período y documentos</h2>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Fecha Inicial">
              <Input type="date" className="h-7 text-[12px]" value={desde} onChange={(e) => setDesde(e.target.value)} />
            </Field>
            <Field label="Fecha Final">
              <Input type="date" className="h-7 text-[12px]" value={hasta} onChange={(e) => setHasta(e.target.value)} />
            </Field>
          </div>
          <div className="mt-2">
            <Field label="Proveedor">
              <div className="flex gap-1">
                <Input
                  className="h-7 text-[12px]"
                  value={proveedor}
                  onChange={(e) => {
                    setProveedor(e.target.value);
                    setPartyId("");
                  }}
                />
                <button
                  type="button"
                  aria-label="Buscar proveedor"
                  className="flex h-7 w-7 items-center justify-center rounded-md border border-black/10 bg-white"
                  onClick={() => setFinderOpen((open) => !open)}
                >
                  <Search className="h-3.5 w-3.5" />
                </button>
              </div>
            </Field>
            {finderOpen && (
              <div className="mt-1 max-h-36 overflow-auto rounded-md border border-black/10 bg-white">
                {suppliers.length === 0 ? (
                  <p className="px-2 py-1 text-[12px] text-black/45">Sin proveedores</p>
                ) : (
                  suppliers.map((party) => (
                    <button
                      key={party.id}
                      type="button"
                      className="block w-full px-2 py-1 text-left text-[12px] hover:bg-teal-50"
                      onClick={() => {
                        setPartyId(party.id);
                        setProveedor(`${party.name} (${party.document})`);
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
              <select className={selectClass} value={tipoDoc} onChange={(e) => setTipoDoc(e.target.value)}>
                {PURCHASE_BOOK_DOCUMENT_TYPES.map(({ value, label }) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
            </Field>
          </div>
        </section>

        <section className="rounded-lg border border-black/10 bg-white p-3">
          <h2 className="mb-2 text-[13px] font-semibold text-teal-900">Clasificación de las compras</h2>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Actividad">
              <select className={selectClass} value={actividad} onChange={(e) => setActividad(e.target.value)}>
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
                {FORM_120_OPTIONS.map((item) => (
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
                <option value="DEVOLUCION">Devolución</option>
              </select>
            </Field>
          </div>
        </section>
      </div>

      <section className="rounded-lg border border-black/10 bg-white p-3">
        <h2 className="mb-2 text-[13px] font-semibold text-teal-900">Presentación del informe</h2>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Ordenar por">
            <select className={selectClass} value={orden} onChange={(e) => setOrden(e.target.value)}>
              <option value="FECHA">FECHA</option>
              <option value="DOCUMENTO">DOCUMENTO</option>
              <option value="PROVEEDOR">PROVEEDOR</option>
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
            <select className={selectClass} value={moneda} onChange={(e) => setMoneda(e.target.value)}>
              <option value="FISCAL">Fiscal</option>
              <option value="ORIGEN">Origen</option>
            </select>
          </Field>
          <Field label="Origen">
            <select className={selectClass} value={origen} onChange={(e) => setOrigen(e.target.value)}>
              <option value="TODOS">TODOS</option>
              <option value="COMPRAS">Compras</option>
              <option value="NC_VENTAS">Notas de crédito de ventas</option>
            </select>
          </Field>
          <Field label="N° de Página">
            <div className="flex h-7 items-center gap-3 text-[12px] text-black/70">
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={pageNumbers} onChange={(e) => setPageNumbers(e.target.checked)} />
                #/#
              </label>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={hidePages} onChange={(e) => setHidePages(e.target.checked)} />
                No mostrar
              </label>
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
          Imprimir
        </Button>
        <Button
          type="button"
          disabled={busy}
          className="h-8 bg-emerald-700 px-4 text-[12px] text-white hover:bg-emerald-600"
          onClick={() => void exportXls()}
        >
          Exportar XLS
        </Button>
      </div>

      {preview && (
        <iframe
          title="LIBRO COMPRAS"
          className="min-h-[560px] w-full rounded-md border border-black/10 bg-white"
          srcDoc={preview}
        />
      )}
    </div>
  );
}

export default function LibroIvaComprasPage() {
  const { companyId, loading } = useActiveCompany();
  useLaunchModule(
    () => ({
      id: "libro-iva-compras",
      title: "Libro IVA compras",
      kind: "report",
      content: <LibroIvaComprasWorkspace />,
    }),
    !loading && Boolean(companyId),
  );
  return null;
}
