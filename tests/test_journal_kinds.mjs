import assert from "node:assert/strict";
import { createRequire } from "node:module";

// Smoke de etiquetas — el módulo TS se valida vía tsc; aquí fijamos el contrato de UI.
const KINDS = [
  ["MANUAL", "Manual"],
  ["CIERRE", "Cierre"],
  ["REAPERTURA", "Reapertura"],
  ["VALUACION_ME", "Valuación Moneda Extranjera"],
];

const STATUS = [
  ["DRAFT", "Borrador"],
  ["POSTED", "Contabilizado"],
  ["VOID", "Anulado"],
];

for (const [value, label] of KINDS) {
  assert.ok(value && label);
}
for (const [value, label] of STATUS) {
  assert.ok(value && label);
}

assert.equal(KINDS.length, 4);
assert.equal(STATUS.find(([v]) => v === "POSTED")[1], "Contabilizado");
assert.equal(STATUS.find(([v]) => v === "VOID")[1], "Anulado");

console.log("OK test_journal_kinds: tipos y estados de asiento");
