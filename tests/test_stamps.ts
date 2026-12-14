/**
 * Timbrados: catálogo Medio→Tipo DNIT + API HTTP.
 * Uso: npx tsx --env-file=.env tests/test_stamps.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  STAMP_DOCUMENT_TYPES,
  STAMP_GENERATION_MEDIA,
  documentTypesForMedia,
  findDocumentType,
  isElectronicMedium,
  mediaLabel,
  validateStampInput,
  validateStampNumber,
} from "../src/lib/stamps";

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

function assertCatalog() {
  assert.equal(STAMP_GENERATION_MEDIA.length, 4);
  assert.equal(mediaLabel("7"), "Electrónico");
  assert.equal(mediaLabel("1"), "Autoimpreso");
  assert.equal(mediaLabel("3"), "Preimpreso");
  assert.equal(mediaLabel("6"), "Virtual");

  const electronico = documentTypesForMedia("7");
  assert.ok(electronico.some((d) => d.code === "60" && d.sifenCode === "1"));
  assert.ok(electronico.some((d) => d.code === "5020" && d.sifenCode === "5"));
  assert.ok(electronico.some((d) => d.code === "22" && d.sifenCode === "6"));
  assert.ok(electronico.some((d) => d.code === "15020" && d.sifenCode === "4"));
  assert.ok(electronico.some((d) => d.code === "15021" && d.sifenCode === "7"));
  assert.ok(electronico.some((d) => d.code === "20020" && d.sifenCode == null));
  assert.ok(electronico.some((d) => d.code === "20021"));

  const auto = documentTypesForMedia("1");
  assert.ok(auto.some((d) => d.code === "1" && d.label === "Factura"));
  assert.ok(auto.some((d) => d.code === "12"));
  assert.ok(!auto.some((d) => d.code === "10020"));

  const pre = documentTypesForMedia("3");
  assert.ok(pre.some((d) => d.code === "10020"));
  assert.ok(!pre.some((d) => d.code === "10"));
  assert.ok(!pre.some((d) => d.code === "12"));

  const virtual = documentTypesForMedia("6");
  assert.deepEqual(
    virtual.map((d) => d.code).sort(),
    ["15", "16", "21", "24"],
  );

  assert.ok(findDocumentType("7", "60"));
  assert.equal(findDocumentType("3", "60"), undefined);
  assert.equal(validateStampNumber("19253888"), null);
  assert.match(String(validateStampNumber("123")), /8 dígitos/);

  assert.equal(isElectronicMedium("7"), true);
  assert.equal(isElectronicMedium("3"), false);

  const okElectronic = validateStampInput({
    number: "19253888",
    generationMedium: "7",
    documentTypeCode: "60",
    establishmentNumber: "001",
    expeditionPointCode: "001",
    validFrom: "2026-11-11",
    initialNumber: 1,
    controlsCorrelativity: true,
    forInvoicing: true,
    decommissioned: false,
  });
  assert.equal(okElectronic, null);

  assert.match(
    String(
      validateStampInput({
        number: "19253888",
        generationMedium: "7",
        documentTypeCode: "60",
        establishmentNumber: "001",
        expeditionPointCode: "001",
        validFrom: "2026-11-11",
        validTo: "2027-11-11",
        initialNumber: 1,
        controlsCorrelativity: true,
        forInvoicing: true,
        decommissioned: false,
      }),
    ),
    /no admite fecha de vencimiento/i,
  );
  assert.match(
    String(
      validateStampInput({
        number: "19253888",
        generationMedium: "7",
        documentTypeCode: "60",
        establishmentNumber: "001",
        expeditionPointCode: "001",
        validFrom: "2026-11-11",
        initialNumber: 1,
        finalNumber: 999,
        controlsCorrelativity: true,
        forInvoicing: true,
        decommissioned: false,
      }),
    ),
    /no admite número final/i,
  );

  const okPre = validateStampInput({
    number: "19253888",
    generationMedium: "3",
    documentTypeCode: "1",
    establishmentNumber: "001",
    expeditionPointCode: "001",
    validFrom: "2026-11-11",
    validTo: "2027-11-11",
    initialNumber: 1,
    finalNumber: 1000,
    controlsCorrelativity: true,
    forInvoicing: true,
    decommissioned: false,
  });
  assert.equal(okPre, null);

  assert.match(
    String(
      validateStampInput({
        number: "19253888",
        generationMedium: "3",
        documentTypeCode: "1",
        establishmentNumber: "001",
        expeditionPointCode: "001",
        validFrom: "2026-11-11",
        initialNumber: 1,
        controlsCorrelativity: true,
        forInvoicing: true,
        decommissioned: false,
      }),
    ),
    /vencimiento/i,
  );

  const badMediaDoc = validateStampInput({
    number: "19253888",
    generationMedium: "3",
    documentTypeCode: "60",
    establishmentNumber: "001",
    expeditionPointCode: "001",
    validFrom: "2026-11-11",
    validTo: "2027-11-11",
    initialNumber: 1,
    finalNumber: 100,
    controlsCorrelativity: true,
    forInvoicing: true,
    decommissioned: false,
  });
  assert.match(String(badMediaDoc), /no corresponde/);

  assert.ok(STAMP_DOCUMENT_TYPES.length >= 20);
  console.log("OK catálogo: medios DNIT, iTiDE y reglas Electrónico sin vencimiento/N.º final");
}

function assertUiWiring() {
  const page = readFileSync(join(root, "src/app/app/timbrados/page.tsx"), "utf8");
  assert.ok(page.includes("useLaunchModule"));
  assert.ok(page.includes("RecordsChrome"));
  assert.ok(page.includes("Identificación y vigencia"));
  assert.ok(page.includes("Numeración y autorización"));
  assert.ok(page.includes("Dar de baja"));
  assert.ok(page.includes("Medio de generación"));
  assert.ok(page.includes("isElectronicMedium") || page.includes("!electronic"));
  assert.ok(page.includes("Vencimiento"));
  assert.ok(page.includes("N.º final"));

  const shell = readFileSync(join(root, "src/components/summa/app-shell.tsx"), "utf8");
  assert.ok(shell.includes("/app/timbrados"));
  assert.ok(shell.includes("timbrados"));

  const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");
  assert.ok(schema.includes("model Stamp"));
  assert.ok(schema.includes("sifenCode"));

  console.log("OK UI/wiring: página, menú y schema");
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

  const number = "87654321";
  await prisma.stamp.deleteMany({
    where: { companyId: company.id, number },
  });

  {
    const { res } = await jsonFetch("/api/stamps", { cookie: jar.header() });
    assert.equal(res.status, 400);
  }

  const created = await jsonFetch("/api/stamps", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      number,
      generationMedium: "7",
      documentTypeCode: "60",
      establishmentNumber: "1",
      expeditionPointCode: "1",
      validFrom: "2026-11-11",
      initialNumber: 1,
      authorizationDate: "2026-11-11",
      authorizationNumber: "364010083772",
      controlsCorrelativity: true,
      forInvoicing: true,
    },
  });
  assert.equal(created.res.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.stamp.number, number);
  assert.equal(created.data.stamp.establishmentNumber, "001");
  assert.equal(created.data.stamp.expeditionPointCode, "001");
  assert.equal(created.data.stamp.sifenCode, "1");
  assert.equal(created.data.stamp.documentTypeLabel, "Factura electrónica");
  assert.equal(created.data.stamp.validTo, null);
  assert.equal(created.data.stamp.finalNumber, null);
  const id = created.data.stamp.id as string;

  const electronicWithExpiry = await jsonFetch("/api/stamps", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      number: "87654329",
      generationMedium: "7",
      documentTypeCode: "60",
      establishmentNumber: "001",
      expeditionPointCode: "002",
      validFrom: "2026-11-11",
      validTo: "2027-11-11",
      initialNumber: 1,
      finalNumber: 999,
    },
  });
  assert.equal(electronicWithExpiry.res.status, 400);
  assert.match(String(electronicWithExpiry.data.error), /vencimiento|número final/i);

  const preimpreso = await jsonFetch("/api/stamps", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      number: "87654330",
      generationMedium: "3",
      documentTypeCode: "1",
      establishmentNumber: "001",
      expeditionPointCode: "001",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
      initialNumber: 1,
      finalNumber: 500,
    },
  });
  assert.equal(preimpreso.res.status, 200, JSON.stringify(preimpreso.data));
  assert.equal(preimpreso.data.stamp.validTo, "2026-12-31");
  assert.equal(preimpreso.data.stamp.finalNumber, 500);
  await prisma.stamp.delete({ where: { id: preimpreso.data.stamp.id } });

  const wrongDoc = await jsonFetch("/api/stamps", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      number: "87654322",
      generationMedium: "1",
      documentTypeCode: "60",
      establishmentNumber: "001",
      expeditionPointCode: "001",
      validFrom: "2026-11-11",
      initialNumber: 1,
    },
  });
  assert.equal(wrongDoc.res.status, 400);

  const dup = await jsonFetch("/api/stamps", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      number,
      generationMedium: "7",
      documentTypeCode: "60",
      establishmentNumber: "001",
      expeditionPointCode: "001",
      validFrom: "2026-11-11",
      initialNumber: 1,
    },
  });
  assert.equal(dup.res.status, 409);

  const patched = await jsonFetch(`/api/stamps/${id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { decommissioned: true, documentTypeCode: "5020" },
  });
  assert.equal(patched.res.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.stamp.decommissioned, true);
  assert.equal(patched.data.stamp.documentTypeCode, "5020");
  assert.equal(patched.data.stamp.sifenCode, "5");

  const listed = await jsonFetch(`/api/stamps?companyId=${company.id}`, {
    cookie: jar.header(),
  });
  assert.equal(listed.res.status, 200);
  assert.ok((listed.data.stamps as Array<{ id: string }>).some((s) => s.id === id));

  const deleted = await jsonFetch(`/api/stamps/${id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(deleted.res.status, 200);

  console.log("OK HTTP: alta electrónica, rechazo medio/tipo, baja y iTiDE");
}

async function main() {
  assertCatalog();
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
