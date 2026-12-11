/**
 * En ventanas de carga de datos, el buscador de cuentas solo lista imputables.
 * El plan de cuentas sigue cargando el plan completo.
 * Uso: npx tsx --env-file=.env tests/test_account_finder_imputable.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";

const root = process.cwd();
const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:4310";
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

// --- Wiring: carga de datos usa imputable=1; plan completo no ---
const dataEntryPages = [
  "src/app/app/empresas/page.tsx",
  "src/app/app/personas/page.tsx",
  "src/app/app/movimientos/facturas/compras/page.tsx",
  "src/app/app/movimientos/facturas/ventas/page.tsx",
  "src/app/app/asientos/page.tsx",
  "src/app/app/libros-iva/page.tsx",
  "src/app/app/grupos-bienes/page.tsx",
];

for (const rel of dataEntryPages) {
  const src = read(rel);
  assert.ok(
    src.includes("imputable=1"),
    `${rel} debe pedir cuentas imputables`,
  );
}

const plan = read("src/app/app/plan-cuentas/page.tsx");
assert.ok(plan.includes("/api/accounts?companyId="));
assert.ok(
  !plan.includes("imputable=1"),
  "plan de cuentas debe listar todas las cuentas",
);

const api = read("src/app/api/accounts/route.ts");
assert.ok(api.includes('get("imputable") === "1"'));
assert.ok(api.includes('type: "IMPUTABLE"'));
assert.ok(api.includes('hasPermission(user, "empresas")'));
assert.ok(api.includes('hasPermission(user, "personas")'));

const presetGrid = read("src/components/summa/preset-lines-grid.tsx");
assert.ok(presetGrid.includes('title="Buscar cuenta contable"'));
const partyGrid = read("src/components/summa/party-preset-grid.tsx");
assert.ok(partyGrid.includes('title="Buscar cuenta contable"'));

console.log("OK wiring: buscador imputable en carga de datos");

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

  const allRes = await fetch(
    `${BASE}/api/accounts?companyId=${company.id}`,
    { headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" } },
  );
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
  const imputables = impData.accounts as Array<{ type: string; code: string }>;
  assert.ok(imputables.length > 0);
  assert.ok(
    imputables.every((a) => a.type === "IMPUTABLE"),
    "imputable=1 no debe devolver mayorizadoras ni formuladas",
  );
  assert.ok(imputables.length < all.length);

  console.log(
    `OK http: plan ${all.length} cuentas; buscador imputable ${imputables.length}`,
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
