import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

/** Índice 0-based de la columna AC (Excel). */
export const MARANGATU_COL_AC_INDEX = 28;

type XlsxModule = typeof import("xlsx");

let cachedXlsx: XlsxModule | null = null;

/**
 * Carga SheetJS desde vendor/ (embebido en el repo).
 * Usa process.cwd() porque Turbopack/Next a veces rompe import.meta.url
 * (queda "unknown") y createRequire falla.
 */
function loadXlsx(): XlsxModule {
  if (cachedXlsx) return cachedXlsx;
  const vendorFile = join(process.cwd(), "vendor/xlsx/xlsx.full.min.js");
  if (!existsSync(vendorFile)) {
    throw new Error(
      `No está el lector Excel embebido en ${vendorFile}. Verificá que exista vendor/xlsx tras git pull.`,
    );
  }
  try {
    // Anclar require al package.json del proyecto (estable bajo Next/Turbopack).
    const require = createRequire(join(process.cwd(), "package.json"));
    cachedXlsx = require(vendorFile) as XlsxModule;
    return cachedXlsx;
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    throw new Error(
      `No se pudo cargar el lector Excel embebido (${vendorFile}). Detalle: ${detail}`,
    );
  }
}

function cellToJsonValue(v: unknown): string | number | boolean | null {
  if (v == null) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
    return v;
  }
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // Preferir DD/MM/AAAA si es fecha pura (sin hora útil).
    const iso = v.toISOString();
    if (iso.endsWith("T00:00:00.000Z")) {
      const [y, m, d] = iso.slice(0, 10).split("-");
      return `${d}/${m}/${y}`;
    }
    return iso.slice(0, 10);
  }
  if (typeof v === "object" && v && "result" in (v as object)) {
    return cellToJsonValue((v as { result?: unknown }).result);
  }
  const s = String(v).trim();
  return s || null;
}

function acFromRow(
  rawRow: unknown[],
  headerRow: unknown[],
  byHeader: Record<string, unknown>,
): string {
  const fromIndex = rawRow[MARANGATU_COL_AC_INDEX];
  if (fromIndex != null && String(fromIndex).trim() !== "") {
    return String(fromIndex).trim();
  }
  // Encabezado vacío en AC → SheetJS usa __EMPTY / __EMPTY_N
  const headerAtAc = String(headerRow[MARANGATU_COL_AC_INDEX] ?? "").trim();
  if (!headerAtAc) {
    for (const key of ["__EMPTY", "__EMPTY_1", "__EMPTY_2", ""]) {
      const v = byHeader[key];
      if (v != null && String(v).trim() !== "") return String(v).trim();
    }
  }
  return "";
}

/** Solo servidor: lee la primera hoja a filas por encabezado. */
export function rowsFromWorkbookBuffer(
  data: ArrayBuffer | Uint8Array | Buffer,
): Record<string, unknown>[] {
  const XLSX = loadXlsx();
  let wb: ReturnType<XlsxModule["read"]>;
  try {
    wb = XLSX.read(data, { type: "buffer", cellDates: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`No se pudo abrir el Excel (${msg}).`);
  }
  const name = wb.SheetNames[0];
  if (!name) return [];
  const sheet = wb.Sheets[name];
  const matrix = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: "",
    raw: true,
  }) as unknown[][];
  if (!matrix.length) return [];
  const headerRow = (matrix[0] || []) as unknown[];

  const byHeader = XLSX.utils.sheet_to_json(sheet, {
    defval: "",
    raw: true,
  }) as Record<string, unknown>[];

  // Columna AC (índice 28): tipo de asiento (vacío=mercadería, S=servicio).
  // Se adjunta aunque la planilla no tenga encabezado en esa columna.
  return byHeader.map((row, i) => {
    const rawRow = (matrix[i + 1] || []) as unknown[];
    const acText = acFromRow(rawRow, headerRow, row);
    const normalized: Record<string, unknown> = { __COL_AC: acText, __ROW_NUMBER: Number(row.__rowNum ?? (i + 1)) + 1 };
    for (const [k, v] of Object.entries(row)) {
      if (k === "__COL_AC") continue;
      normalized[k] = cellToJsonValue(v) ?? "";
    }
    return normalized;
  });
}
