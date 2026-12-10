import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(process.cwd(), "src/app/app/grupos-bienes/page.tsx"), "utf8");
const start = src.indexOf("Regla fiscal por actividad");
const end = src.indexOf("<RecordFinderModal", start);
assert.ok(start > 0 && end > start, "bloque de reglas fiscal");
const block = src.slice(start, end);

assert.ok(block.includes("flex flex-wrap items-end"));
assert.ok(block.includes('type="checkbox"'));
assert.ok(block.includes("Vida útil (años)"));
assert.ok(block.includes("Valor residual fiscal (%)"));
assert.ok(block.includes("Norma"));
assert.ok(block.includes("Vigente desde"));
assert.ok(block.includes("Vigente hasta"));

// Campos compactos en la misma fila que el checkbox (no bloque mt-2 debajo).
assert.ok(!block.includes("mt-2 flex flex-wrap items-end gap-3"));
assert.ok(block.includes('className="mt-0.5 h-8 w-20"'));
assert.ok(block.includes('className="mt-0.5 h-8 w-24"'));
assert.ok(block.includes('className="mt-0.5 h-8 w-44"'));
assert.ok(block.includes('className="mt-0.5 h-8 w-36"'));

const rowClass = block.indexOf("flex flex-wrap items-end gap-x-3 gap-y-2");
const checkbox = block.indexOf('type="checkbox"', rowClass);
const vidaLabel = block.indexOf("Vida útil (años)", checkbox);
const residualLabel = block.indexOf("Valor residual fiscal (%)", vidaLabel);
const normaLabel = block.indexOf(">Norma<", residualLabel);
const desdeLabel = block.indexOf("Vigente desde", normaLabel > 0 ? normaLabel : residualLabel);
const hastaLabel = block.indexOf("Vigente hasta", desdeLabel);
assert.ok(rowClass > 0, "fila flex de la regla");
assert.ok(
  checkbox > rowClass &&
    vidaLabel > checkbox &&
    residualLabel > vidaLabel &&
    desdeLabel > residualLabel &&
    hastaLabel > desdeLabel,
  "checkbox y campos en orden en la misma fila",
);

console.log("ok: regla fiscal en una sola fila");
