import XLSX from "@/lib/xlsx-vendor";
import { inventoryStockHeaders, type InventoryStockRow } from "@/lib/inventory-stock";

const sheetName = "Existencias";
const maxRows = 10000;
export const maxInventoryFileSize = 5 * 1024 * 1024;

function checkWorkbookSize(bytes: Buffer) {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > bytes.length || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length) {
    throw new Error("La planilla XLSX está incompleta.");
  }
  const entries = bytes.readUInt16LE(end + 10);
  let position = bytes.readUInt32LE(end + 16);
  let size = 0;
  for (let i = 0; i < entries; i++) {
    if (position + 46 > end || bytes.readUInt32LE(position) !== 0x02014b50) {
      throw new Error("La planilla XLSX está dañada.");
    }
    size += bytes.readUInt32LE(position + 24);
    if (size > 40 * 1024 * 1024) throw new Error("La planilla supera el tamaño admitido una vez descomprimida.");
    position += 46 + bytes.readUInt16LE(position + 28) + bytes.readUInt16LE(position + 30) + bytes.readUInt16LE(position + 32);
  }
}

export function buildInventoryStockTemplate() {
  const sheet = XLSX.utils.aoa_to_sheet([[...inventoryStockHeaders]]);
  sheet["!cols"] = [{ wch: 20 }, { wch: 48 }, { wch: 14 }, { wch: 16 }, { wch: 21 }];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  return Buffer.from(XLSX.write(book, { type: "buffer", bookType: "xlsx", compression: true }));
}

export function readInventoryStock(data: Uint8Array): InventoryStockRow[] {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50 || bytes.length > maxInventoryFileSize) {
    throw new Error("Adjuntá una planilla XLSX de hasta 5 MB.");
  }
  checkWorkbookSize(bytes);
  const book = XLSX.read(bytes, { type: "buffer", sheets: sheetName, sheetRows: maxRows + 2 });
  const sheet = book.Sheets[sheetName];
  if (!sheet?.["!ref"]) throw new Error("Usá la hoja Existencias de la plantilla.");
  const range = XLSX.utils.decode_range(sheet["!ref"]);
  if (range.e.r > maxRows) throw new Error("La planilla admite hasta 10.000 artículos.");
  if (!inventoryStockHeaders.every((label, col) => sheet[XLSX.utils.encode_cell({ r: 0, c: col })]?.v === label)) {
    throw new Error("Los encabezados deben coincidir con la plantilla de SUMMA.");
  }
  const rows: InventoryStockRow[] = [];
  const codes = new Set<string>();
  let totalCents = 0;
  for (let r = 1; r <= range.e.r; r++) {
    const cells = inventoryStockHeaders.map((_, c) => sheet[XLSX.utils.encode_cell({ r, c })]);
    if (cells.every((cell) => !cell?.f && (cell?.v === undefined || String(cell.v).trim() === ""))) continue;
    const [code, description, unit] = cells.slice(0, 3).map((cell) => String(cell?.w ?? cell?.v ?? "").trim());
    const quantity = cells[3]?.v;
    const unitCost = cells[4]?.v;
    if (cells.some((cell) => cell?.f || cell?.t === "e") || !code || !description || !unit ||
        code.length > 60 || description.length > 240 || unit.length > 24 ||
        typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 0 ||
        typeof unitCost !== "number" || !Number.isFinite(unitCost) || unitCost < 0) {
      throw new Error(`Fila ${r + 1}. Completá código, descripción, unidad y valores numéricos de cantidad y costo sin fórmulas.`);
    }
    const key = code.toUpperCase();
    if (codes.has(key)) throw new Error(`Fila ${r + 1}. El artículo ${code} está repetido. Consolidá su saldo en una sola fila.`);
    const rawAmount = quantity * unitCost;
    const cents = Math.round((rawAmount + Number.EPSILON * rawAmount) * 100);
    totalCents += cents;
    if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(totalCents)) throw new Error(`Fila ${r + 1}. El importe supera la precisión admitida.`);
    rows.push({ code, description, unit, quantity, unitCost, amount: cents / 100 });
    codes.add(key);
  }
  return rows;
}
