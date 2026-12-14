/**
 * Parser DNIT + endpoint HTTP de cotizaciones.
 * Uso: npx tsx --env-file=.env tests/test_dnit_cotizaciones.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  DNIT_COTIZACIONES_URL_DEFAULT,
  clearDnitHtmlCache,
  fetchDnitRates,
  getDnitCotizacionesUrl,
  normalizeDnitUrl,
  parseDnitHtml,
  parseDnitNumber,
} from "../src/lib/dnit-cotizaciones";
import { PrismaClient } from "@prisma/client";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const fixture = readFileSync(
  join(process.cwd(), "tests/fixtures/dnit-cotizaciones-sample.html"),
  "utf8",
);

function cookieJar() {
  let cookie = "";
  return {
    store(res: Response) {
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

function assertUrlResolution() {
  assert.equal(normalizeDnitUrl(""), null);
  assert.equal(normalizeDnitUrl("no-es-url"), null);
  assert.equal(
    normalizeDnitUrl("https://www.dnit.gov.py/web/portal-institucional/cotizaciones/"),
    "https://www.dnit.gov.py/web/portal-institucional/cotizaciones",
  );
  assert.equal(getDnitCotizacionesUrl({ env: {} }), DNIT_COTIZACIONES_URL_DEFAULT);
  assert.equal(
    getDnitCotizacionesUrl({
      env: { SUMMA_DNIT_COTIZACIONES_URL: "https://ejemplo.test/cotizaciones" },
    }),
    "https://ejemplo.test/cotizaciones",
  );
  assert.equal(
    getDnitCotizacionesUrl({
      companyUrl: "https://empresa.test/dnit",
      env: { SUMMA_DNIT_COTIZACIONES_URL: "https://ejemplo.test/cotizaciones" },
    }),
    "https://empresa.test/dnit",
  );
  console.log("OK URL DNIT: empresa > env > default");
}

function assertParser() {
  assert.equal(parseDnitNumber("6.441,71"), 6441.71);
  assert.equal(parseDnitNumber("3,90"), 3.9);
  assert.equal(parseDnitNumber("6,441.71"), 6441.71);
  assert.equal(parseDnitNumber("ND"), null);
  assert.equal(parseDnitNumber(""), null);

  const usdNov = parseDnitHtml(fixture, 2026, 11, "USD");
  assert.ok(usdNov.length >= 28, `días nov USD: ${usdNov.length}`);
  const d6 = usdNov.find((d) => d.day === 6);
  assert.ok(d6);
  assert.equal(d6!.buy, 6441.71);
  assert.equal(d6!.sell, 6507.73);

  const eurNov = parseDnitHtml(fixture, 2026, 11, "EUR");
  const e6 = eurNov.find((d) => d.day === 6);
  assert.ok(e6);
  assert.equal(e6!.buy, 7180.57);
  assert.equal(e6!.sell, 7254.82);

  const ars = parseDnitHtml(fixture, 2026, 11, "ARS");
  const a1 = ars.find((d) => d.day === 1);
  assert.equal(a1?.buy, 3.85);

  const missing = parseDnitHtml(fixture, 2090, 1, "USD");
  assert.equal(missing.length, 0);

  console.log("OK parser DNIT: números PY + Nov/2026 USD/EUR/ARS");
}

async function assertFetchFromFixture() {
  clearDnitHtmlCache();
  const result = await fetchDnitRates(2026, 11, "USD", { html: fixture });
  assert.equal(result.source, "dnit");
  assert.ok(result.filledDays >= 28);
  assert.equal(result.days.find((d) => d.day === 6)?.buy, 6441.71);
  console.log("OK fetchDnitRates con HTML fixture");
}

async function assertHttp() {
  const prisma = new PrismaClient();
  const jar = cookieJar();
  try {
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
    const company = demo!.subscription.companies.find((c) => c.active) || demo!.subscription.companies[0];
    assert.ok(company);

    const badUrl = await fetch(`${BASE}/api/companies/${company.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: jar.header(),
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ dnitCotizacionesUrl: "no-es-url" }),
    });
    assert.equal(badUrl.status, 400, "URL inválida en Empresas");

    const saveUrl = await fetch(`${BASE}/api/companies/${company.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: jar.header(),
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({
        dnitCotizacionesUrl: DNIT_COTIZACIONES_URL_DEFAULT + "/",
      }),
    });
    const saved = await saveUrl.json();
    assert.equal(saveUrl.status, 200, JSON.stringify(saved));
    assert.equal(saved.company.dnitCotizacionesUrl, DNIT_COTIZACIONES_URL_DEFAULT);

    const bad = await fetch(`${BASE}/api/exchange-rates/dnit?year=2026`, {
      headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" },
    });
    assert.equal(bad.status, 400);

    const noAuth = await fetch(`${BASE}/api/exchange-rates/dnit?year=2026&month=11&currency=USD`);
    assert.equal(noAuth.status, 401);

    const ok = await fetch(
      `${BASE}/api/exchange-rates/dnit?year=2026&month=11&currency=USD&companyId=${company.id}&force=1`,
      { headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" } },
    );
    const body = await ok.json();
    assert.equal(ok.status, 200, JSON.stringify(body));
    assert.match(String(body.message || ""), /DNIT/i);
    assert.equal(body.result.url, DNIT_COTIZACIONES_URL_DEFAULT);
    assert.ok(body.result?.filledDays >= 1, "días DNIT en vivo");
    const day6 = body.result.days.find((d: { day: number }) => d.day === 6);
    assert.ok(day6, "día 6");
    assert.equal(Number(day6.buy), 6441.71);
    assert.equal(Number(day6.sell), 6507.73);

    const empty = await fetch(
      `${BASE}/api/exchange-rates/dnit?year=2090&month=1&currency=USD&companyId=${company.id}&force=1`,
      { headers: { cookie: jar.header(), "sec-fetch-site": "same-origin" } },
    );
    assert.equal(empty.status, 404);

    // restaurar vacío = default
    await fetch(`${BASE}/api/companies/${company.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie: jar.header(),
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ dnitCotizacionesUrl: "" }),
    });

    console.log("OK API DNIT + URL en Empresas (vivo + 404 + validación)");
  } finally {
    await prisma.$disconnect();
  }
}

async function main() {
  assertUrlResolution();
  assertParser();
  await assertFetchFromFixture();
  await assertHttp();
}

main().catch((err) => {
  console.error("FAIL test_dnit_cotizaciones:", err);
  process.exitCode = 1;
});
