import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

function walk(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (name.endsWith(".tsx") || name.endsWith(".ts")) acc.push(p);
  }
  return acc;
}

assert.ok(
  !existsSync(join(root, "src/components/summa/module-backdrop.tsx")),
  "module-backdrop.tsx eliminado",
);

const hook = readFileSync(join(root, "src/components/summa/use-launch-module.ts"), "utf8");
assert.ok(hook.includes('router.replace("/app")'), "useLaunchModule vuelve a Inicio");
assert.ok(hook.includes("openWindow"), "useLaunchModule abre la ventana");

const comingSoon = readFileSync(join(root, "src/components/summa/coming-soon.tsx"), "utf8");
assert.ok(comingSoon.includes("useLaunchModule"), "ComingSoon usa useLaunchModule");
assert.ok(!comingSoon.includes("ModuleBackdrop"), "ComingSoon sin ModuleBackdrop");

const modulePages = [
  "src/app/app/cotizaciones/page.tsx",
  "src/app/app/grupos-bienes/page.tsx",
  "src/app/app/coeficientes-revaluo/page.tsx",
  "src/app/app/bienes-uso/page.tsx",
  "src/app/app/timbrados/page.tsx",
  "src/app/app/personas/page.tsx",
  "src/app/app/plan-cuentas/page.tsx",
  "src/app/app/asientos/page.tsx",
  "src/app/app/operadores/page.tsx",
  "src/app/app/libros-iva/page.tsx",
  "src/app/app/mi-cuenta/page.tsx",
  "src/app/app/empresas/page.tsx",
];

for (const rel of modulePages) {
  const src = readFileSync(join(root, rel), "utf8");
  assert.ok(
    src.includes("useLaunchModule") || src.includes('router.replace("/app")'),
    `${rel}: vuelve a Inicio`,
  );
  assert.ok(!src.includes("ModuleBackdrop"), `${rel}: sin ModuleBackdrop`);
}

const appSrcFiles = walk(join(root, "src"));
for (const file of appSrcFiles) {
  const src = readFileSync(file, "utf8");
  assert.ok(!src.includes("La ficha se abre como ventana"), `sin hint viejo: ${file}`);
  assert.ok(!src.includes("ModuleBackdrop"), `sin ModuleBackdrop: ${file}`);
}

console.log("ok: módulos vuelven a Inicio sin tarjeta Módulo");
