import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const shell = readFileSync(join(process.cwd(), "src/components/summa/app-shell.tsx"), "utf8");

assert.ok(shell.includes("min-h-0"), "cadena flex con min-h-0 para scroll");
assert.ok(shell.includes("overflow-y-auto"), "nav scrolleable");
assert.ok(shell.includes("overscroll-contain"), "overscroll contenido en el nav");
assert.ok(shell.includes('shrink-0 rounded-xl border'), "cápsulas shrink-0 en flujo");
assert.ok(!shell.includes('overflow-hidden rounded-xl border border-white/8'), "sin overflow-hidden que recorte hijos en cápsula");
assert.ok(shell.includes("movimientos: false"), "acordeón: al abrir una cápsula se cierran las otras");
assert.ok(shell.includes("rutinas: false"), "acordeón incluye Rutinas");
assert.ok(shell.includes("rutinas: !g.rutinas"), "toggle de Rutinas");
assert.ok(shell.includes("useState(childActive)"), "subgrupos cerrados salvo ruta activa");

console.log("ok: menú lateral scrolleable sin solapamiento");
