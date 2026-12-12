/**
 * Listas de facturas de venta y compra: el total usa la moneda del registro.
 * Uso: npx tsx tests/test_invoice_list_currency.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { formatInvoiceListAmount, formatPyg } from "../src/lib/money";

const pyg = formatInvoiceListAmount(7200000, "PYG");
assert.equal(pyg, formatPyg(7200000));
assert.ok(pyg.includes("Gs."));

const empty = formatInvoiceListAmount(110000, "");
assert.equal(empty, formatPyg(110000));

const usd = formatInvoiceListAmount(3300, "USD");
assert.ok(usd.includes("USD"), usd);
assert.ok(!usd.includes("Gs."), usd);
assert.ok(usd.includes("3.300"), usd);

const usdDec = formatInvoiceListAmount(3300.5, "usd");
assert.ok(usdDec.includes("USD"), usdDec);
assert.ok(usdDec.includes("3.300,5"), usdDec);

const eur = formatInvoiceListAmount(1250.25, "EUR");
assert.ok(eur.includes("EUR"), eur);
assert.ok(!eur.includes("Gs."), eur);
assert.ok(eur.includes("1.250,25"), eur);

const brl = formatInvoiceListAmount(80, "BRL");
assert.ok(brl.includes("BRL"), brl);
assert.ok(!brl.includes("Gs."), brl);

const ars = formatInvoiceListAmount(1500.75, "ARS");
assert.ok(ars.includes("ARS"), ars);
assert.ok(ars.includes("1.500,75"), ars);

const unknown = formatInvoiceListAmount(10, "XXX");
assert.ok(unknown.includes("XXX") || unknown.includes("10"), unknown);

const sales = readFileSync(
  join(process.cwd(), "src/app/app/movimientos/facturas/ventas/page.tsx"),
  "utf8",
);
const purchases = readFileSync(
  join(process.cwd(), "src/app/app/movimientos/facturas/compras/page.tsx"),
  "utf8",
);

for (const [label, page] of [
  ["ventas", sales],
  ["compras", purchases],
] as const) {
  assert.ok(
    page.includes("formatInvoiceListAmount(r.total, r.currency)"),
    `${label}: el total de la lista usa la moneda del registro`,
  );
  assert.equal(
    page.includes("cell: (r) => formatPyg(r.total)"),
    false,
    `${label}: el total de la lista no debe forzar guaraníes`,
  );
}

console.log("OK listas de facturas: total según la moneda del registro");
