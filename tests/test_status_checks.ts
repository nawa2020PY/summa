/**
 * Checks Contabilizado/Anulado: casilla verde con ✓; texto neutro; uso global.
 * Uso: npx tsx tests/test_status_checks.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const component = readFileSync(
  join(root, "src/components/summa/status-checks.tsx"),
  "utf8",
);
assert.ok(component.includes("JournalStatusChecks"));
assert.ok(component.includes("StatusCheck"));
assert.ok(component.includes("bg-emerald-600"));
assert.ok(component.includes("✓"));
assert.ok(component.includes('status === "POSTED" || status === "VOID"'));
assert.ok(component.includes('status === "VOID"'));
assert.ok(!component.includes("text-emerald-700"));

const compras = readFileSync(
  join(root, "src/app/app/movimientos/facturas/compras/page.tsx"),
  "utf8",
);
assert.ok(compras.includes("JournalStatusChecks"));
assert.ok(compras.includes('tabExtras={<JournalStatusChecks status={status} />}'));

const asientos = readFileSync(join(root, "src/app/app/asientos/page.tsx"), "utf8");
assert.ok(asientos.includes("JournalStatusChecks"));
assert.ok(asientos.includes("tabExtras={<JournalStatusChecks status={journal.status} />}"));
assert.ok(asientos.includes('initial?.status || "DRAFT"'));
assert.ok(!asientos.includes('label="Contabilizado"'));
assert.ok(!asientos.includes('label="Anulado"'));

console.log("OK test_status_checks: componente + compras + asientos");
