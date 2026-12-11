import * as XLSX from "xlsx";

/** Solo servidor: lee la primera hoja a filas por encabezado. */
export function rowsFromWorkbookBuffer(
  data: ArrayBuffer | Uint8Array | Buffer,
): Record<string, unknown>[] {
  const wb = XLSX.read(data, { type: "buffer", cellDates: true });
  const name = wb.SheetNames[0];
  if (!name) return [];
  return XLSX.utils.sheet_to_json(wb.Sheets[name], {
    defval: "",
    raw: true,
  }) as Record<string, unknown>[];
}
