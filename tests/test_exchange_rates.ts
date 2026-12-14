/**
 * Cotizaciones: helpers + API HTTP (crear, duplicado, guardar días, listar, borrar, permisos).
 * Uso: npx tsx --env-file=.env tests/test_exchange_rates.ts
 * Requiere servidor en SUMMA_TEST_BASE (default http://127.0.0.1:8090).
 */
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody, demoPassword } from "./demo-auth";
import {
  MONTH_LABELS,
  QUOTE_CURRENCIES,
  currencyLabel,
  daysInMonth,
  periodLabel,
} from "../src/lib/currencies";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const prisma = new PrismaClient();

function cookieJar() {
  let cookie = "";
  return {
    store(res) {
      const set = res.headers.getSetCookie?.() || [];
      for (const c of set) {
        const part = c.split(";")[0];
        if (part.startsWith("summa_session=")) cookie = part;
      }
    },
    header() {
      return cookie;
    },
  };
}

async function jsonFetch(path, { method = "GET", body, cookie } = {}) {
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
  assert.equal(QUOTE_CURRENCIES.length, 4);
  assert.equal(MONTH_LABELS.length, 12);
  assert.equal(daysInMonth(2026, 2), 28);
  assert.equal(daysInMonth(2024, 2), 29);
  assert.equal(daysInMonth(2026, 12), 31);
  assert.equal(periodLabel(2026, 12), "12/2026");
  assert.ok(currencyLabel("USD").includes("Dólar"));
  assert.equal(currencyLabel("XXX"), "XXX");
  console.log("OK helpers: monedas, meses y días del mes");
}

