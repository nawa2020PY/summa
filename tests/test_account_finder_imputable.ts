/**
 * Buscador de cuentas en carga de datos: check «Solo imputables» (default on).
 * Al desmarcar, lista todas las cuentas del plan.
 * Uso: npx tsx --env-file=.env tests/test_account_finder_imputable.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";

const root = process.cwd();
const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const prisma = new PrismaClient();

function cookieJar() {
  let cookie = "";
  return {
    store(res: Response) {
      const raw = res.headers.getSetCookie?.() || [];
      const parts = raw.length
        ? raw
        : [res.headers.get("set-cookie") || ""].filter(Boolean);
      cookie = parts.map((c) => c.split(";")[0]).join("; ");
    },
    header() {
      return cookie;
    },
  };
}

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

const modal = read("src/components/summa/record-finder-modal.tsx");
assert.ok(modal.includes("onlyImputableToggle"));
assert.ok(modal.includes("ACCOUNT_ONLY_IMPUTABLE_TOGGLE"));
assert.ok(modal.includes("Solo imputables"));
assert.ok(modal.includes("defaultChecked !== false"));

const accountFinders = [
  "src/components/summa/preset-lines-grid.tsx",
  "src/components/summa/party-preset-grid.tsx",
  "src/app/app/movimientos/facturas/compras/page.tsx",
  "src/app/app/movimientos/facturas/ventas/page.tsx",
  "src/app/app/asientos/page.tsx",
  "src/app/app/grupos-bienes/page.tsx",
];
for (const rel of accountFinders) {
  const src = read(rel);
  assert.ok(
    src.includes("onlyImputableToggle") ||
      src.includes("ACCOUNT_ONLY_IMPUTABLE_TOGGLE"),
    `${rel} debe exponer el check Solo imputables`,
  );
}

// Carga de datos trae el plan completo (el check filtra en el modal)
const dataEntryLoads = [
  "src/app/app/empresas/page.tsx",
  "src/app/app/personas/page.tsx",
  "src/app/app/movimientos/facturas/compras/page.tsx",
  "src/app/app/movimientos/facturas/ventas/page.tsx",
  "src/app/app/asientos/page.tsx",
];
for (const rel of dataEntryLoads) {
  const src = read(rel);
  assert.ok(
    src.includes("/api/accounts?companyId="),
    `${rel} carga cuentas`,
  );
  assert.ok(
    !src.includes("imputable=1"),
    `${rel}: el filtro imputable va en el buscador, no en el fetch`,
  );
}

const plan = read("src/app/app/plan-cuentas/page.tsx");
assert.ok(!plan.includes("onlyImputableToggle"));
assert.ok(!plan.includes("imputable=1"));

console.log("OK wiring: check Solo imputables en buscador de cuentas");

async function assertHttp() {
  const jar = cookieJar();
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify(demoLoginBody()),
  });
  jar.store(login);
  assert.equal(login.ok, true, "login");

  const demo = await prisma.user.findUnique({
    where: { email: DEMO_EMAIL },
    include: { subscription: { include: { companies: true } } },
  });
  assert.ok(demo);
  const company =
    demo!.subscription.companies.find((c) => c.ruc.startsWith("80012345")) ||
    demo!.subscription.companies.find((c) => c.active) ||
    demo!.subscription.companies[0];
  assert.ok(company);

  const allRes = await fetch(`${BASE}/api/accounts?companyId=${company.id}`, {
    headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" },
  });
  const allData = await allRes.json();
  assert.equal(allRes.status, 200, JSON.stringify(allData));
  const all = allData.accounts as Array<{ type: string }>;
  assert.ok(all.some((a) => a.type === "MAYORIZADOR"));
  assert.ok(all.some((a) => a.type === "IMPUTABLE"));

  const impRes = await fetch(
    `${BASE}/api/accounts?companyId=${company.id}&imputable=1`,
    { headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" } },
  );
  const impData = await impRes.json();
  assert.equal(impRes.status, 200, JSON.stringify(impData));
  const imputables = impData.accounts as Array<{ type: string }>;
  assert.ok(imputables.every((a) => a.type === "IMPUTABLE"));
  assert.ok(imputables.length < all.length);

  console.log(
    `OK http: plan ${all.length}; API imputable ${imputables.length} (check filtra en UI)`,
  );
}

assertHttp()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
