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
  assert.equal(meta.width, 2046);
  assert.equal(meta.height, 768);
  assert.equal(meta.hasAlpha, true);

  const shell = readFileSync(join(root, "src/components/summa/app-shell.tsx"), "utf8");
  assert.ok(shell.includes('/brand/summa-logo.png'), "sidebar usa el PNG");
  assert.ok(shell.includes("next/image"), "usa next/image");
  assert.ok(shell.includes("width={2046}"));
  assert.ok(shell.includes("height={768}"));
  assert.ok(
    !shell.includes('font-[family-name:var(--font-display)] text-2xl tracking-tight">\n              SUMMA'),
    "sin título texto SUMMA viejo",
  );
  assert.ok(!shell.includes("Contabilidad Paraguay"), "sin subtítulo texto reemplazado por el logo");

  const brand = readFileSync(join(root, "src/components/summa/brand-logo.tsx"), "utf8");
  assert.ok(brand.includes('/brand/summa-logo.png'));

  const home = readFileSync(join(root, "src/app/page.tsx"), "utf8");
  assert.ok(home.includes("BrandLogo"), "la portada muestra el logo PNG");
  assert.equal(
    home.includes("text-3xl tracking-tight\">\n          SUMMA"),
    false,
    "la portada ya no usa el texto SUMMA como marca",
  );
  assert.equal(home.includes(">SUMMA<") || home.includes(">\n          SUMMA\n"), false);

  for (const file of [
    "src/app/ingresar/page.tsx",
    "src/app/registro/page.tsx",
    "src/app/app/seleccionar-empresa/page.tsx",
  ]) {
    const src = readFileSync(join(root, file), "utf8");
    assert.ok(src.includes("BrandLogo"), `${file} muestra el logo PNG`);
    assert.equal(
      src.includes('text-3xl">SUMMA</div>'),
      false,
      `${file} ya no usa el texto SUMMA como marca`,
    );
  }

  console.log("ok: logo SUMMA en el encabezado del menú lateral y en el acceso");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