async function main() {
  assertHelpers();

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
  const company = demo.subscription.companies.find((c) => c.active) || demo.subscription.companies[0];
  assert.ok(company, "empresa activa");

  const year = 2099;
  const month = 2;
  const currency = "USD";
  const expectedDays = daysInMonth(year, month);

  // Limpieza de corridas previas
  await prisma.exchangeRatePeriod.deleteMany({
    where: { companyId: company.id, year, month, currency },
  });

  // Sin companyId
  {
    const { res, data } = await jsonFetch("/api/exchange-rates", { cookie: jar.header() });
    assert.equal(res.status, 400, `companyId requerido: ${JSON.stringify(data)}`);
  }

  // Crear período
  const created = await jsonFetch("/api/exchange-rates", {
    method: "POST",
    cookie: jar.header(),
    body: { companyId: company.id, year, month, currency },
  });
  assert.equal(created.res.status, 200, `crear: ${JSON.stringify(created.data)}`);
  assert.equal(created.data.period.year, year);
  assert.equal(created.data.period.month, month);
  assert.equal(created.data.period.currency, currency);
  assert.equal(created.data.period.days.length, expectedDays, "días del mes creados");
  const periodId = created.data.period.id;

  // Duplicado mismo mes/año/moneda
  const dup = await jsonFetch("/api/exchange-rates", {
    method: "POST",
    cookie: jar.header(),
    body: { companyId: company.id, year, month, currency },
  });
  assert.equal(dup.res.status, 409, `duplicado: ${JSON.stringify(dup.data)}`);
  assert.match(String(dup.data.error || ""), /Ya existe/i);

  // Moneda inválida
  const badCur = await jsonFetch("/api/exchange-rates", {
    method: "POST",
    cookie: jar.header(),
    body: { companyId: company.id, year, month: 3, currency: "XYZ" },
  });
  assert.equal(badCur.res.status, 400, `moneda inválida: ${JSON.stringify(badCur.data)}`);

  // Mes inválido
  const badMonth = await jsonFetch("/api/exchange-rates", {
    method: "POST",
    cookie: jar.header(),
    body: { companyId: company.id, year, month: 13, currency: "EUR" },
  });
  assert.equal(badMonth.res.status, 400, `mes inválido: ${JSON.stringify(badMonth.data)}`);

  // Guardar compra/venta
  const patch = await jsonFetch(`/api/exchange-rates/${periodId}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: {
      days: [
        { day: 1, buy: 7200.5, sell: 7350 },
        { day: 2, buy: 7210, sell: 7360.25 },
        { day: 28, buy: null, sell: 7400 },
      ],
    },
  });
  assert.equal(patch.res.status, 200, `patch: ${JSON.stringify(patch.data)}`);
  const byDay = new Map(patch.data.period.days.map((d) => [d.day, d]));
  assert.equal(Number(byDay.get(1).buy), 7200.5);
  assert.equal(Number(byDay.get(1).sell), 7350);
  assert.equal(Number(byDay.get(2).buy), 7210);
  assert.equal(Number(byDay.get(28).sell), 7400);
  assert.equal(byDay.get(28).buy, null);

  // Día fuera de rango (feb 2099 no tiene 30)
  const badDay = await jsonFetch(`/api/exchange-rates/${periodId}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { days: [{ day: 30, buy: 1, sell: 1 }] },
  });
  assert.equal(badDay.res.status, 400, `día inválido: ${JSON.stringify(badDay.data)}`);
  assert.match(String(badDay.data.error || ""), /Día inválido/i);

  // GET por id
  const one = await jsonFetch(`/api/exchange-rates/${periodId}`, { cookie: jar.header() });
  assert.equal(one.res.status, 200);
  assert.equal(one.data.period.id, periodId);
  assert.equal(one.data.period.days.length, expectedDays);

  // Lista: filledDays = 3 (días 1, 2 y 28 con al menos un valor)
  const list = await jsonFetch(`/api/exchange-rates?companyId=${company.id}`, {
    cookie: jar.header(),
  });
  assert.equal(list.res.status, 200, `lista: ${JSON.stringify(list.data)}`);
  const row = list.data.periods.find((p) => p.id === periodId);
  assert.ok(row, "período en lista");
  assert.equal(row.filledDays, 3);
  assert.equal(row.dayCount, expectedDays);
  assert.equal(row.currency, "USD");

  // Persistencia en DB
  const dbDays = await prisma.exchangeRateDay.findMany({
    where: { periodId, OR: [{ buy: { not: null } }, { sell: { not: null } }] },
    orderBy: { day: "asc" },
  });
  assert.equal(dbDays.length, 3);

  // Sin sesión
  const noAuth = await jsonFetch(`/api/exchange-rates?companyId=${company.id}`);
  assert.equal(noAuth.res.status, 401);

  // Operador sin permiso cotizaciones
  const opEmail = `op-cotizaciones-test-${Date.now()}@summa.py`;
  const op = await prisma.user.create({
    data: {
      subscriptionId: demo.subscriptionId,
      email: opEmail,
      name: "Op Sin Cotizaciones",
      passwordHash: demo.passwordHash,
      kind: "OPERATOR",
      permissions: {
        personas: true,
        plan_cuentas: true,
        cotizaciones: false,
        asientos: true,
        libros_iva: true,
      },
      emailConfirmedAt: new Date(),
      active: true,
    },
  });
  try {
    const opJar = cookieJar();
    const opLogin = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ email: opEmail, password: demoPassword() }),
    });
    opJar.store(opLogin);
    assert.equal(opLogin.ok, true, "login operador");

    const forbidden = await jsonFetch(`/api/exchange-rates?companyId=${company.id}`, {
      cookie: opJar.header(),
    });
    assert.equal(forbidden.res.status, 403, `sin permiso: ${JSON.stringify(forbidden.data)}`);

    const forbidCreate = await jsonFetch("/api/exchange-rates", {
      method: "POST",
      cookie: opJar.header(),
      body: { companyId: company.id, year: 2098, month: 1, currency: "EUR" },
    });
    assert.equal(forbidCreate.res.status, 403);
  } finally {
    await prisma.user.delete({ where: { id: op.id } }).catch(() => undefined);
  }

  // Borrar
  const del = await jsonFetch(`/api/exchange-rates/${periodId}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(del.res.status, 200, `borrar: ${JSON.stringify(del.data)}`);

  const gone = await prisma.exchangeRatePeriod.findUnique({ where: { id: periodId } });
  assert.equal(gone, null, "período eliminado en DB");

  const afterDel = await jsonFetch(`/api/exchange-rates/${periodId}`, { cookie: jar.header() });
  assert.equal(afterDel.res.status, 404);

  console.log("OK test_exchange_rates: crear, duplicado, días, lista, permisos, borrar");
}

main()
  .catch((err) => {
    console.error("FAIL test_exchange_rates:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
