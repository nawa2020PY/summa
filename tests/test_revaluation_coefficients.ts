/**
 * Coeficiente de revalúo: helpers + API HTTP (crear, duplicado, editar, listar, borrar, permisos).
 * Uso: npx tsx --env-file=.env tests/test_revaluation_coefficients.ts
 * Requiere servidor en SUMMA_TEST_BASE (default http://127.0.0.1:4310).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  REVALUATION_YEAR_MAX,
  REVALUATION_YEAR_MIN,
  formatCoefficient,
  parseCoefficientInput,
  validateCoefficient,
  validateRevaluationYear,
} from "../src/lib/revaluation-coefficients";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:4310";
const prisma = new PrismaClient();
const root = process.cwd();

function cookieJar() {
  let cookie = "";
  return {
    store(res: Response) {
      for (const c of res.headers.getSetCookie?.() || []) {
        const part = c.split(";")[0];
        if (part.startsWith("summa_session=")) cookie = part;
      }
    },
    header() {
      return cookie;
    },
  };
}

async function jsonFetch(
  path: string,
  {
    method = "GET",
    body,
    cookie,
  }: { method?: string; body?: unknown; cookie?: string } = {},
) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      "sec-fetch-site": "same-origin",
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

function assertHelpers() {
  assert.equal(validateRevaluationYear(2026), null);
  assert.ok(validateRevaluationYear(1899));
  assert.ok(validateRevaluationYear(REVALUATION_YEAR_MAX + 1));
  assert.equal(validateCoefficient(1.05, "Coeficiente diciembre"), null);
  assert.match(String(validateCoefficient(0, "Coeficiente junio")), /mayor que cero/);
  assert.match(String(validateCoefficient(-1, "X")), /mayor que cero/);
  assert.equal(parseCoefficientInput("1,25"), 1.25);
  assert.equal(parseCoefficientInput(""), null);
  assert.ok(formatCoefficient(1.5).includes("1"));
  assert.equal(REVALUATION_YEAR_MIN, 1990);
  console.log("OK helpers: año y coeficientes diciembre/junio");
}

function assertUiWiring() {
  const page = readFileSync(
    join(root, "src/app/app/coeficientes-revaluo/page.tsx"),
    "utf8",
  );
  assert.ok(page.includes("useLaunchModule"), "página usa useLaunchModule");
  assert.ok(page.includes("RecordsChrome"), "lista con RecordsChrome");
  assert.ok(page.includes("RecordFormShell"), "ficha con RecordFormShell");
  assert.ok(page.includes("Coeficiente diciembre"), "campo diciembre");
  assert.ok(page.includes("Coeficiente junio"), "campo junio");
  assert.ok(page.includes('Label>Año'), "campo año");

  const shell = readFileSync(join(root, "src/components/summa/app-shell.tsx"), "utf8");
  assert.ok(shell.includes("/app/coeficientes-revaluo"), "menú Maestros");
  assert.ok(shell.includes("coeficientes_revaluo"), "permiso en menú");

  const perms = readFileSync(join(root, "src/lib/permissions.ts"), "utf8");
  assert.ok(perms.includes('"coeficientes_revaluo"'), "PermissionKey");

  const ops = readFileSync(join(root, "src/app/api/operators/route.ts"), "utf8");
  assert.ok(ops.includes("coeficientes_revaluo"), "operators API");

  const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");
  assert.ok(schema.includes("model RevaluationCoefficient"), "modelo Prisma");
  assert.ok(schema.includes("decemberCoefficient"), "campo diciembre en schema");
  assert.ok(schema.includes("juneCoefficient"), "campo junio en schema");
  assert.ok(schema.includes("@@unique([companyId, year])"), "único por empresa/año");

  console.log("OK UI/wiring: página, menú, permisos y schema");
}

async function assertHttp() {
  const jar = cookieJar();
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(demoLoginBody()),
  });
  jar.store(login);
  assert.equal(login.ok, true, "login demo");

  const demo = await prisma.user.findUnique({
    where: { email: DEMO_EMAIL },
    include: { subscription: { include: { companies: true } } },
  });
  assert.ok(demo, "seed demo");
  const company =
    demo!.subscription.companies.find((c) => c.active) || demo!.subscription.companies[0];
  assert.ok(company, "empresa activa");

  const year = 2098;

  await prisma.revaluationCoefficient.deleteMany({
    where: { companyId: company.id, year },
  });

  {
    const { res, data } = await jsonFetch("/api/revaluation-coefficients", {
      cookie: jar.header(),
    });
    assert.equal(res.status, 400, `companyId requerido: ${JSON.stringify(data)}`);
  }

  const created = await jsonFetch("/api/revaluation-coefficients", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      year,
      decemberCoefficient: 1.12,
      juneCoefficient: 1.05,
    },
  });
  assert.equal(created.res.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.coefficient.year, year);
  assert.equal(created.data.coefficient.decemberCoefficient, 1.12);
  assert.equal(created.data.coefficient.juneCoefficient, 1.05);
  const id = created.data.coefficient.id as string;
  assert.ok(id);

  const dup = await jsonFetch("/api/revaluation-coefficients", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      year,
      decemberCoefficient: 2,
      juneCoefficient: 2,
    },
  });
  assert.equal(dup.res.status, 409, "rechaza año duplicado");
  assert.match(String(dup.data.error), /año/i);

  const badCoef = await jsonFetch("/api/revaluation-coefficients", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      year: year - 1,
      decemberCoefficient: 0,
      juneCoefficient: 1,
    },
  });
  assert.equal(badCoef.res.status, 400, "rechaza coeficiente <= 0");

  const listed = await jsonFetch(
    `/api/revaluation-coefficients?companyId=${company.id}`,
    { cookie: jar.header() },
  );
  assert.equal(listed.res.status, 200, JSON.stringify(listed.data));
  assert.ok(
    (listed.data.coefficients as Array<{ id: string }>).some((r) => r.id === id),
    "aparece en listado",
  );

  const patched = await jsonFetch(`/api/revaluation-coefficients/${id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: {
      decemberCoefficient: 1.2,
      juneCoefficient: 1.08,
    },
  });
  assert.equal(patched.res.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.coefficient.decemberCoefficient, 1.2);
  assert.equal(patched.data.coefficient.juneCoefficient, 1.08);

  const got = await jsonFetch(`/api/revaluation-coefficients/${id}`, {
    cookie: jar.header(),
  });
  assert.equal(got.res.status, 200);
  assert.equal(got.data.coefficient.year, year);

  const deleted = await jsonFetch(`/api/revaluation-coefficients/${id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(deleted.res.status, 200, JSON.stringify(deleted.data));

  const gone = await jsonFetch(`/api/revaluation-coefficients/${id}`, {
    cookie: jar.header(),
  });
  assert.equal(gone.res.status, 404);

  console.log("OK HTTP: CRUD, duplicado y validaciones");
}

async function main() {
  assertHelpers();
  assertUiWiring();
  await assertHttp();
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
