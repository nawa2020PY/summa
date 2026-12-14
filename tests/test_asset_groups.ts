/**
 * Grupos de bienes: helpers de vigencia/norma + API HTTP.
 * Uso: npx tsx --env-file=.env tests/test_asset_groups.ts
 */
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  DEFAULT_ASSET_GROUPS,
  emptyFiscalRules,
  parseDateOnly,
  pickFiscalRuleForDate,
  validateFiscalRules,
} from "../src/lib/asset-groups";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const prisma = new PrismaClient();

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

function assertHelpers() {
  assert.ok(DEFAULT_ASSET_GROUPS.length >= 7);
  assert.equal(emptyFiscalRules().length, 6);
  assert.ok(parseDateOnly("2026-01-15"));
  assert.equal(parseDateOnly("15/01/2026"), null);

  const ok = validateFiscalRules([
    {
      activity: "IRE-SIMPLE/IRPC",
      enabled: true,
      usefulLifeYears: 10,
      residualPercent: 10,
      norma: "Dec. 278/25 art. 12",
      validFrom: "2025-01-01",
      validTo: null,
    },
  ]);
  assert.equal(ok, null);

  const missingFrom = validateFiscalRules([
    {
      activity: "IRE-SIMPLE/IRPC",
      enabled: true,
      usefulLifeYears: 10,
      residualPercent: null,
      norma: null,
      validFrom: null,
      validTo: null,
    },
  ]);
  assert.match(String(missingFrom), /Vigente desde/);

  const picked = pickFiscalRuleForDate(
    [
      {
        activity: "IVA",
        enabled: true,
        validFrom: new Date(Date.UTC(2024, 0, 1)),
        validTo: new Date(Date.UTC(2024, 11, 31)),
      },
      {
        activity: "IVA",
        enabled: true,
        validFrom: new Date(Date.UTC(2025, 0, 1)),
        validTo: null,
      },
    ],
    "IVA",
    new Date(Date.UTC(2026, 5, 1)),
  );
  assert.ok(picked);
  assert.equal(
    (picked!.validFrom as Date).toISOString().slice(0, 10),
    "2025-01-01",
  );

  console.log("OK helpers grupos bienes: defaults, norma/vigencia, pick regla");
}

async function assertHttp() {
  const jar = cookieJar();
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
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
    demo!.subscription.companies.find((c) => c.active) || demo!.subscription.companies[0];
  assert.ok(company);

  const list = await fetch(`${BASE}/api/asset-groups?companyId=${company.id}`, {
    headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" },
  });
  const listBody = await list.json();
  assert.equal(list.status, 200, JSON.stringify(listBody));
  assert.ok(Array.isArray(listBody.groups));
  assert.ok(listBody.groups.length >= DEFAULT_ASSET_GROUPS.length);
  assert.ok(
    listBody.groups.every(
      (g: { account?: unknown; code: string }) =>
        "account" in g && typeof g.code === "string",
    ),
    "lista incluye cuenta contable",
  );

  const code = `test-gb-${Date.now()}`;
  const create = await fetch(`${BASE}/api/asset-groups`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: jar.header(),
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify({
      companyId: company.id,
      code,
      name: "Grupo prueba test",
      active: true,
      accountId: null,
      fiscalRules: [
        {
          activity: "IRE-SIMPLE/IRPC",
          enabled: true,
          usefulLifeYears: 20,
          residualPercent: 5,
          norma: "RG demo art. 1",
          validFrom: "2026-01-01",
          validTo: "2026-12-31",
        },
      ],
    }),
  });
  const created = await create.json();
  assert.equal(create.status, 200, JSON.stringify(created));
  assert.equal(created.group.code, code);
  assert.equal(created.group.fiscalRules.length, 1);
  assert.equal(created.group.fiscalRules[0].norma, "RG demo art. 1");
  assert.equal(created.group.fiscalRules[0].validFrom, "2026-01-01");

  const cash = await prisma.account.findFirst({
    where: { companyId: company.id, code: "01.01.01.02.01", active: true },
  });
  if (cash) {
    const wrongBranch = await fetch(`${BASE}/api/asset-groups`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: jar.header(),
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({
        companyId: company.id,
        code: `caja-${Date.now()}`,
        name: "No debe aceptar caja",
        accountId: cash.id,
      }),
    });
    assert.equal(wrongBranch.status, 400, "rechaza cuenta fuera de PPE");
  }

  const inmueble = await prisma.account.findFirst({
    where: { companyId: company.id, code: "01.02.04.01", active: true },
  });
  if (inmueble) {
    const okAcc = await fetch(`${BASE}/api/asset-groups`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: jar.header(),
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({
        companyId: company.id,
        code: `inm-${Date.now()}`,
        name: "Con cuenta PPE",
        accountId: inmueble.id,
      }),
    });
    const okBody = await okAcc.json();
    assert.equal(okAcc.status, 200, JSON.stringify(okBody));
    await fetch(`${BASE}/api/asset-groups/${okBody.group.id}`, {
      method: "DELETE",
      headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" },
    });
  }

  const bad = await fetch(`${BASE}/api/asset-groups`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      cookie: jar.header(),
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify({
      companyId: company.id,
      code: `bad-${Date.now()}`,
      name: "Sin vigencia",
      fiscalRules: [
        {
          activity: "IVA",
          enabled: true,
          usefulLifeYears: 5,
          validFrom: null,
        },
      ],
    }),
  });
  assert.equal(bad.status, 400);

  const patch = await fetch(`${BASE}/api/asset-groups/${created.group.id}`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      cookie: jar.header(),
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify({
      name: "Grupo prueba actualizado",
      fiscalRules: [
        {
          activity: "IRE-SIMPLE/IRPC",
          enabled: true,
          usefulLifeYears: 25,
          residualPercent: 0,
          norma: "RG demo art. 2",
          validFrom: "2026-01-01",
          validTo: null,
        },
      ],
    }),
  });
  const patched = await patch.json();
  assert.equal(patch.status, 200, JSON.stringify(patched));
  assert.equal(patched.group.name, "Grupo prueba actualizado");
  assert.equal(patched.group.fiscalRules[0].validTo, null);
  assert.equal(patched.group.fiscalRules[0].usefulLifeYears, 25);

  const del = await fetch(`${BASE}/api/asset-groups/${created.group.id}`, {
    method: "DELETE",
    headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" },
  });
  assert.equal(del.status, 200);

  console.log("OK API grupos bienes: lista+cuenta, alta, vigencia, patch, baja");
}

async function main() {
  assertHelpers();
  await assertHttp();
}

main()
  .catch((err) => {
    console.error("FAIL test_asset_groups:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
