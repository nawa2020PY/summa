/**
 * Personas: Encabezado con Tipo, RUC y Nombre en una sola fila.
 * Uso: npx tsx tests/test_personas_layout.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const page = readFileSync(
  join(process.cwd(), "src/app/app/personas/page.tsx"),
  "utf8",
);

assert.ok(page.includes("Nueva persona"));
assert.ok(page.includes("RUC / documento"));

const rowStart = page.indexOf('flex w-full flex-nowrap items-end gap-x-3');
assert.ok(rowStart > 0, "fila Tipo/RUC/Nombre");
const direccionIdx = page.indexOf("<Label>Dirección</Label>", rowStart);
assert.ok(direccionIdx > rowStart);
const row = page.slice(rowStart, direccionIdx);
assert.ok(row.includes("<Label>Tipo</Label>"));
assert.ok(row.includes("<Label>RUC / documento</Label>"));
assert.ok(row.includes("<Label>Nombre</Label>"));
assert.ok(
  row.indexOf("<Label>Tipo</Label>") <
    row.indexOf("<Label>RUC / documento</Label>") &&
    row.indexOf("<Label>RUC / documento</Label>") <
      row.indexOf("<Label>Nombre</Label>"),
);
assert.ok(row.includes("flex-1"), "Nombre debe ocupar el espacio sobrante");
assert.ok(!row.includes("max-w-xl"));

console.log("OK personas layout: Tipo, RUC y Nombre en una fila");
