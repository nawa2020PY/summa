import assert from "node:assert/strict";
import {
  MONTH_LABELS,
  QUOTE_CURRENCIES,
  currencyLabel,
  daysInMonth,
  periodLabel,
} from "../src/lib/currencies";

assert.equal(QUOTE_CURRENCIES[0].code, "USD");
assert.equal(MONTH_LABELS.length, 12);
assert.equal(daysInMonth(2026, 2), 28);
assert.equal(daysInMonth(2024, 2), 29);
assert.equal(daysInMonth(2026, 12), 31);
assert.equal(periodLabel(2026, 12), "12/2026");
assert.ok(currencyLabel("USD").includes("Dólar"));

console.log("OK test_currencies: meses, días y monedas");
