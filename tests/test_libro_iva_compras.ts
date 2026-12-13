/**
 * Libro IVA compras: filtros, modelo del informe y exportación.
 * Uso: npx tsx --env-file=.env tests/test_libro_iva_compras.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { buildPurchaseBookPdf } from "../src/lib/vat-book-pdf";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  dayMonth,
  filterPurchaseBookRows,
  mapPurchaseBookRow,
  splitSupplierDocument,
  sumPurchaseBookRows,
} from "../src/lib/purchase-vat-book";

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

function assertUnit() {
  assert.deepEqual(splitSupplierDocument("0000000-0"), { ruc: "0000000", dv: "0" });
  assert.equal(dayMonth("2026-12-11"), "11-12");

  const cash = mapPurchaseBookRow(
    {
      id: "a",
      kind: "PURCHASE",
      date: new Date("2026-12-11"),
      partyId: "p1",
      documentType: "FACTURA",
      stampType: "MANUAL",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      timbrado: "00000001",
      number: "001-001-0000412",
      currency: "PYG",
      exchangeRate: 1,
      base10: 18_600_000,
      vat10: 1_860_000,
      base5: 0,
      vat5: 0,
      exempt: 0,
      rounding: 0,
      total: 20_460_000,
      cash: true,
      party: { name: "PROVEEDOR FICTICIO DE PRUEBA", document: "0000000-0" },
    },
    true,
  );
  assert.equal(cash.condition, "CON");
  assert.equal(cash.taxed10, 18_600_000);
  assert.equal(cash.vat10, 1_860_000);
  assert.equal(cash.total, 20_460_000);
  assert.equal(cash.supplierRuc, "0000000");
  assert.equal(cash.supplierDv, "0");

  const credit = mapPurchaseBookRow(
    {
      id: "b",
      kind: "PURCHASE",
      date: new Date("2026-12-11"),
      partyId: "p1",
      documentType: "FACTURA",
      stampType: "MANUAL",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      timbrado: "00000001",
      number: "001-001-0000563",
      currency: "PYG",
      exchangeRate: 1,
      base10: 5_000_000,
      vat10: 500_000,
      base5: 0,
      vat5: 0,
      exempt: 0,
      rounding: 0,
      total: 5_500_000,
      cash: false,
      party: { name: "PROVEEDOR FICTICIO DE PRUEBA", document: "0000000-0" },
    },
    true,
  );
  assert.equal(credit.condition, "CRE");

  const noteVoucher = {
    id: "c",
    kind: "PURCHASE_CREDIT_NOTE",
    date: new Date("2026-12-12"),
    partyId: "p1",
    documentType: "NOTA_CREDITO",
    stampType: "MANUAL",
    form120: "DIRECTO",
    form145: "ORIGINAL",
    timbrado: "00000002",
    number: "001-001-0000563",
    currency: "PYG",
    exchangeRate: 1,
    base10: 1_000_000,
    vat10: 100_000,
    base5: 0,
    vat5: 0,
    exempt: 0,
    rounding: 0,
    total: 1_100_000,
    cash: true,
    party: { name: "PROVEEDOR FICTICIO DE PRUEBA", document: "0000000-0" },
  };
  const note = mapPurchaseBookRow(noteVoucher, true);
  assert.equal(note.total, -1_100_000);

  const salesCredit = mapPurchaseBookRow(
    { ...noteVoucher, kind: "SALE_CREDIT_NOTE", base10: 200_000, vat10: 20_000, total: 220_000 },
    true,
  );
  assert.equal(salesCredit.condition, "DEV");
  assert.deepEqual(
    filterPurchaseBookRows([cash, salesCredit], { tipoDoc: "notas-credito-venta" }, null),
    [salesCredit],
  );
  assert.deepEqual(
    filterPurchaseBookRows([cash, salesCredit], { tipoDoc: "facturas-compra" }, null),
    [cash],
  );
  assert.deepEqual(
    filterPurchaseBookRows([cash, salesCredit], { tipoDoc: "despacho" }, null),
    [],
  );
  assert.equal(sumPurchaseBookRows([cash, credit, salesCredit]).total, 26_180_000);

  const pdfRows = [cash, credit, ...Array.from({ length: 150 }, () => salesCredit)];
  const preview = buildPurchaseBookPdf({
    header: {
      legalName: "CONTRIBUYENTE FICTICIO",
      ruc: "00000000-0",
      representativeName: "",
      accountantName: "",
      accountantDocument: "",
      activity: "",
      desde: "2026-01-01",
      hasta: "2026-12-31",
    },
    rows: pdfRows,
    totals: sumPurchaseBookRows(pdfRows),
    pageMode: "pages",
  }).toString("latin1");
  assert.ok(preview.startsWith("%PDF-1.4"));
  assert.ok(preview.includes("(LIBRO COMPRAS)"));
  assert.ok(preview.includes("(DEV)"));
  assert.ok(preview.split("/Type /Page ").length > 2);

  const onlyCash = filterPurchaseBookRows(
    [cash, credit, note],
    { condicion: "CONTADO", orden: "FECHA" },
    "IRE-GENERAL/IRACIS",
  );
  assert.equal(onlyCash.length, 2);
  const totals = sumPurchaseBookRows([cash, credit]);
  assert.equal(totals.taxed10, 23_600_000);
  assert.equal(totals.vat10, 2_360_000);
  assert.equal(totals.total, 25_960_000);

  const page = readFileSync(
    join(root, "src/app/app/libros-iva/compras/page.tsx"),
    "utf8",
  );
  for (const label of [
    "Período y documentos",
    "Fecha Inicial",
    "Fecha Final",
    "Proveedor",
    "Sucursal",
    "Tipo de Doc",
    "Clasificación de las compras",
    "Actividad",
    "Tipo de Operación",
    "Declaraciones",
    "Tipo Comprobante",
    "Cond. de Pago",
    "Presentación del informe",
    "Ordenar por",
    "Encabezado",
    "MOSTRAR TODO",
    "Moneda",
    "Fiscal",
    "Origen",
    "N° de Página",
    "No mostrar",
    "Imprimir",
    "Exportar XLS",
    "LIBRO COMPRAS",
    'format", "pdf"',
  ]) {
    assert.ok(page.includes(label), label);
  }
  const report = [
    readFileSync(join(root, "src/lib/report-pdf.ts"), "utf8"),
    readFileSync(join(root, "src/lib/vat-book-pdf.ts"), "utf8"),
  ].join("\n");
  for (const label of [
    "LIBRO COMPRAS",
    "Identificador del Contribuyente",
    "Período Fiscal",
    "Representante Legal",
    "Identificador del Contador",
    "DIA-MES",
    "GRAV. 10%",
    "GRAV. 5%",
    "IVA 10%",
    "IVA 5%",
    "EXENTAS",
    "BASE IMP.",
    "TOTAL GENERAL",
    "PROVEEDOR",
    "VALORES DE COMPRAS",
  ]) {
    assert.ok(report.includes(label), label);
  }

  const shell = readFileSync(join(root, "src/components/summa/app-shell.tsx"), "utf8");
  assert.ok(shell.includes("/app/libros-iva/compras"));
  console.log("OK unit: libro IVA compras");
}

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
  assert.equal(login.status, 200, "login demo");

  const user = await prisma.user.findUnique({ where: { email: DEMO_EMAIL } });
  assert.ok(user);
  const company = await prisma.company.findFirst({
    where: { subscriptionId: user.subscriptionId, active: true },
    orderBy: { createdAt: "asc" },
  });
  assert.ok(company);

  const res = await fetch(
    `${BASE}/api/vat-book/compras?companyId=${company.id}&desde=2026-01-01&hasta=2026-12-31&orden=FECHA&moneda=FISCAL`,
    { headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" } },
  );
  const data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.equal(data.header.legalName, company.legalName);
  assert.ok(Array.isArray(data.rows));
  assert.ok(data.totals);

  const xls = await fetch(
    `${BASE}/api/vat-book/compras?companyId=${company.id}&format=xlsx`,
    { headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" } },
  );
  assert.equal(xls.status, 200);
  assert.match(xls.headers.get("content-type") || "", /spreadsheetml/);
  const bytes = new Uint8Array(await xls.arrayBuffer());
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);

  const pdf = await fetch(
    `${BASE}/api/vat-book/compras?companyId=${company.id}&desde=2026-01-01&hasta=2026-12-31&format=pdf&encabezado=MOSTRAR_TODO&paginas=pages`,
    { headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" } },
  );
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get("content-type") || "", /application\/pdf/);
  const pdfText = Buffer.from(await pdf.arrayBuffer()).toString("latin1");
  assert.equal(pdfText.startsWith("%PDF-1.4"), true);
  assert.ok(pdfText.includes("LIBRO COMPRAS"));
  assert.ok(pdfText.includes("TOTAL GENERAL"));
  assert.ok(pdfText.includes("BASE IMP."));
  console.log("OK http: libro IVA compras");
}

async function main() {
  assertUnit();
  await assertHttp();
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
