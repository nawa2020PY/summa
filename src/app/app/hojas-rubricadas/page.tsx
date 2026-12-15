"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { Maximize2, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useActiveCompany, type CompanyRow } from "@/hooks/use-active-company";

const title = "Hojas rubricadas";
const positions = [
  ["top-left", "Superior izquierdo"], ["top-right", "Superior derecho"],
  ["bottom-left", "Inferior izquierdo"], ["bottom-right", "Inferior derecho"],
] as const;
type Position = (typeof positions)[number][0];

function SheetForm({ company }: { company: CompanyRow }) {
  const [landscape, setLandscape] = useState(true);
  const [position, setPosition] = useState<Position>("top-right");
  const [identity, setIdentity] = useState(true);
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [book, setBook] = useState("");
  const [image, setImage] = useState("");
  const [error, setError] = useState("");
  const [preparing, setPreparing] = useState(false);
  const previewDialog = useRef<HTMLDialogElement>(null);
  const start = Number(first), end = Number(last);
  const width = landscape ? 297 : 210;
  const height = landscape ? 210 : 297;
  const [vertical, horizontal] = position.split("-");
  const identityOnRight = position === "top-left";
  const identityLines = identity ? [`RUC: ${company.ruc}`, `RAZÓN SOCIAL: ${company.legalName}`, ...(book ? [book] : [])]
    : book ? [book] : [];

  async function loadImage(event: ChangeEvent<HTMLInputElement>) {
    setImage("");
    setError("");
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Seleccioná una imagen PNG, JPG o WebP.");
      event.target.value = "";
      return;
    }
    const input = event.target;
    const reader = new FileReader();
    reader.onload = async () => {
      const source = String(reader.result);
      const stamp = new Image();
      stamp.src = source;
      try {
        await stamp.decode();
        if (input.files?.[0] === file) setImage(source);
      } catch {
        if (input.files?.[0] === file) setError("No se pudo abrir la imagen de rúbrica.");
      }
    };
    reader.onerror = () => setError("No se pudo leer la imagen de rúbrica.");
    reader.readAsDataURL(file);
  }

  async function print() {
    if (!book || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
      setError("Elegí el libro y un rango válido de folios.");
      return;
    }
    if (end - start >= 1000) {
      setError("Para imprimir más de 1.000 hojas, dividí el rango en tandas.");
      return;
    }
    setError("");
    setPreparing(true);
    const frame = document.createElement("iframe");
    frame.title = "Impresión de hojas rubricadas";
    Object.assign(frame.style, { position: "fixed", width: "0", height: "0", border: "0" });
    document.body.append(frame);
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    try {
      if (!doc || !win) throw new Error("No se pudo abrir la impresión.");
      doc.title = `${book} · Folios ${start} a ${end}`;
      const css = doc.createElement("style");
      css.textContent = `
        @page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 0; }
        html, body { margin: 0; font: 9pt Arial, sans-serif; color: black; }
        section { position: relative; width: ${width}mm; height: ${height - 0.3}mm; break-after: page; overflow: hidden; }
        section:last-child { break-after: auto; }
        header { position: absolute; top: 10mm; ${identityOnRight ? "right" : "left"}: 10mm; max-width: 75%; }
        strong { position: absolute; ${vertical}: 10mm; ${horizontal}: 10mm; font-size: 11pt; }
        img { display: block; margin-top: 3mm; max-width: 65mm; max-height: 28mm; object-fit: contain; }
      `;
      doc.head.append(css);
      const sigs: HTMLImageElement[] = [];
      for (let folio = start; folio <= end; folio++) {
        const sheet = doc.createElement("section");
        const header = doc.createElement("header");
        for (const line of identityLines) {
          const item = doc.createElement("div");
          item.textContent = line;
          header.append(item);
        }
        if (image) {
          const stamp = doc.createElement("img");
          stamp.src = image;
          stamp.alt = "Rúbrica";
          header.append(stamp);
          sigs.push(stamp);
        }
        const number = doc.createElement("strong");
        number.textContent = String(folio);
        sheet.append(header, number);
        doc.body.append(sheet);
      }
      await Promise.all(sigs.map((stamp) => stamp.decode()));
      win.addEventListener("afterprint", () => frame.remove(), { once: true });
      win.focus();
      win.print();
    } catch {
      frame.remove();
      setError("No se pudo preparar la impresión.");
    } finally {
      setPreparing(false);
    }
  }

  function preview() {
    return (
      <div className="relative mx-auto w-full max-w-2xl border bg-white shadow" style={{ aspectRatio: width / height, maxHeight: "65vh", width: landscape ? undefined : "65%" }}>
        <div className={`absolute top-[5%] max-w-[75%] text-[9px] ${identityOnRight ? "right-[5%]" : "left-[5%]"}`}>
          {identityLines.map((line) => <div key={line}>{line}</div>)}
          {image && <img src={image} alt="Rúbrica" className="mt-1 max-h-14 max-w-28 object-contain" />}
        </div>
        <strong className="absolute text-xs" style={{ [vertical]: "5%", [horizontal]: "5%" }}>{start || 1}</strong>
      </div>
    );
  }

  const box = "rounded border border-sky-900/20 px-3 pb-2";
  return (
    <div className="h-full overflow-auto bg-slate-50 p-3">
      <main className="mx-auto max-w-3xl space-y-3 rounded-lg border border-sky-900/20 bg-gradient-to-br from-white to-sky-100 p-3 text-sm text-slate-800">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <fieldset className={box}>
              <legend className="px-1 text-xs">Diseño</legend>
              <div className="flex flex-wrap gap-4">
                <label><input type="radio" name="rubrica-orientacion" checked={!landscape} onChange={() => setLandscape(false)} /> Vertical</label>
                <label><input type="radio" name="rubrica-orientacion" checked={landscape} onChange={() => setLandscape(true)} /> Horizontal</label>
              </div>
            </fieldset>
            <fieldset className={box}>
              <legend className="px-1 text-xs">Opciones</legend>
              <label><input type="checkbox" checked={identity} onChange={(event) => setIdentity(event.target.checked)} /> Mostrar datos del contribuyente</label>
            </fieldset>
          </div>
          <fieldset className={box}>
            <legend className="px-1 text-xs">Posicionamiento de la numeración</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {positions.map(([key, label]) => (
                <label key={key}><input type="radio" name="rubrica-posicion" checked={position === key} onChange={() => setPosition(key)} /> {label}</label>
              ))}
            </div>
          </fieldset>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-xs">Numeración inicial<Input type="number" min="1" step="1" value={first} onChange={(event) => setFirst(event.target.value)} /></label>
          <label className="grid gap-1 text-xs">Numeración final<Input type="number" min={start || 1} step="1" value={last} onChange={(event) => setLast(event.target.value)} /></label>
          <label className="grid gap-1 text-xs">Tipo de libro
            <select className="h-9 rounded border bg-white px-2" value={book} onChange={(event) => setBook(event.target.value)}>
              <option value="">Seleccioná un libro</option>
              {["Libro Diario", "Libro Mayor", "Libro Inventario", "Libro IVA Compras", "Libro IVA Ventas"].map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
        </div>
        <fieldset className={box}>
          <legend className="px-1 text-xs">Rúbrica digital opcional</legend>
          <Input type="file" aria-label="Imagen de rúbrica" accept="image/png,image/jpeg,image/webp" onChange={(event) => void loadImage(event)} />
          <div className="flex items-center justify-between py-2 text-xs">
            <span>Hoja A4 · {landscape ? "Horizontal" : "Vertical"} · {width} mm</span>
            <Button type="button" variant="outline" size="sm" aria-label="Ampliar vista previa" onClick={() => previewDialog.current?.showModal()}><Maximize2 /></Button>
          </div>
          {preview()}
        </fieldset>
        <dialog ref={previewDialog} className="m-auto w-[min(90vw,850px)] rounded-lg border bg-slate-50 p-4 text-slate-800 backdrop:bg-black/50">
          <form method="dialog" className="mb-2 flex items-center justify-between">
            <span>Vista previa A4</span><Button variant="outline" type="submit">Cerrar</Button>
          </form>
          {preview()}
        </dialog>
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <div className="flex justify-center">
          <Button type="button" disabled={preparing} onClick={() => void print()} className="bg-sky-700 hover:bg-sky-800"><Printer /> Imprimir</Button>
        </div>
      </main>
    </div>
  );
}

function Workspace() {
  const { companies, companyId, loading } = useActiveCompany();
  const company = companies.find(({ id }) => id === companyId);
  if (loading) return <p className="p-4 text-sm">Cargando…</p>;
  return company ? <SheetForm key={company.id} company={company} /> : <p className="p-4 text-sm">Elegí una empresa primero.</p>;
}

export default function RubricatedSheetsPage() {
  useLaunchModule(() => ({ id: "hojas-rubricadas", title, kind: "form", content: <Workspace /> }));
  return null;
}
