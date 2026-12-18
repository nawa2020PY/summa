"use client";

import { useState, type FormEvent } from "react";
import { Download, FileSearch } from "lucide-react";
import { RecordsChrome } from "@/components/summa/records-list";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActiveCompany } from "@/hooks/use-active-company";
import type { MarangatuPreviewRow } from "@/lib/marangatu-export";

const title = "Exportar Documentos Marangatu";
const endpoint = "/api/rutinas/marangatu/exportar";
const field = "h-9 w-full rounded-md border border-border bg-background px-2 text-foreground";
const money = new Intl.NumberFormat("es-PY");
const rate = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 6 });
const stampLabels: Record<string, string> = {
  MANUAL: "Manual", AUTOIMPRESO: "Autoimpreso", PREIMPRESO: "Preimpreso",
};

type Preview = {
  company: string;
  rows: MarangatuPreviewRow[];
  batches: number;
  eligible: number;
  omitted: number;
  ready: boolean;
  errors: number;
  annulled: number;
  exportable: number;
  stem: string;
  fingerprint: string;
};

function ExportWorkspace({ companyId }: { companyId: string }) {
  const [preview, setPreview] = useState<{ data: Preview; query: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const initialPeriod = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Asuncion", year: "numeric", month: "2-digit",
  }).format(new Date());
  const rows = preview?.data.rows ?? [];
  const pages = Math.ceil(rows.length / 50);

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = new URLSearchParams();
    for (const [name, value] of new FormData(event.currentTarget)) query.set(name, String(value));
    query.set("companyId", companyId);
    setBusy(true);
    setPreview(undefined);
    setError("");
    try {
      const response = await fetch(`${endpoint}?${query}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "No se pudo precargar el lote.");
      setPreview({ data, query: query.toString() });
      setPage(1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo precargar el lote.");
    } finally {
      setBusy(false);
    }
  }

  async function download(format: "txt" | "zip") {
    if (!preview?.data.ready) return;
    const query = new URLSearchParams(preview.query);
    query.set("format", format);
    query.set("fingerprint", preview.data.fingerprint);
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`${endpoint}?${query}`);
      if (!response.ok) {
        if (response.status === 409) setPreview(undefined);
        const data = await response.json();
        throw new Error(data.error ?? "No se pudo descargar el archivo.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${preview.data.stem}.${format}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 3000);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo descargar el archivo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <RecordsChrome title={title} paginated={false}>
      <div className="space-y-4 p-4 text-sm">
        <form onSubmit={review} onChange={() => { setPreview(undefined); setError(""); }}>
          <fieldset disabled={busy} className="space-y-3 rounded-lg border p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="grid content-start gap-1">Período fiscal
                <Input name="period" type="month" min="2021-01" defaultValue={initialPeriod} required />
              </label>
              <label className="grid content-start gap-1">Tipo de registro
                <select name="type" className={field} defaultValue="compras">
                  <option value="compras">Compras</option>
                  <option value="ventas">Ventas</option>
                </select>
              </label>
              <label className="grid content-start gap-1">Identificador del archivo
                <Input name="identifier" required maxLength={5} pattern="[A-Za-z0-9]{1,5}" placeholder="C0001" />
                <span className="text-xs text-muted-foreground">Usá un identificador diferente por archivo.</span>
              </label>
              <label className="grid content-start gap-1">N.º de lote
                <Input name="batch" type="number" min={1} max={100000} defaultValue={1} required />
              </label>
            </div>
            <div className="grid max-w-lg grid-cols-3 gap-3">
              {([["iva", "Imputa IVA"], ["ire", "Imputa IRE"], ["irp", "Imputa IRP-RSP"]] as const).map(([name, label]) => (
                <label key={name} className="grid gap-1">{label}
                  <select name={name} className={field} defaultValue="" required>
                    <option value="" disabled>Elegí</option>
                    <option value="S">Sí</option>
                    <option value="N">No</option>
                  </select>
                </label>
              ))}
            </div>
            <Button type="submit"><FileSearch />{busy && !preview ? "Precargando…" : "Precargar comprobantes"}</Button>
          </fieldset>
        </form>
        {error && <p role="alert" className="text-red-400">{error}</p>}
        {preview && (
          <section className="space-y-3" aria-label="Vista previa">
            <p role="status">
              <strong>{preview.data.company}</strong> · {preview.data.eligible} comprobantes para revisar · {preview.data.batches} lotes · {preview.data.omitted} excluidos por modalidad
            </p>
            {preview.data.annulled > 0 && (
              <p className="text-amber-400">{preview.data.annulled} facturas anuladas en este lote. Se muestran con importes en cero para control. El TXT de la DNIT exige un total positivo.</p>
            )}
            {preview.data.errors > 0 && (
              <p className="text-red-400">Corregí {preview.data.errors} comprobantes y volvé a precargar para descargar.</p>
            )}
            {!rows.length ? <p>El lote seleccionado está vacío.</p> : (
              <>
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-left">
                    <caption className="p-2 text-left text-muted-foreground">Importes en guaraníes (PYG)</caption>
                    <thead className="bg-muted/40">
                      <tr>
                        {["Fecha", "Comprobante", "Número", "Timbrado", "Tercero", "Factura asociada", "Moneda de origen", "Grav. 10%", "Grav. 5%", "Exentas", "Total", "Control"].map((heading) => (
                          <th key={heading} className="whitespace-nowrap p-2">{heading}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.slice((page - 1) * 50, page * 50).map((row) => (
                        <tr key={row.id} className="border-t">
                          <td className="whitespace-nowrap p-2">{row.date}</td>
                          <td className="p-2">{row.label}</td>
                          <td className="whitespace-nowrap p-2">{row.number}</td>
                          <td className="p-2">{row.stamp}<span className="block text-xs text-muted-foreground">{stampLabels[row.stampType ?? ""]}</span></td>
                          <td className="p-2">{row.party}<span className="block text-xs text-muted-foreground">{row.document}</span></td>
                          <td className="whitespace-nowrap p-2">{row.originalNumber}<span className="block text-xs text-muted-foreground">{row.originalStamp}</span></td>
                          <td className="whitespace-nowrap p-2">
                            {row.currency}
                            {row.exchangeRate && row.amountsInPyg && (
                              <span className="block text-xs text-muted-foreground">{rate.format(Number(row.exchangeRate))} PYG/{row.currency}</span>
                            )}
                          </td>
                          {row.amounts.map((amount, index) => <td key={index} className="whitespace-nowrap p-2 text-right tabular-nums">{row.amountsInPyg ? money.format(amount) : "—"}</td>)}
                          <td className={row.error ? "p-2 text-red-400" : row.voided ? "p-2 text-amber-400" : "p-2"}>
                            {row.error || (row.voided ? "Anulado" : "Listo")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {pages > 1 && (
                  <div className="flex items-center gap-2">
                    <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</Button>
                    <span>Página {page} de {pages}</span>
                    <Button variant="outline" disabled={page === pages} onClick={() => setPage(page + 1)}>Siguiente</Button>
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <Button disabled={busy || !preview.data.ready} onClick={() => download("zip")}><Download />Descargar ZIP para Marangatu</Button>
                  <Button variant="outline" disabled={busy || !preview.data.ready} onClick={() => download("txt")}><Download />Descargar TXT tabulado</Button>
                  <span className="text-muted-foreground">{preview.data.exportable} filas en el archivo</span>
                </div>
              </>
            )}
          </section>
        )}
      </div>
    </RecordsChrome>
  );
}

export default function ExportMarangatuPage() {
  const { companyId, loading } = useActiveCompany();
  useLaunchModule(
    () => ({
      id: "rutinas-exportar-documentos-marangatu",
      title,
      kind: "list",
      maximized: true,
      content: <ExportWorkspace key={companyId} companyId={companyId!} />,
    }),
    !loading && Boolean(companyId),
  );
  return null;
}
