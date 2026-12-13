/**
 * Altura uniforme de campos y bloque de IVA junto a los montos.
 * Uso: npx tsx tests/test_invoice_field_layout.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const pages = [
  "src/app/app/movimientos/facturas/compras/page.tsx",
  "src/app/app/movimientos/facturas/ventas/page.tsx",
  "src/app/app/movimientos/nc/compras/page.tsx",
  "src/app/app/movimientos/nc/ventas/page.tsx",
];

const grid = readFileSync(
  join(root, "src/components/summa/invoice-amounts-grid.tsx"),
  "utf8",
);
assert.ok(
  grid.includes('className="flex flex-nowrap items-start gap-x-3"'),
  "montos en una sola fila de columnas sin wrap",
);
const order = ["Grav. 10%", "I.V.A. 10%", "Valor Bruto", "Valor Total", "Redondeo"].map((t) =>
  grid.indexOf(t),
);
assert.ok(
  order.every((n) => n > 0) && order.every((n, i) => i === 0 || n > order[i - 1]),
  "columnas: Grav., I.V.A., Valor Bruto / Valor Total / Redondeo",
);
assert.ok(!grid.includes("max-w-3xl grid-cols-1"), "sin grilla angosta de montos");

for (const page of pages) {
  const src = readFileSync(join(root, page), "utf8");
  assert.ok(src.includes("<InvoiceAmountsGrid"), `${page}: usa el bloque de montos compartido`);
  assert.ok(
    !src.includes("sm:grid-cols-[auto_auto]"),
    `${page}: sin la grilla angosta anterior de montos`,
  );
  assert.ok(!src.includes("px-2 py-2 text-sm"), `${page}: selects con la altura de los inputs`);
  assert.ok(src.includes("h-8 rounded-md border border-black/10 bg-white"), page);
  assert.ok(!src.includes("flex h-9 w-36"), `${page}: importes de solo lectura con la misma altura`);
}

const input = readFileSync(join(root, "src/components/ui/input.tsx"), "utf8");
assert.ok(input.includes("h-8"), "los inputs miden h-8");

console.log("OK layout: misma altura y IVA junto a los montos y mismo orden en facturas y NC");
