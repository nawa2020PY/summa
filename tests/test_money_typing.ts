/**
 * Separador de miles al tipear importes (es-PY).
 * Uso: npx tsx tests/test_money_typing.ts
 */
import assert from "node:assert/strict";
import {
  formatMoneyDisplay,
  formatMoneyTyping,
  parseMoneyInput,
} from "../src/lib/money";

assert.equal(formatMoneyTyping("1100000"), "1.100.000");
assert.equal(formatMoneyTyping("1.100.000"), "1.100.000");
assert.equal(formatMoneyTyping("56"), "56");
assert.equal(formatMoneyTyping("-150"), "-150");
assert.equal(parseMoneyInput("1.100.000"), 1100000);
assert.equal(parseMoneyInput("-1.250"), -1250);
assert.equal(parseMoneyInput("72397,75"), 72397.75);
assert.equal(parseMoneyInput("72.397,75"), 72397.75);
// Excel/JS serializa el decimal con punto; no debe leerse como miles.
assert.equal(parseMoneyInput("72397.75"), 72397.75);
assert.equal(parseMoneyInput("98.850"), 98850);
assert.equal(formatMoneyDisplay(1100000), "1.100.000");

console.log("OK: formatMoneyTyping / parseMoneyInput es-PY");
