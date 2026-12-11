/**
 * Campos en modo lectura: contraste igual a «Valor Bruto» (sin opacity baja).
 * Uso: npx tsx tests/test_readonly_contrast.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

const input = readFileSync(join(root, "src/components/ui/input.tsx"), "utf8");
assert.ok(input.includes("disabled:opacity-100"));
assert.ok(input.includes("disabled:bg-black/[0.04]"));
assert.ok(input.includes("disabled:text-foreground"));
assert.ok(input.includes("-webkit-text-fill-color"));
assert.ok(!input.includes("disabled:opacity-50"));

const globals = readFileSync(join(root, "src/app/globals.css"), "utf8");
assert.ok(globals.includes("input:disabled"));
assert.ok(globals.includes("select:disabled"));
assert.ok(globals.includes("opacity: 1 !important"));
assert.ok(globals.includes("-webkit-text-fill-color"));

const select = readFileSync(join(root, "src/components/ui/select.tsx"), "utf8");
assert.ok(select.includes("disabled:opacity-100"));
assert.ok(select.includes("disabled:bg-black/[0.04]"));

const searchable = readFileSync(
  join(root, "src/components/summa/searchable-select.tsx"),
  "utf8",
);
assert.ok(searchable.includes("bg-black/[0.04]"));
assert.ok(!searchable.includes('disabled && "opacity-50"'));

const compras = readFileSync(
  join(root, "src/app/app/movimientos/facturas/compras/page.tsx"),
  "utf8",
);
assert.ok(compras.includes("Valor Bruto"));
assert.ok(compras.includes("bg-black/[0.04]"));

console.log("OK readonly contrast: Input/select/globals sin texto lavado");
