/**
 * Encabezado del asiento: Tipo, Origen, Fecha y Total en una sola fila; Detalle abajo.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(process.cwd(), "src/app/app/asientos/page.tsx"), "utf8");
const block = src.slice(src.indexOf('tab === "encabezado"'), src.indexOf('tab === "cuentas"'));

assert.ok(block.includes("Tipo de asiento"));
assert.ok(block.includes("Origen"));
assert.ok(block.includes("Fecha"));
assert.ok(block.includes("Total"));
assert.ok(block.includes("Detalle"));

const firstRow = block.indexOf("flex flex-wrap items-end");
const detalle = block.indexOf("<Label>Detalle</Label>");
assert.ok(firstRow > 0 && detalle > firstRow, "Detalle debajo de la fila de campos");

const tipo = block.indexOf("Tipo de asiento");
const fecha = block.indexOf("<Label>Fecha</Label>");
const total = block.indexOf("<Label>Total</Label>");
assert.ok(tipo < fecha && fecha < total && total < detalle, "orden Tipo→…→Fecha→Total→Detalle");

// Una sola fila de campos compactos (no dos bloques flex separados antes de Detalle)
const flexBlocksBeforeDetalle = block
  .slice(0, detalle)
  .match(/flex flex-wrap/g);
assert.equal(
  flexBlocksBeforeDetalle?.length,
  1,
  "Fecha/Total deben estar en la misma fila que Tipo/Origen",
);

console.log("OK test_asiento_encabezado_layout: una fila + Detalle abajo");
