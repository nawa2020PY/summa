/**
 * Separador de miles al tipear importes (es-PY).
 * Uso: npx tsx tests/test_money_typing.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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

// Moneda extranjera: coma decimal + miles con punto
assert.equal(formatMoneyTyping("130183,2502", { decimals: 4 }), "130.183,2502");
assert.equal(formatMoneyTyping("130.183,25", { decimals: 4 }), "130.183,25");
assert.equal(formatMoneyTyping("130183,", { decimals: 4 }), "130.183,");
assert.equal(parseMoneyInput("130.183,2502"), 130183.2502);
assert.equal(
  formatMoneyDisplay(130183.2502, { decimals: 4 }),
  "130.183,2502",
);

const moneySrc = readFileSync(
  join(__dirname, "../src/lib/money.ts"),
  "utf8",
);
assert.ok(moneySrc.includes("moneyDecimalsForCurrency"));
assert.ok(moneySrc.includes("decimals"));

const inputSrc = readFileSync(
  join(__dirname, "../src/components/summa/money-input.tsx"),
  "utf8",
);
assert.ok(inputSrc.includes("decimals"));

const hook = readFileSync(
  join(__dirname, "../src/hooks/use-invoice-exchange-rate.ts"),
  "utf8",
);
assert.ok(hook.includes("showAppAlert"));
assert.ok(hook.includes("Cotización no encontrada"));
assert.ok(!hook.includes("useState"));

console.log("OK: formatMoneyTyping / parseMoneyInput es-PY + decimales ME");
