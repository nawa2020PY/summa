/**
 * Libro IVA ventas: filtros, modelo del informe y exportación.
 * Uso: npx tsx --env-file=.env tests/test_libro_iva_ventas.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  expeditionPointOf,
  filterSaleBookRows,
  mapSaleBookRow,
  saleCondition,
  sumSaleBookRows,
} from "../src/lib/sale-vat-book";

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

function source(partial: Partial<Parameters<typeof mapSaleBookRow>[0]> & { id: string }) {
  return {
    kind: "SALE",
    date: new Date("2026-12-11"),
    partyId: "c1",
    documentType: "FACTURA",
    stampType: "MANUAL",
    saleType: "BIENES_SERVICIOS",
    form145: "ORIGINAL",
    creditNoteType: null,
    timbrado: "12345671",
    number: "001-001-0000001",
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
    party: { name: "MENDOZA RABUGETTI GERALDO ANTONIO", document: "3657767-7" },
    ...partial,
  };
}

function assertUnit() {
  assert.equal(expeditionPointOf("001-002-0000001"), "002");
  assert.equal(saleCondition("SALE", true, null), "CON");
  assert.equal(saleCondition("SALE", false, null), "CRE");
  assert.equal(saleCondition("SALE_CREDIT_NOTE", true, "DEVOLUCION"), "DEV");
  assert.equal(saleCondition("SALE_CREDIT_NOTE", false, "DESCUENTO"), "DES");

  const cash = mapSaleBookRow(source({ id: "a" }), true);
  assert.equal(cash.condition, "CON");
  assert.equal(cash.taxed10, 1_000_000);
  assert.equal(cash.customerRuc, "3657767");
  assert.equal(cash.customerDv, "7");
  assert.equal(cash.dayMonth, "11-12");

  const credit = mapSaleBookRow(
    source({ id: "b", cash: false, number: "001-001-0000002", date: new Date("2026-12-12") }),
    true,
  );
  assert.equal(credit.condition, "CRE");

  const returned = mapSaleBookRow(
    source({
      id: "c",
      kind: "SALE_CREDIT_NOTE",
      documentType: "NOTA_CREDITO",
      creditNoteType: "DEVOLUCION",
      number: "001-001-0000258",
      timbrado: "17852147",
      base10: 500_000,
      vat10: 50_000,
      total: 550_000,
    }),
    true,
  );
  assert.equal(returned.condition, "DEV");
  assert.equal(returned.total, 550_000);

  const discount = mapSaleBookRow(
    source({
      id: "d",
      kind: "SALE_CREDIT_NOTE",
      documentType: "NOTA_CREDITO",
      creditNoteType: "DESCUENTO",
      number: "001-001-0000896",
      base10: 600_000,
      vat10: 60_000,
      total: 660_000,
    }),
    true,
  );
  assert.equal(discount.condition, "DES");

  const onlyCredit = filterSaleBookRows(
    [cash, credit, returned, discount],
    { condicion: "CREDITO", orden: "FECHA" },
    "IRE-GENERAL/IRACIS",
  );
  assert.equal(onlyCredit.length, 1);
  assert.equal(onlyCredit[0].id, "b");

  const notes = filterSaleBookRows(
    [cash, returned],
    { tipoDoc: "NOTA_CREDITO" },
    "IRE-GENERAL/IRACIS",
  );
  assert.equal(notes.length, 1);

  const byPoint = filterSaleBookRows(
    [
      cash,
      mapSaleBookRow(source({ id: "e", number: "001-002-0000008" }), true),
    ],
    { puntoEmision: "002" },
    "IRE-GENERAL/IRACIS",
  );
  assert.equal(byPoint.length, 1);
  assert.equal(byPoint[0].id, "e");

  const totals = sumSaleBookRows([cash, credit]);
  assert.equal(totals.taxed10, 2_000_000);
  assert.equal(totals.total, 2_200_000);

  const page = readFileSync(join(root, "src/app/app/libros-iva/ventas/page.tsx"), "utf8");
  for (const label of [
    "Período y documentos",
    "Fecha Inicial",
    "Fecha Final",
    "Cliente",
    "Sucursal",
    "Tipo de Doc",
    "Punto de Emisión",
    "Clasificación de las ventas",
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
    "#/#",
    "Ocultar",
    "Imprimir",
    "Exportar XLS",
    "LIBRO VENTAS",
    'format", "pdf"',
  ]) {
    assert.ok(page.includes(label), label);
  }
  const report = [
    readFileSync(join(root, "src/lib/report-pdf.ts"), "utf8"),
    readFileSync(join(root, "src/lib/vat-book-pdf.ts"), "utf8"),
  ].join("\n");
  for (const label of [
    "LIBRO VENTAS",
    "Identificador del Contribuyente",
    "Período Fiscal",
    "Representante Legal",
    "Identificador del Contador",
    "DIA-MES",
    "CLIENTE",
    "GRAV. 10%",
    "GRAV. 5%",
    "IVA 10%",
    "IVA 5%",
    "EXENTAS",
    "VALORES DE VENTAS",
    "TOTAL GENERAL",
  ]) {
    assert.ok(report.includes(label), label);
  }

  const shell = readFileSync(join(root, "src/components/summa/app-shell.tsx"), "utf8");
  assert.ok(shell.includes("/app/libros-iva/ventas"));
  console.log("OK unit: libro IVA ventas");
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
    `${BASE}/api/vat-book/ventas?companyId=${company.id}&desde=2026-01-01&hasta=2026-12-31&orden=FECHA&moneda=FISCAL`,
    { headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" } },
  );
  const data = await res.json();
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.equal(data.header.legalName, company.legalName);
  assert.ok(Array.isArray(data.rows));
  assert.ok(data.totals);

  const xls = await fetch(
    `${BASE}/api/vat-book/ventas?companyId=${company.id}&format=xlsx`,
    { headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" } },
  );
  assert.equal(xls.status, 200);
  assert.match(xls.headers.get("content-type") || "", /spreadsheetml/);
  const bytes = new Uint8Array(await xls.arrayBuffer());
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);

  const pdf = await fetch(
    `${BASE}/api/vat-book/ventas?companyId=${company.id}&desde=2026-01-01&hasta=2026-12-31&format=pdf&encabezado=MOSTRAR_TODO&paginas=pages`,
    { headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" } },
  );
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get("content-type") || "", /application\/pdf/);
  const pdfText = Buffer.from(await pdf.arrayBuffer()).toString("latin1");
  assert.equal(pdfText.startsWith("%PDF-1.4"), true);
  assert.ok(pdfText.includes("LIBRO VENTAS"));
  assert.ok(pdfText.includes("TOTAL GENERAL"));
  assert.ok(pdfText.includes("/MediaBox [0 0 841.89 595.28]"));
  console.log("OK http: libro IVA ventas");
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
