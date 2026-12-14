/**
 * Bienes de uso: helpers + API HTTP (alta, baja con fecha, duplicado, listado).
 * Uso: npx tsx --env-file=.env tests/test_fixed_assets.ts
 * Requiere servidor en SUMMA_TEST_BASE (default http://127.0.0.1:8090).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  COMPUTE_FROM_LABELS,
  FIXED_ASSET_COMPUTE_FROM,
  computeFromLabel,
  formatMoneyPy,
  parseMoneyInput,
  validateFixedAssetInput,
} from "../src/lib/fixed-assets";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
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
  assert.equal(FIXED_ASSET_COMPUTE_FROM.length, 2);
  assert.ok(COMPUTE_FROM_LABELS.CURRENT_FISCAL_PERIOD);
  assert.ok(computeFromLabel("NEXT_FISCAL_PERIOD").toLowerCase().includes("siguiente"));
  assert.equal(parseMoneyInput("5.000.000"), 5000000);
  assert.equal(parseMoneyInput("1.250,50"), 1250.5);
  assert.ok(formatMoneyPy(5000000).includes("5"));

  const base = {
    groupId: "g1",
    code: "10001",
    description: "Notebook",
    quantity: 1,
    fiscalCostWithoutVat: 1000,
    accountingUsefulLifeYears: 10,
    accountingCostWithoutVat: 1000,
    computeFrom: "CURRENT_FISCAL_PERIOD" as const,
  };
  assert.equal(validateFixedAssetInput(base, { requireDecommissionDate: false }), null);
  assert.match(
    String(
      validateFixedAssetInput(
        { ...base, decommissioned: true, decommissionedAt: null },
        { requireDecommissionDate: true },
      ),
    ),
    /fecha de baja/i,
  );
  assert.equal(
    validateFixedAssetInput(
      { ...base, decommissioned: true, decommissionedAt: "2026-12-01" },
      { requireDecommissionDate: true },
    ),
    null,
  );
  console.log("OK helpers: montos, computar desde y baja");
}

function assertUiWiring() {
  const page = readFileSync(join(root, "src/app/app/bienes-uso/page.tsx"), "utf8");
  assert.ok(page.includes("useLaunchModule"));
  assert.ok(page.includes("RecordsChrome"));
  assert.ok(page.includes("RecordFormShell"));
  assert.ok(page.includes("Dar de Baja"));
  assert.ok(page.includes("Fecha de baja"));
  assert.ok(page.includes("Computar Desde"));
  assert.ok(page.includes("Costo Total Fiscal sin IVA"));
  assert.ok(page.includes("Buscar"));

  const shell = readFileSync(join(root, "src/components/summa/app-shell.tsx"), "utf8");
  assert.ok(shell.includes("/app/bienes-uso"));
  assert.ok(shell.includes("bienes_uso"));

  const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");
  assert.ok(schema.includes("model FixedAsset"));
  assert.ok(schema.includes("decommissionedAt"));
  assert.ok(schema.includes("FixedAssetComputeFrom"));

  const perms = readFileSync(join(root, "src/lib/permissions.ts"), "utf8");
  assert.ok(perms.includes('"bienes_uso"'));

  console.log("OK UI/wiring: página, menú, baja y schema");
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
  assert.ok(demo);
  const company =
    demo!.subscription.companies.find((c) => c.active) || demo!.subscription.companies[0];
  assert.ok(company);

  // Asegura grupos por defecto
  const groupsRes = await jsonFetch(`/api/asset-groups?companyId=${company.id}`, {
    cookie: jar.header(),
  });
  assert.equal(groupsRes.res.status, 200, JSON.stringify(groupsRes.data));
  const group = (groupsRes.data.groups as Array<{ id: string; code: string }>).find(
    (g) => g.code === "muebles",
  );
  assert.ok(group, "grupo muebles");

  const code = `TBU-${Date.now()}`;
  await prisma.fixedAsset.deleteMany({
    where: { companyId: company.id, code },
  });

  {
    const { res } = await jsonFetch("/api/fixed-assets", { cookie: jar.header() });
    assert.equal(res.status, 400, "companyId requerido");
  }

  const created = await jsonFetch("/api/fixed-assets", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      groupId: group!.id,
      code,
      description: "Notebooks prueba",
      partyId: null,
      invoiceNumber: "001-001-0000563",
      invoiceDate: "2026-10-01",
      stampNumber: "45612398",
      stampExpiry: "2026-12-31",
      quantity: 3,
      fiscalCostWithoutVat: 5000000,
      accountingUsefulLifeYears: 10,
      accountingCostWithoutVat: 5000000,
      computeFrom: "CURRENT_FISCAL_PERIOD",
    },
  });
  assert.equal(created.res.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.asset.code, code);
  assert.equal(created.data.asset.quantity, 3);
  assert.equal(created.data.asset.decommissioned, false);
  const id = created.data.asset.id as string;

  const dup = await jsonFetch("/api/fixed-assets", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      groupId: group!.id,
      code,
      description: "Duplicado",
      quantity: 1,
      fiscalCostWithoutVat: 100,
      accountingUsefulLifeYears: 5,
      accountingCostWithoutVat: 100,
      computeFrom: "NEXT_FISCAL_PERIOD",
    },
  });
  assert.equal(dup.res.status, 409);

  const bajaSinFecha = await jsonFetch(`/api/fixed-assets/${id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { decommissioned: true, decommissionedAt: null },
  });
  assert.equal(bajaSinFecha.res.status, 400, JSON.stringify(bajaSinFecha.data));
  assert.match(String(bajaSinFecha.data.error), /fecha de baja/i);

  const baja = await jsonFetch(`/api/fixed-assets/${id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: {
      decommissioned: true,
      decommissionedAt: "2026-12-15",
      description: "Notebooks prueba (baja)",
    },
  });
  assert.equal(baja.res.status, 200, JSON.stringify(baja.data));
  assert.equal(baja.data.asset.decommissioned, true);
  assert.equal(baja.data.asset.decommissionedAt, "2026-12-15");

  const listed = await jsonFetch(`/api/fixed-assets?companyId=${company.id}`, {
    cookie: jar.header(),
  });
  assert.equal(listed.res.status, 200);
  assert.ok(
    (listed.data.assets as Array<{ id: string }>).some((a) => a.id === id),
  );

  // Grupo en uso no se elimina
  const delGroup = await jsonFetch(`/api/asset-groups/${group!.id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(delGroup.res.status, 409, JSON.stringify(delGroup.data));

  const deleted = await jsonFetch(`/api/fixed-assets/${id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(deleted.res.status, 200);

  const gone = await jsonFetch(`/api/fixed-assets/${id}`, { cookie: jar.header() });
  assert.equal(gone.res.status, 404);

  console.log("OK HTTP: alta, baja con fecha, duplicado y bloqueo de grupo");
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
