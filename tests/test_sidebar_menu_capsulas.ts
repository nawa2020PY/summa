import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const shell = readFileSync(join(root, "src/components/summa/app-shell.tsx"), "utf8");

assert.ok(existsSync(join(root, "public/brand/summa-logo.png")), "logo completo presente");
assert.ok(shell.includes('/brand/summa-logo.png'), "header usa logo estilo A");
assert.ok(!shell.includes('/brand/summa-mark.png'), "no usa marca compacta del B en header");

assert.ok(shell.includes("function NavCapsule"), "cápsulas NavCapsule");
assert.ok(shell.includes('label="Maestros"'), "cápsula Maestros");
assert.ok(shell.includes('label="Movimientos"'), "cápsula Movimientos");
assert.ok(shell.includes('label="Rutinas"'), "cápsula Rutinas");
assert.ok(shell.includes('label="Informes"'), "cápsula Informes");
assert.ok(
  shell.includes("Importar Documentos Marangatu"),
  "submenú Importar Documentos Marangatu",
);
assert.ok(
  shell.includes("/app/rutinas/importar-documentos-marangatu"),
  "ruta unificada Marangatu",
);
assert.ok(
  !shell.includes("Importar Compras desde Marangatu"),
  "sin submenú viejo de compras Marangatu",
);
assert.ok(
  !shell.includes("Importar Retenciones Marangatu"),
  "sin submenú viejo de retenciones Marangatu",
);
const rutinasIdx = shell.indexOf('label="Rutinas"');
const informesIdx = shell.indexOf('label="Informes"');
assert.ok(
  rutinasIdx > 0 && informesIdx > rutinasIdx,
  "Rutinas debe ir por encima de Informes",
);

assert.ok(shell.includes("border-l border-sky-400/35"), "submenú profundo con riel");
assert.ok(shell.includes("rounded-full border border-white/10"), "empresa en chip cápsula");

assert.ok(!shell.includes("function NavSection"), "NavSection plano reemplazado");
assert.ok(!shell.includes("Contabilidad Paraguay"), "sin subtítulo texto viejo");

console.log("ok: menú B (cápsulas) + logo A");
