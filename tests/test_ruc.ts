/**
 * DV RUC Paraguay (DNIT / módulo 11, alfanumérico).
 * Uso: npx tsx tests/test_ruc.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  normalizeRuc,
  rucBaseToDigitString,
  rucCheckDigit,
} from "../src/lib/ruc";

// Caso reportado: 80008666 → DV 0
assert.equal(rucCheckDigit("80008666"), 0);
assert.equal(normalizeRuc("80008666").formatted, "80008666-0");
assert.equal(normalizeRuc("80008666-1").formatted, "80008666-0");

// Manual SIFEN: 44444401 → 7
assert.equal(rucCheckDigit("44444401"), 7);
assert.equal(normalizeRuc("44444401").formatted, "44444401-7");

assert.equal(rucCheckDigit("80012345"), 0);
assert.equal(rucCheckDigit("3492063"), 3);
assert.equal(rucCheckDigit("80133589"), 2);

// Letras → ASCII (A=65)
assert.equal(rucBaseToDigitString("1234567A"), "123456765");
assert.equal(rucBaseToDigitString("A1234567"), "651234567");

// Cédula con letra terminal: mismo DV que sobre la expansión ASCII
const withLetter = "1234567A";
assert.equal(
  rucCheckDigit(withLetter),
  rucCheckDigit(rucBaseToDigitString(withLetter)),
);
const letterNorm = normalizeRuc("1234567A");
assert.equal(letterNorm.ok, true);
assert.match(String(letterNorm.formatted), /^1234567A-\d$/);

// DV incorrecto con letra → corrige
const wrongLetter = normalizeRuc(`1234567A-9`);
assert.equal(wrongLetter.ok, true);
assert.equal(wrongLetter.formatted, `1234567A-${rucCheckDigit("1234567A")}`);
assert.match(String(wrongLetter.message), /corregido/i);

const editor = readFileSync(
  join(process.cwd(), "src/components/summa/party-editor.tsx"),
  "utf8",
);
assert.ok(editor.includes("normalizeRuc"));
assert.ok(editor.includes("applyDocumentDv"));

console.log("OK test_ruc: DNIT numérico + letras (ASCII) + pesos 2..11");
