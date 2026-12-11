/**
 * DV RUC Paraguay (DNIT / módulo 11).
 * Uso: npx tsx tests/test_ruc.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeRuc, rucCheckDigit } from "../src/lib/ruc";

// Caso reportado: 80008666 → DV 0 (no 1)
assert.equal(rucCheckDigit("80008666"), 0);
assert.equal(normalizeRuc("80008666").formatted, "80008666-0");
assert.equal(normalizeRuc("80008666-1").formatted, "80008666-0");
assert.match(String(normalizeRuc("80008666-1").message), /corregido a 0/i);

// Resto 0 → DV 0
assert.equal(rucCheckDigit("80074853"), 0);

// Resto > 1 → 11 - resto
assert.equal(rucCheckDigit("3492063"), 3);
assert.equal(rucCheckDigit("6112196"), 7);

// Sin DV → lo calcula
assert.deepEqual(normalizeRuc("80008666"), {
  ok: true,
  formatted: "80008666-0",
});

// DV correcto → queda igual
assert.deepEqual(normalizeRuc("80008666-0"), {
  ok: true,
  formatted: "80008666-0",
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
const contadoIdx = editor.indexOf('tab === "contado"');
const mercIdx = editor.indexOf("Se proponen mercaderías y gastos");
assert.ok(contadoIdx > 0 && mercIdx > contadoIdx);
assert.ok(editor.includes("document: dv.formatted"));
assert.ok(editor.includes("Al abrir edición/alta, normalizar DV DNIT"));

console.log("OK test_ruc: DV DNIT (resto 0/1 → 0) + editor Persona");
