/**
 * Ficha Bien de uso: layout compacto (grupo angosto, código+descripción juntos,
 * factura/timbrado y costos en filas densas).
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

assert.ok(editor.includes('w-64'), "Grupo con ancho compacto w-64");
assert.ok(!editor.includes("max-w-xl"), "sin Grupo/Descripción a max-w-xl");

const codigo = editor.indexOf("<Label>Código</Label>");
const descripcion = editor.indexOf("<Label>Descripción</Label>");
assert.ok(codigo > 0 && descripcion > codigo, "Código antes que Descripción");

const rowAroundCodigo = editor.slice(
  editor.lastIndexOf("flex flex-wrap items-end", codigo),
  descripcion + 80,
);
assert.ok(
  rowAroundCodigo.includes("<Label>Código</Label>") &&
    rowAroundCodigo.includes("<Label>Descripción</Label>"),
  "Código y Descripción en la misma fila flex",
);

const factura = editor.indexOf("<Label>Factura</Label>");
const vencimiento = editor.indexOf("<Label>Vencimiento</Label>");
const facturaRow = editor.slice(
  editor.lastIndexOf("flex flex-wrap items-end", factura),
  vencimiento + 40,
);
assert.ok(
  facturaRow.includes("<Label>Fecha</Label>") &&
    facturaRow.includes("<Label>Timbrado</Label>") &&
    facturaRow.includes("<Label>Vencimiento</Label>"),
  "Factura, Fecha, Timbrado y Vencimiento en la misma fila",
);

const cantidad = editor.indexOf("<Label>Cantidad</Label>");
const computar = editor.indexOf("<Label>Computar Desde</Label>");
const costosRow = editor.slice(
  editor.lastIndexOf("flex flex-wrap items-end", cantidad),
  computar + 40,
);
assert.ok(
  costosRow.includes("Costo Total Fiscal sin IVA") &&
    costosRow.includes("Vida Útil Cont.") &&
    costosRow.includes("Costo Total Contable sin IVA") &&
    costosRow.includes("Computar Desde"),
  "Cantidad, costos, vida útil y Computar Desde en fila densa",
);

assert.ok(editor.includes("space-y-2"), "espaciado vertical compacto");
assert.ok(editor.includes("Dar de Baja"), "baja en edición");

console.log("OK test_bien_uso_form_layout: ficha compacta sin scroll excesivo");
