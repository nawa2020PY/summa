import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

async function main() {
  const root = process.cwd();

  const favicon = join(root, "src/app/favicon.ico");
  const icon = join(root, "src/app/icon.png");
  const apple = join(root, "src/app/apple-icon.png");
  const mark = join(root, "public/brand/summa-mark.png");

  assert.ok(existsSync(favicon), "favicon.ico presente");
  assert.ok(existsSync(icon), "icon.png presente");
  assert.ok(existsSync(apple), "apple-icon.png presente");
  assert.ok(existsSync(mark), "marca SUMMA en public/brand");

  const ico = readFileSync(favicon);
  assert.equal(ico[0], 0x00);
  assert.equal(ico[1], 0x00);
  assert.equal(ico[2], 0x01);
  assert.equal(ico[3], 0x00, "cabecera ICO válida");
  assert.ok(statSync(favicon).size > 1000, "favicon no es el default vacío de Next");

  const iconMeta = await sharp(icon).metadata();
  assert.equal(iconMeta.width, 512);
  assert.equal(iconMeta.height, 512);
  assert.equal(iconMeta.format, "png");

  const appleMeta = await sharp(apple).metadata();
  assert.equal(appleMeta.width, 180);
  assert.equal(appleMeta.height, 180);

  const markMeta = await sharp(mark).metadata();
  assert.ok((markMeta.width ?? 0) >= 512 && (markMeta.height ?? 0) >= 512);

  assert.ok(!existsSync(join(root, "src/app/icon.svg")), "sin icon.svg default de Next");

  console.log("ok: favicon e iconos SUMMA en el navegador");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
