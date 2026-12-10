import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const config = readFileSync(join(root, "next.config.ts"), "utf8");
assert.ok(config.includes("devIndicators: false"), "devIndicators desactivado");

const css = readFileSync(join(root, "src/app/globals.css"), "utf8");
assert.ok(css.includes("[data-next-badge-root]"), "CSS oculta el badge Next");
assert.ok(css.includes("display: none"), "badge oculto con display none");

console.log("ok: badge Next DevTools oculto");
