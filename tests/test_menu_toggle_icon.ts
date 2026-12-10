import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const shell = readFileSync(join(process.cwd(), "src/components/summa/app-shell.tsx"), "utf8");

assert.ok(shell.includes("function MenuToggleIcon"), "MenuToggleIcon definido");
assert.ok(shell.includes("<MenuToggleIcon"), "botón usa MenuToggleIcon");
assert.ok(shell.includes("border-teal-200/55"), "borde claro del cuadro");
assert.ok(shell.includes("rounded-xl"), "esquinas redondeadas del botón");
assert.ok(shell.includes("bg-white"), "barras blancas");
assert.ok(!shell.includes("PanelLeftOpen"), "sin icono PanelLeftOpen");
assert.ok(!shell.includes("PanelLeftClose"), "sin icono PanelLeftClose");

console.log("ok: icono hamburguesa para mostrar/ocultar menú");
