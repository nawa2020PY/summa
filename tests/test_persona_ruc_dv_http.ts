/**
 * Persona: al guardar, el DV del RUC se corrige con algoritmo DNIT.
 * Uso: npx tsx --env-file=.env tests/test_persona_ruc_dv_http.ts
 */
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import { normalizeRuc, rucCheckDigit } from "../src/lib/ruc";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const prisma = new PrismaClient();

const BASE_RUC = "80991234";
const WRONG = `${BASE_RUC}-9`;
const CORRECT = `${BASE_RUC}-${rucCheckDigit(BASE_RUC)}`;

assert.notEqual(WRONG, CORRECT);
assert.equal(normalizeRuc(WRONG).formatted, CORRECT);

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

async function main() {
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

  // Limpieza
  const old = await prisma.party.findMany({
    where: {
      companyId: company.id,
      document: { in: [WRONG, CORRECT, BASE_RUC] },
    },
  });
  for (const p of old) {
    await prisma.partyPresetLine.deleteMany({ where: { partyId: p.id } });
    await prisma.party.delete({ where: { id: p.id } });
  }

  // Crear con DV incorrecto → API debe guardar el correcto
  const create = await fetch(`${BASE}/api/parties`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      cookie: jar.header(),
    },
    body: JSON.stringify({
      companyId: company.id,
      kind: "SUPPLIER",
      docType: "RUC",
      document: WRONG,
      name: "Proveedor DV Test",
    }),
  });
  const created = await create.json().catch(() => ({}));
  assert.equal(create.status, 200, JSON.stringify(created));
  assert.equal(created.party.document, CORRECT);

  // PATCH con otro DV incorrecto → sigue quedando el de DNIT
  const otherWrong = `${BASE_RUC}-0`;
  assert.notEqual(otherWrong, CORRECT);
  const patch = await fetch(`${BASE}/api/parties/${created.party.id}`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      cookie: jar.header(),
    },
    body: JSON.stringify({
      document: otherWrong,
      name: "Proveedor DV Test",
    }),
  });
  const patched = await patch.json().catch(() => ({}));
  assert.equal(patch.status, 200, JSON.stringify(patched));
  assert.equal(patched.party.document, CORRECT);

  const db = await prisma.party.findUnique({
    where: { id: created.party.id },
  });
  assert.equal(db!.document, CORRECT);

  await prisma.partyPresetLine.deleteMany({
    where: { partyId: created.party.id },
  });
  await prisma.party.delete({ where: { id: created.party.id } });

  console.log("OK http: Persona guarda RUC con DV DNIT corregido");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
