/**
 * DV RUC Paraguay (DNIT / módulo 11).
 * Uso: npx tsx tests/test_ruc.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeRuc, rucCheckDigit } from "../src/lib/ruc";

assert.equal(rucCheckDigit("80008666"), 1);
assert.equal(rucCheckDigit("80012345"), 1);
assert.equal(rucCheckDigit("3492063"), 3);

// Sin DV → lo calcula
assert.deepEqual(normalizeRuc("80008666"), {
  ok: true,
  formatted: "80008666-1",
});

// DV incorrecto → corrige al de DNIT
const fixed = normalizeRuc("80008666-9");
assert.equal(fixed.ok, true);
assert.equal(fixed.formatted, "80008666-1");
assert.match(String(fixed.message), /corregido/i);

// DV correcto → queda igual
assert.deepEqual(normalizeRuc("80008666-1"), {
  ok: true,
  formatted: "80008666-1",
});

const editor = readFileSync(
  join(process.cwd(), "src/components/summa/party-editor.tsx"),
  "utf8",
);
assert.ok(editor.includes("normalizeRuc"));
assert.ok(editor.includes("applyDocumentDv"));
assert.ok(editor.includes("onBlur"));
assert.ok(editor.includes("<Label>Documento</Label>"));
assert.ok(editor.includes("Se proponen mercaderías y gastos"));
assert.ok(editor.includes('tab === "contado"'));
assert.ok(editor.includes('tab === "credito"'));
// Texto de asientos en pestañas Contado/Crédito, no solo en encabezado
const contadoIdx = editor.indexOf('tab === "contado"');
const mercIdx = editor.indexOf("Se proponen mercaderías y gastos");
assert.ok(contadoIdx > 0 && mercIdx > contadoIdx);
assert.ok(editor.includes("document: dv.formatted"));
assert.ok(editor.includes("Al abrir edición/alta, normalizar DV DNIT"));

console.log("OK test_ruc: DV DNIT + editor Persona corrige documento");
