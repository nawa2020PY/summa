/**
 * Acceso tipado al SheetJS vendored (tests y utilidades de servidor).
 * No importar desde componentes cliente.
 */
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const vendorFile = join(process.cwd(), "vendor/xlsx/xlsx.full.min.js");

const XLSX = require(vendorFile) as typeof import("xlsx");
export default XLSX;
export const utils = XLSX.utils;
export const read = XLSX.read;
export const write = XLSX.write;
