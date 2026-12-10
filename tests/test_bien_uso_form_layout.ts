/**
 * Ficha Bien de uso: Grupo+Código+Descripción en una fila; Proveedor ancho;
 * Baja+fecha en línea propia (edición).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(
  join(process.cwd(), "src/app/app/bienes-uso/page.tsx"),
  "utf8",
);

const editorStart = src.indexOf("function AssetEditor");
const editorEnd = src.indexOf("function BienesUsoWorkspace");
assert.ok(editorStart > 0 && editorEnd > editorStart, "AssetEditor presente");
const editor = src.slice(editorStart, editorEnd);

assert.ok(editor.includes('w-72'), "Grupo un poco más ancho (w-72)");
assert.ok(editor.includes('w-56'), "Descripción más corta (w-56)");

const grupo = editor.indexOf("<Label>Grupo</Label>");
const codigo = editor.indexOf("<Label>Código</Label>");
const descripcion = editor.indexOf("<Label>Descripción</Label>");
assert.ok(grupo > 0 && codigo > grupo && descripcion > codigo);

const firstRow = editor.slice(
  editor.lastIndexOf("flex flex-wrap items-end", grupo),
  descripcion + 60,
);
assert.ok(
  firstRow.includes("<Label>Grupo</Label>") &&
    firstRow.includes("<Label>Código</Label>") &&
    firstRow.includes("<Label>Descripción</Label>"),
  "Grupo, Código y Descripción en la misma fila",
);
assert.ok(
  !firstRow.includes("Dar de Baja"),
  "Baja no va en la fila de Grupo/Código/Descripción",
);

const baja = editor.indexOf("Dar de Baja");
const fechaBaja = editor.indexOf("<Label>Fecha de baja</Label>");
assert.ok(baja > 0 && fechaBaja > baja);
const bajaRow = editor.slice(
  editor.lastIndexOf("flex flex-wrap items-end", baja),
  fechaBaja + 40,
);
assert.ok(
  bajaRow.includes("Dar de Baja") && bajaRow.includes("Fecha de baja"),
  "Dar de Baja y Fecha de baja en la misma línea",
);

assert.ok(
  editor.includes("basis-[28rem]") || editor.includes("min-w-[16rem]"),
  "Proveedor más ancho",
);

const factura = editor.indexOf("<Label>Factura</Label>");
const vencimiento = editor.indexOf("<Label>Vencimiento</Label>");
const facturaRow = editor.slice(
  editor.lastIndexOf("flex flex-wrap items-end", factura),
  vencimiento + 40,
);
assert.ok(
  facturaRow.includes("<Label>Fecha</Label>") &&
    facturaRow.includes("<Label>Timbrado</Label>"),
  "Factura/Fecha/Timbrado/Vencimiento en fila densa",
);

console.log("OK test_bien_uso_form_layout: fila 1 Grupo+Código+Desc, Baja en línea, Proveedor ancho");
