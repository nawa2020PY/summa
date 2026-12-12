/**
 * Listas de registros: títulos de columna fijos junto con los filtros de cabecera.
 * Uso: npx tsx tests/test_records_list_header.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const list = readFileSync(join(root, "src/components/summa/records-list.tsx"), "utf8");
const tree = readFileSync(join(root, "src/components/summa/account-tree.tsx"), "utf8");

assert.ok(
  list.includes(
    "flex min-h-0 flex-1 flex-col overflow-auto px-4 pb-4 [&>*:first-child]:mt-4",
  ),
  "el cuerpo de la lista es el área que se desplaza, sin hueco superior al fijar títulos",
);
assert.equal(
  list.includes("overflow-auto p-4"),
  false,
  "el padding superior del área desplazable dejaría ver filas sobre los títulos",
);
assert.ok(
  list.includes('className="shrink-0 border-b border-black/5 bg-white/80 backdrop-blur"'),
  "los filtros de cabecera quedan fuera del desplazamiento",
);
assert.equal(
  list.includes('className="overflow-hidden rounded-xl border border-black/10 bg-white shadow-sm"'),
  false,
  "el contenedor de la tabla no debe bloquear el encabezado fijo",
);
assert.ok(list.includes("overflow-visible rounded-xl border border-black/10 bg-white shadow-sm"));
assert.ok(
  list.includes(
    "sticky top-0 z-[2] bg-[oklch(0.90_0.025_210)] px-2.5 py-2 font-semibold tracking-wide",
  ),
  "cada título de columna queda fijo al desplazar",
);
assert.ok(list.includes("Acciones"));
assert.ok(list.includes("Filtrar"));
assert.ok(
  (list.match(/sticky top-0 z-\[2\]/g) || []).length >= 3,
  "títulos, acciones y tablas simples quedan fijos",
);
assert.ok(tree.includes("sticky top-0 z-[2]"));
assert.ok(tree.includes("Código"));

console.log("OK listas: títulos de columna fijos con los filtros de cabecera");
