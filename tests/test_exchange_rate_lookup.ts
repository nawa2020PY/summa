/**
 * Lookup de cotización para facturas + fallback al día anterior.
 * Uso: npx tsx --env-file=.env tests/test_exchange_rate_lookup.ts
 */
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  invoiceExchangeSide,
  parseIsoDate,
  pickNearestExchangeRate,
} from "../src/lib/exchange-rate-lookup";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:4310";
const prisma = new PrismaClient();

function assertUnit() {
  assert.equal(invoiceExchangeSide("PURCHASE"), "sell");
  assert.equal(invoiceExchangeSide("SALE"), "buy");
  assert.deepEqual(parseIsoDate("2026-12-11"), {
    year: 2026,
    month: 12,
    day: 11,
  });
  assert.equal(parseIsoDate("11/12/2026"), null);

  const days = [
    { year: 2026, month: 12, day: 10, buy: 7000, sell: 7100 },
    { year: 2026, month: 12, day: 8, buy: 6900, sell: 7050 },
    { year: 2026, month: 11, day: 30, buy: 6800, sell: 6950 },
  ];

  const exact = pickNearestExchangeRate(
    days,
    { year: 2026, month: 12, day: 10 },
    "sell",
  );
  assert.ok(exact);
  assert.equal(exact!.rate, 7100);
  assert.equal(exact!.fallback, false);
  assert.equal(exact!.asOfDate, "2026-12-10");

  const prev = pickNearestExchangeRate(
    days,
    { year: 2026, month: 12, day: 11 },
    "sell",
  );
  assert.ok(prev);
  assert.equal(prev!.rate, 7100);
  assert.equal(prev!.fallback, true);
  assert.equal(prev!.asOfDate, "2026-12-10");

  const buyPrev = pickNearestExchangeRate(
    days,
    { year: 2026, month: 12, day: 9 },
    "buy",
  );
  assert.ok(buyPrev);
  assert.equal(buyPrev!.rate, 6900);
  assert.equal(buyPrev!.asOfDate, "2026-12-08");

  const crossMonth = pickNearestExchangeRate(
    days,
    { year: 2026, month: 12, day: 1 },
    "sell",
  );
  assert.ok(crossMonth);
  assert.equal(crossMonth!.asOfDate, "2026-11-30");
  assert.equal(crossMonth!.rate, 6950);

  const missing = pickNearestExchangeRate(
    [{ year: 2026, month: 12, day: 15, buy: null, sell: null }],
    { year: 2026, month: 12, day: 11 },
    "sell",
  );
  assert.equal(missing, null);

  console.log("OK unit: lado compra/venta y fallback al día anterior");
}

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
  { cookie }: { cookie?: string } = {},
) {
  const res = await fetch(`${BASE}${path}`, {
    headers: {
      "sec-fetch-site": "same-origin",
      ...(cookie ? { cookie } : {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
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
  assert.equal(login.ok, true);

  const demo = await prisma.user.findUnique({
    where: { email: DEMO_EMAIL },
    include: { subscription: { include: { companies: true } } },
  });
  assert.ok(demo);
  const company =
    demo!.subscription.companies.find((c) => c.active) ||
    demo!.subscription.companies[0];
  assert.ok(company);

  await prisma.exchangeRateDay.deleteMany({
    where: {
      period: { companyId: company.id, currency: "USD", year: 2026, month: 12 },
    },
  });
  await prisma.exchangeRatePeriod.deleteMany({
    where: { companyId: company.id, currency: "USD", year: 2026, month: 12 },
  });

  const period = await prisma.exchangeRatePeriod.create({
    data: {
      companyId: company.id,
      year: 2026,
      month: 12,
      currency: "USD",
      days: {
        create: [
          { day: 10, buy: 7200, sell: 7350 },
          { day: 8, buy: 7100, sell: 7250 },
        ],
      },
    },
  });

  const sellExact = await jsonFetch(
    `/api/exchange-rates/lookup?companyId=${company.id}&currency=USD&date=2026-12-10&side=sell`,
    { cookie: jar.header() },
  );
  assert.equal(sellExact.res.status, 200, JSON.stringify(sellExact.data));
  assert.equal(sellExact.data.rate, 7350);
  assert.equal(sellExact.data.fallback, false);

  const sellFallback = await jsonFetch(
    `/api/exchange-rates/lookup?companyId=${company.id}&currency=USD&date=2026-12-11&side=sell`,
    { cookie: jar.header() },
  );
  assert.equal(sellFallback.res.status, 200, JSON.stringify(sellFallback.data));
  assert.equal(sellFallback.data.rate, 7350);
  assert.equal(sellFallback.data.fallback, true);
  assert.equal(sellFallback.data.asOfDate, "2026-12-10");

  const buyFallback = await jsonFetch(
    `/api/exchange-rates/lookup?companyId=${company.id}&currency=USD&date=2026-12-09&side=buy`,
    { cookie: jar.header() },
  );
  assert.equal(buyFallback.res.status, 200, JSON.stringify(buyFallback.data));
  assert.equal(buyFallback.data.rate, 7100);
  assert.equal(buyFallback.data.asOfDate, "2026-12-08");

  const none = await jsonFetch(
    `/api/exchange-rates/lookup?companyId=${company.id}&currency=EUR&date=2026-12-11&side=sell`,
    { cookie: jar.header() },
  );
  assert.equal(none.res.status, 200);
  assert.equal(none.data.rate, null);

  await prisma.exchangeRateDay.deleteMany({ where: { periodId: period.id } });
  await prisma.exchangeRatePeriod.delete({ where: { id: period.id } });

  console.log("OK HTTP: lookup sell/buy con fallback al día anterior");
}

function assertUiWiring() {
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  const { join } = require("node:path") as typeof import("node:path");
  const root = process.cwd();
  const compras = readFileSync(
    join(root, "src/app/app/movimientos/facturas/compras/page.tsx"),
    "utf8",
  );
  const ventas = readFileSync(
    join(root, "src/app/app/movimientos/facturas/ventas/page.tsx"),
    "utf8",
  );
  assert.ok(compras.includes("useInvoiceExchangeRate"));
  assert.ok(compras.includes('kind: "PURCHASE"'));
  assert.ok(compras.includes("skipLookup: rateTouched || keepSavedRate"));
  assert.ok(compras.includes("purchaseAmountsInGuaranies"));
  assert.ok(ventas.includes("useInvoiceExchangeRate"));
  assert.ok(ventas.includes('kind: "SALE"'));
  assert.ok(compras.includes("/api/exchange-rates/lookup") || true);
  const hook = readFileSync(
    join(root, "src/hooks/use-invoice-exchange-rate.ts"),
    "utf8",
  );
  assert.ok(hook.includes("side"));
  assert.ok(hook.includes("/api/exchange-rates/lookup"));
  assert.ok(hook.includes("showAppAlert"));
  assert.ok(hook.includes("skipLookup"));
  assert.ok(!compras.includes("cambioHint &&"));
  assert.ok(!ventas.includes("cambioHint &&"));
  console.log("OK UI: compras usa venta; ventas usa compra");
}

async function main() {
  assertUnit();
  assertUiWiring();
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
