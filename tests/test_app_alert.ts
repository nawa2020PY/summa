/**
 * Alertas de control: modal con título + mensaje + Aceptar.
 * Uso: npx tsx tests/test_app_alert.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

function main() {
  const alert = read("src/components/summa/app-alert.tsx");
  assert.ok(alert.includes("Aceptar"));
  assert.ok(alert.includes("showAlert"));
  assert.ok(alert.includes("text-emerald-800"));
  assert.ok(alert.includes("AppAlertProvider"));

  const layout = read("src/app/layout.tsx");
  assert.ok(layout.includes("AppProviders"));
  assert.ok(!layout.includes("Toaster"));

  const providers = read("src/components/summa/providers.tsx");
  assert.ok(providers.includes("AppAlertProvider"));

  const compras = read("src/app/app/movimientos/facturas/compras/page.tsx");
  assert.ok(compras.includes("Aprobación confirmada"));
  assert.ok(compras.includes("Registro aprobado correctamente."));
  assert.ok(compras.includes("No se pudo descontabilizar"));
  assert.ok(compras.includes("Descontabilización confirmada"));
  assert.ok(!compras.includes("text-sm text-rose-600"));

  const ventas = read("src/app/app/movimientos/facturas/ventas/page.tsx");
  assert.ok(ventas.includes("Aprobación confirmada"));
  assert.ok(ventas.includes("No se pudo descontabilizar"));
  assert.ok(!ventas.includes("text-sm text-rose-600"));

  const marangatu = read(
    "src/app/app/rutinas/importar-documentos-marangatu/page.tsx",
  );
  assert.ok(marangatu.includes("showAppAlert"));
  assert.ok(!marangatu.includes('from "sonner"'));

  console.log("OK unit: alertas modales con Aceptar y mensajes por caso");
}

main();
