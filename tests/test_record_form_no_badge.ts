/**
 * RecordFormShell no muestra badge azul (la cabecera de ventana alcanza).
 * Uso: npx tsx tests/test_record_form_no_badge.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const shell = readFileSync(join(root, "src/components/summa/record-form.tsx"), "utf8");

assert.ok(shell.includes("RecordFormShell"));
assert.ok(
  !shell.includes("inline-flex rounded-lg bg-[oklch(0.55_0.1_230)]"),
  "no debe renderizar el badge azul",
);
assert.ok(shell.includes("badge?: string"), "badge queda opcional/deprecated");
assert.ok(
  shell.includes("cabecera de la ventana ya identifica") ||
    shell.includes("@deprecated"),
  "documentar que el badge no se muestra",
);
assert.ok(shell.includes("tabExtras"), "slot a la derecha de pestañas");

console.log("OK: RecordFormShell sin badge azul en formularios");
