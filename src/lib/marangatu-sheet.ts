import * as XLSX from "xlsx";

/** Índice 0-based de la columna AC (Excel). */
export const MARANGATU_COL_AC_INDEX = 28;

/** Solo servidor: lee la primera hoja a filas por encabezado. */
export function rowsFromWorkbookBuffer(
  data: ArrayBuffer | Uint8Array | Buffer,
): Record<string, unknown>[] {
  const wb = XLSX.read(data, { type: "buffer", cellDates: true });
  const name = wb.SheetNames[0];
  if (!name) return [];
  const sheet = wb.Sheets[name];
  const byHeader = XLSX.utils.sheet_to_json(sheet, {
    defval: "",
    raw: true,
  }) as Record<string, unknown>[];
  const matrix = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
    raw: true,
  }) as unknown[][];

  // Columna AC (índice 28): tipo de asiento (vacío=mercadería, S=servicio).
  // Se adjunta aunque la planilla no tenga encabezado en esa columna.
  return byHeader.map((row, i) => {
    const rawRow = matrix[i + 1] || [];
    const ac = rawRow[MARANGATU_COL_AC_INDEX];
    const acText =
      ac == null || ac === ""
        ? ""
        : typeof ac === "string" || typeof ac === "number"
          ? String(ac).trim()
          : String(ac).trim();
    return { ...row, __COL_AC: acText };
  });
}
