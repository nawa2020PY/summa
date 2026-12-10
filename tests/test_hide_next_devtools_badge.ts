import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const config = readFileSync(join(root, "next.config.ts"), "utf8");
assert.ok(config.includes("devIndicators: false"), "devIndicators desactivado");

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
assert.ok(
  String(pkg.scripts.dev).startsWith("next dev"),
  "dev sin prefijo Unix de env (compatible Windows)",
);
assert.ok(
  !String(pkg.scripts.dev).includes("NEXT_PRIVATE_DISABLE_DEV_OVERLAY_UX="),
  "overlay se configura por .env, no en el script",
);

const css = readFileSync(join(root, "src/app/globals.css"), "utf8");
assert.ok(css.includes("nextjs-portal"), "CSS oculta el host nextjs-portal");
assert.ok(css.includes("[data-next-badge-root]"), "CSS oculta data-next-badge-root");
assert.ok(css.includes("display: none"), "badge oculto con display none");

const layout = readFileSync(join(root, "src/app/layout.tsx"), "utf8");
assert.ok(layout.includes("HideNextDevtools"), "layout monta HideNextDevtools");

const killer = readFileSync(
  join(root, "src/components/summa/hide-next-devtools.tsx"),
  "utf8",
);
assert.ok(killer.includes("nextjs-portal"), "remover nextjs-portal del DOM");

const envExample = readFileSync(join(root, ".env.example"), "utf8");
assert.ok(
  envExample.includes("NEXT_PRIVATE_DISABLE_DEV_OVERLAY_UX=1"),
  ".env.example documenta desactivar overlay",
);

console.log("ok: badge Next DevTools oculto en todo el proyecto");
