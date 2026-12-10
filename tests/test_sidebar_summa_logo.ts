import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

async function main() {
  const root = process.cwd();
  const logo = join(root, "public/brand/summa-logo.png");
  assert.ok(existsSync(logo), "logo PNG en public/brand");
  assert.ok(statSync(logo).size > 10_000, "logo con contenido");

  const meta = await sharp(logo).metadata();
  assert.equal(meta.format, "png");
  assert.ok((meta.width ?? 0) >= 320, "ancho suficiente para retina");

  const shell = readFileSync(join(root, "src/components/summa/app-shell.tsx"), "utf8");
  assert.ok(shell.includes('/brand/summa-logo.png'), "sidebar usa el PNG");
  assert.ok(shell.includes("next/image"), "usa next/image");
  assert.ok(
    !shell.includes('font-[family-name:var(--font-display)] text-2xl tracking-tight">\n              SUMMA'),
    "sin título texto SUMMA viejo",
  );
  assert.ok(!shell.includes("Contabilidad Paraguay"), "sin subtítulo texto reemplazado por el logo");

  console.log("ok: logo SUMMA en el encabezado del menú lateral");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
