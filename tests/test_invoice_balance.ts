/**
 * Saldo de facturas de compra y venta: pagado/cobrado y pendiente.
 * Uso: npx tsx --env-file=.env tests/test_invoice_balance.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  invoiceSettlement,
  postedCreditTotal,
} from "../src/lib/invoice-settlement";
import {
  backfillInvoiceBalances,
  refreshInvoiceBalance,
} from "../src/lib/invoice-balance";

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

function assertUnit() {
  assert.deepEqual(
    invoiceSettlement({ total: 110000, cash: true }),
    { settledAmount: 0, balance: 110000, creditTotal: 0 },
  );
  assert.deepEqual(
    invoiceSettlement({ total: 110000, cash: true, settledAmount: 110000 }),
    { settledAmount: 110000, balance: 0, creditTotal: 0 },
  );
  assert.deepEqual(
    invoiceSettlement({ total: 110000, cash: false }),
    { settledAmount: 0, balance: 110000, creditTotal: 0 },
  );
  assert.deepEqual(
    invoiceSettlement({
      total: 110000,
      cash: false,
      settledAmount: 40000,
    }),
    { settledAmount: 40000, balance: 70000, creditTotal: 0 },
  );
  assert.deepEqual(
    invoiceSettlement({
      total: 110000,
      cash: false,
      settledAmount: 20000,
      creditTotal: 30000,
    }),
    { settledAmount: 20000, balance: 60000, creditTotal: 30000 },
  );
  assert.deepEqual(
    invoiceSettlement({
      total: 110000,
      cash: true,
      creditTotal: 30000,
    }),
    { settledAmount: 0, balance: 80000, creditTotal: 30000 },
  );
  assert.deepEqual(
    invoiceSettlement({
      total: 50000,
      cash: false,
      settledAmount: 80000,
    }),
    { settledAmount: 50000, balance: 0, creditTotal: 0 },
  );
  assert.deepEqual(
    invoiceSettlement({
      total: 10000,
      cash: false,
      creditTotal: 15000,
    }),
    { settledAmount: 0, balance: 0, creditTotal: 15000 },
  );
  assert.equal(
    postedCreditTotal([
      { total: 30000, journals: [{ status: "POSTED" }] },
      { total: 10000, journals: [{ status: "DRAFT" }] },
      { total: 5000, journals: [{ status: "VOID" }] },
      { total: 2000, journals: [] },
    ]),
    30000,
  );

  const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");
  assert.ok(schema.includes("settledAmount"));
  assert.ok(schema.includes("balanceAmount"));

  const purchases = readFileSync(
    join(root, "src/app/app/movimientos/facturas/compras/page.tsx"),
    "utf8",
  );
  assert.ok(purchases.includes('header: "Pagado"'));
  assert.ok(purchases.includes('header: "Saldo"'));
  assert.ok(purchases.includes('label: "Pagado"'));
  assert.ok(purchases.includes('label: "Saldo"'));
  assert.ok(purchases.includes("invoiceSettlement"));

  const sales = readFileSync(
    join(root, "src/app/app/movimientos/facturas/ventas/page.tsx"),
    "utf8",
  );
  assert.ok(sales.includes('header: "Cobrado"'));
  assert.ok(sales.includes('header: "Saldo"'));
  assert.ok(sales.includes('label: "Cobrado"'));
  assert.ok(sales.includes('label: "Saldo"'));
  assert.ok(sales.includes("invoiceSettlement"));
  console.log("OK unidad: saldo contado, crédito, parcial y notas");
}

async function cleanup(companyId: string) {
  const rows = await prisma.fiscalVoucher.findMany({
    where: {
      companyId,
      kind: { in: ["PURCHASE", "SALE", "PURCHASE_CREDIT_NOTE"] },
      number: {
        in: [
          "001-077-0000001",
          "001-077-0000002",
          "001-008-0000771",
          "001-008-0000772",
          "001-088-0000770",
        ],
      },
    },
    include: { journals: true },
  });
  const notes = rows.filter((r) => r.kind === "PURCHASE_CREDIT_NOTE");
  const invoices = rows.filter((r) => r.kind !== "PURCHASE_CREDIT_NOTE");
  for (const v of [...notes, ...invoices]) {
    for (const j of v.journals) {
      await prisma.journalLine.deleteMany({ where: { journalId: j.id } });
      await prisma.journalEntry.delete({ where: { id: j.id } });
    }
    await prisma.fiscalVoucher.delete({ where: { id: v.id } });
  }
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
  await cleanup(company.id);

  const supplier = await prisma.party.findFirst({
    where: {
      companyId: company.id,
      active: true,
      kind: { in: ["SUPPLIER", "BOTH"] },
    },
  });
  const customer = await prisma.party.findFirst({
    where: {
      companyId: company.id,
      active: true,
      kind: { in: ["CUSTOMER", "BOTH"] },
    },
  });
  assert.ok(supplier, "hace falta un proveedor demo");
  assert.ok(customer, "hace falta un cliente demo");

  const cashPurchase = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-15",
      partyId: supplier!.id,
      stampType: "MANUAL",
      documentType: "FACTURA",
      timbrado: "19253888",
      number: "001-077-0000001",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: true,
      base10: 110000,
      base5: 0,
      exempt: 0,
    },
  });
  assert.equal(cashPurchase.res.status, 200, JSON.stringify(cashPurchase.data));
  assert.equal(cashPurchase.data.purchase.total, 110000);
  assert.equal(cashPurchase.data.purchase.settledAmount, 0);
  assert.equal(cashPurchase.data.purchase.balance, 110000);
  const cashStored = await prisma.fiscalVoucher.findUnique({
    where: { id: cashPurchase.data.purchase.id },
  });
  assert.equal(Number(cashStored!.settledAmount), 0);
  assert.equal(Number(cashStored!.balanceAmount), 110000);

  const creditPurchase = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-15",
      partyId: supplier!.id,
      stampType: "MANUAL",
      documentType: "FACTURA",
      timbrado: "19253888",
      number: "001-077-0000002",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: false,
      dueDate: "2026-04-15",
      installments: 1,
      base10: 110000,
      base5: 0,
      exempt: 0,
    },
  });
  assert.equal(creditPurchase.res.status, 200, JSON.stringify(creditPurchase.data));
  assert.equal(creditPurchase.data.purchase.settledAmount, 0);
  assert.equal(creditPurchase.data.purchase.balance, 110000);
  const creditId = creditPurchase.data.purchase.id as string;
  const creditStored = await prisma.fiscalVoucher.findUnique({
    where: { id: creditId },
  });
  assert.equal(Number(creditStored!.settledAmount), 0);
  assert.equal(Number(creditStored!.balanceAmount), 110000);

  await prisma.fiscalVoucher.update({
    where: { id: creditId },
    data: { settledAmount: 40000 },
  });
  await refreshInvoiceBalance(prisma, creditId);
  const partial = await jsonFetch(`/api/purchases/${creditId}`, {
    cookie: jar.header(),
  });
  assert.equal(partial.res.status, 200, JSON.stringify(partial.data));
  assert.equal(partial.data.purchase.settledAmount, 40000);
  assert.equal(partial.data.purchase.balance, 70000);
  const partialStored = await prisma.fiscalVoucher.findUnique({
    where: { id: creditId },
  });
  assert.equal(Number(partialStored!.balanceAmount), 70000);

  const resized = await jsonFetch(`/api/purchases/${creditId}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { base10: 88000 },
  });
  assert.equal(resized.res.status, 200, JSON.stringify(resized.data));
  assert.equal(resized.data.purchase.total, 98000);
  assert.equal(resized.data.purchase.settledAmount, 40000);
  assert.equal(resized.data.purchase.balance, 58000);
  const resizedTotal = Number(resized.data.purchase.total);

  await prisma.fiscalVoucher.update({
    where: { id: cashPurchase.data.purchase.id },
    data: { settledAmount: 0, balanceAmount: 0 },
  });
  await backfillInvoiceBalances(prisma, company.id);
  const backfilled = await prisma.fiscalVoucher.findUnique({
    where: { id: cashPurchase.data.purchase.id },
  });
  assert.equal(Number(backfilled!.balanceAmount), 110000);
  assert.equal(Number(backfilled!.settledAmount), 0);
  assert.equal(Number(backfilled!.total), 110000);

  const listed = await jsonFetch(`/api/purchases?companyId=${company.id}`, {
    cookie: jar.header(),
  });
  assert.equal(listed.res.status, 200, JSON.stringify(listed.data));
  const listedCredit = listed.data.purchases.find(
    (r: { id: string }) => r.id === creditId,
  );
  assert.equal(listedCredit.settledAmount, 40000);
  assert.equal(listedCredit.balance, 58000);
  const listedCash = listed.data.purchases.find(
    (r: { id: string }) => r.id === cashPurchase.data.purchase.id,
  );
  assert.equal(listedCash.settledAmount, 0);
  assert.equal(listedCash.balance, 110000);

  const postedCredit = await jsonFetch(`/api/purchases/${creditId}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "post" },
  });
  assert.equal(postedCredit.res.status, 200, JSON.stringify(postedCredit.data));
  assert.equal(postedCredit.data.purchase.balance, 58000);

  const draftNote = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: supplier!.id,
      relatedVoucherId: creditId,
      stampType: "MANUAL",
      timbrado: "19253888",
      number: "001-088-0000770",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: false,
      dueDate: "2026-04-30",
      currency: "PYG",
      exchangeRate: 1,
      base10: 22000,
      vat10: 2000,
      base5: 0,
      vat5: 0,
      exempt: 0,
      rounding: 0,
    },
  });
  assert.equal(draftNote.res.status, 200, JSON.stringify(draftNote.data));
  const afterDraft = await jsonFetch(`/api/purchases/${creditId}`, {
    cookie: jar.header(),
  });
  assert.equal(afterDraft.data.purchase.balance, 58000);
  assert.equal(afterDraft.data.purchase.creditTotal, 0);

  const noteTotal = Number(draftNote.data.creditNote.total);
  const postedNote = await jsonFetch(
    `/api/purchase-credit-notes/${draftNote.data.creditNote.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "post" },
    },
  );
  assert.equal(postedNote.res.status, 200, JSON.stringify(postedNote.data));
  const afterNote = await jsonFetch(`/api/purchases/${creditId}`, {
    cookie: jar.header(),
  });
  assert.equal(afterNote.data.purchase.creditTotal, noteTotal);
  assert.equal(afterNote.data.purchase.settledAmount, 40000);
  assert.equal(afterNote.data.purchase.balance, resizedTotal - noteTotal - 40000);
  const afterNoteStored = await prisma.fiscalVoucher.findUnique({
    where: { id: creditId },
  });
  assert.equal(
    Number(afterNoteStored!.balanceAmount),
    resizedTotal - noteTotal - 40000,
  );

  const unpostedNote = await jsonFetch(
    `/api/purchase-credit-notes/${draftNote.data.creditNote.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "unpost" },
    },
  );
  assert.equal(unpostedNote.res.status, 200, JSON.stringify(unpostedNote.data));
  const afterUnpost = await jsonFetch(`/api/purchases/${creditId}`, {
    cookie: jar.header(),
  });
  assert.equal(afterUnpost.data.purchase.balance, 58000);
  assert.equal(afterUnpost.data.purchase.creditTotal, 0);

  const cashSale = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-15",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000771",
      form145: "ORIGINAL",
      cash: true,
      base10: 55000,
      base5: 0,
      exempt: 0,
    },
  });
  assert.equal(cashSale.res.status, 200, JSON.stringify(cashSale.data));
  assert.equal(cashSale.data.sale.total, 55000);
  assert.equal(cashSale.data.sale.settledAmount, 0);
  assert.equal(cashSale.data.sale.balance, 55000);

  const creditSale = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-15",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000772",
      form145: "ORIGINAL",
      cash: false,
      dueDate: "2026-04-15",
      installments: 2,
      base10: 55000,
      base5: 0,
      exempt: 0,
    },
  });
  assert.equal(creditSale.res.status, 200, JSON.stringify(creditSale.data));
  assert.equal(creditSale.data.sale.settledAmount, 0);
  assert.equal(creditSale.data.sale.balance, 55000);
  const saleId = creditSale.data.sale.id as string;

  await prisma.fiscalVoucher.update({
    where: { id: saleId },
    data: { settledAmount: 15000 },
  });
  await refreshInvoiceBalance(prisma, saleId);
  const salePartial = await jsonFetch(`/api/sales/${saleId}`, {
    cookie: jar.header(),
  });
  assert.equal(salePartial.res.status, 200, JSON.stringify(salePartial.data));
  assert.equal(salePartial.data.sale.settledAmount, 15000);
  assert.equal(salePartial.data.sale.balance, 40000);

  const saleToCash = await jsonFetch(`/api/sales/${saleId}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { cash: true },
  });
  assert.equal(saleToCash.res.status, 200, JSON.stringify(saleToCash.data));
  assert.equal(saleToCash.data.sale.settledAmount, 15000);
  assert.equal(saleToCash.data.sale.balance, 40000);

  const listedSales = await jsonFetch(`/api/sales?companyId=${company.id}`, {
    cookie: jar.header(),
  });
  assert.equal(listedSales.res.status, 200);
  const listedSale = listedSales.data.sales.find(
    (r: { id: string }) => r.id === saleId,
  );
  assert.equal(listedSale.settledAmount, 15000);
  assert.equal(listedSale.balance, 40000);

  const anon = await jsonFetch(`/api/purchases?companyId=${company.id}`);
  assert.equal(anon.res.status, 401);

  await cleanup(company.id);
  console.log("OK HTTP: saldo de compras y ventas, pago parcial y nota de crédito");
}

async function main() {
  assertUnit();
  await assertHttp();
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
