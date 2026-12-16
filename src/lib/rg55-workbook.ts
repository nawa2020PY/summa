import { readFile } from "node:fs/promises";
import path from "node:path";
import XLSX from "@/lib/xlsx-vendor";

type Cell = string | number;
type Contributor = { ruc: string; legalName: string; year: number };
type Layout = { index: number; header: number; first: number; total: number; count: number; fiscalColumns: number };

const sales: Layout = { index: 1, header: 16, first: 22, total: 28, count: 18, fiscalColumns: 3 };
const purchases: Layout = { index: 2, header: 14, first: 20, total: 24, count: 16, fiscalColumns: 2 };

function escapeXml(text: string) {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>]/g, (char) =>
    char === "&" ? "&amp;" : char === "<" ? "&lt;" : "&gt;",
  );
}

function writeCell(address: string, style: string, value: Cell) {
  const start = `<c r="${address}" s="${style}"`;
  if (value === "") return `${start}/>`;
  if (typeof value === "number") return `${start}><v>${value}</v></c>`;
  return `${start} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

function fillSheet(xml: string, layout: Layout, identity: Contributor, rows: Cell[][]) {
  const { first, total, count, header, fiscalColumns } = layout;
  const rowCount = Math.max(1, rows.length);
  const nextTotal = first + rowCount;
  const shift = nextTotal - total;
  const prototype = xml.match(new RegExp(`<row r="${first}"[^>]*>.*?</row>`))?.[0];
  if (!prototype) throw new Error("Falta la fila del modelo RG 55/2020.");
  const prototypeCells = [...prototype.matchAll(/<c r="([A-Z]+)\d+" s="(\d+)"[^>]*?(?:\/>|>.*?<\/c>)/g)];
  const sums = Array<number>(count).fill(0);
  const records = Array.from({ length: rowCount }, (_, index) => {
    const row = first + index;
    const attributes = prototype.slice(0, prototype.indexOf(">") + 1).replace(`r="${first}"`, `r="${row}"`);
    const cells = prototypeCells.map(([, letter, style], col) => {
      const value = col < count ? rows[index]?.[col] ?? "" : "";
      if (typeof value === "number" && col >= 8) sums[col] += value;
      return writeCell(`${letter}${row}`, style, value);
    }).join("");
    return `${attributes}${cells}</row>`;
  }).join("");
  const fiscalStart = count - fiscalColumns;
  const values: Record<number, Cell> = { [header]: identity.ruc, [header + 1]: identity.legalName, [header + 2]: identity.year };
  const sheet = xml.replace(/<row r="(\d+)"[^>]*>.*?<\/row>/g, (tag, index: string) => {
    const row = Number(index);
    if (row >= first && row < total) return row === first ? records : "";
    if (row < total) {
      if (!(row in values)) return tag;
      return tag.replace(/<c r="(E\d+)" s="(\d+)"[^>]*?(?:\/>|>.*?<\/c>)/, (_, address: string, style: string) =>
        writeCell(address, style, values[row]));
    }
    const moved = tag.replace(/\br="([A-Z]*)(\d+)"/g, (_, col: string) => `r="${col}${row + shift}"`);
    if (row !== total) return moved;
    return moved.replace(/<c r="([A-Z]+)(\d+)" s="(\d+)"><f>[^<]*<\/f><v>[^<]*<\/v><\/c>/g,
      (_, col: string, newRow: string, style: string) => {
        const position = XLSX.utils.decode_col(col);
        const ref = `${col}${first}:${col}${nextTotal - 1}`;
        if (position >= fiscalStart) {
          return `<c r="${col}${newRow}" s="${style}" t="str"><f>IF(COUNT(${ref})=0,"",SUM(${ref}))</f><v></v></c>`;
        }
        return `<c r="${col}${newRow}" s="${style}"><f>SUM(${ref})</f><v>${sums[position]}</v></c>`;
      });
  });
  return sheet
    .replace(/(<dimension ref="[A-Z]+\d+:[A-Z]+)(\d+)"/, (_, begin: string, end: string) => `${begin}${Number(end) + shift}"`)
    .replace(/<mergeCells(?: count="\d+")?>([\s\S]*?)<\/mergeCells>/, (_, content: string) => {
      const merges = [...content.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"\/>/g)]
        .filter(([, , start]) => Number(start) < first || Number(start) >= total)
        .map(([, left, start, right, end]) => {
          const move = (index: string) => Number(index) + (Number(index) >= total ? shift : 0);
          return `<mergeCell ref="${left}${move(start)}:${right}${move(end)}"/>`;
        });
      return `<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>`;
    });
}

export async function buildRg55Workbook(identity: Contributor, saleRows: Cell[][], purchaseRows: Cell[][]) {
  // Cambiar únicamente el XML de las hojas deja intactos estilos, dibujos e imágenes.
  const template = await readFile(path.join(process.cwd(), "data", "rg55-2020-template.xlsx"));
  const archive = XLSX.CFB.read(template, { type: "buffer" });
  for (const [layout, rows] of [[sales, saleRows], [purchases, purchaseRows]] as const) {
    const entry = XLSX.CFB.find(archive, `/xl/worksheets/sheet${layout.index}.xml`);
    if (!entry) throw new Error("No se encontró una hoja del modelo RG 55/2020.");
    entry.content = Buffer.from(fillSheet(Buffer.from(entry.content).toString("utf8"), layout, identity, rows));
    entry.size = entry.content.length;
  }
  return XLSX.CFB.write(archive, { type: "buffer", fileType: "zip", compression: true }) as Buffer;
}
