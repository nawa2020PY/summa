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
];

for (const page of pages) {
  const src = readFileSync(join(root, page), "utf8");
  assert.ok(
    src.includes("sm:grid-cols-[auto_auto]"),
    `${page}: IVA pegado a los montos`,
  );
  assert.ok(src.includes("gap-x-3"), `${page}: separación corta entre montos e IVA`);
  assert.ok(
    !src.includes("gap-x-8 gap-y-2 sm:grid-cols-2"),
    `${page}: ya no separa el IVA en la mitad del formulario`,
  );
  assert.ok(!src.includes("px-2 py-2 text-sm"), `${page}: selects con la altura de los inputs`);
  assert.ok(src.includes("h-8 rounded-md border border-black/10 bg-white"), page);
  assert.ok(!src.includes("flex h-9 w-36"), `${page}: importes de solo lectura con la misma altura`);
  assert.ok(src.includes("flex h-8 w-36"), page);
}

const input = readFileSync(join(root, "src/components/ui/input.tsx"), "utf8");
assert.ok(input.includes("h-8"), "los inputs miden h-8");

console.log("OK layout: misma altura y IVA junto a los montos");
