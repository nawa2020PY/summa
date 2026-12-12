/**
 * Prueba local: un comprobante no puede usar cuentas ni personas de otra empresa.
 * Uso: node --env-file=.env tests/test_vouchers_isolation.mjs
 * (o con el servidor en 127.0.0.1:4310)
 */
import { PrismaClient } from "@prisma/client";


function demoLoginBody() {
  const password = process.env.SEED_DEMO_PASSWORD?.trim();
  if (!password) throw new Error("Falta SEED_DEMO_PASSWORD en el entorno (.env)");
  return { email: "demo@summa.py", password };
}
const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:4310";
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

async function main() {
  const jar = cookieJar();
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(demoLoginBody()),
  });
  jar.store(login);
  if (!login.ok) throw new Error("login falló");

  const demo = await prisma.user.findUnique({
    where: { email: demoLoginBody().email },
    include: { subscription: { include: { companies: { include: { accounts: true, parties: true } } } } },
  });
  if (!demo) throw new Error("faltan datos seed");

  const companiesByAccounts = [...demo.subscription.companies].sort(
    (a, b) => b.accounts.length - a.accounts.length,
  );
  let companyA = companiesByAccounts[0];
  let companyB = companiesByAccounts[1];
  if (!companyB) {
    companyB = await prisma.company.create({
      data: {
        subscriptionId: demo.subscriptionId,
        legalName: "EMPRESA B TEST",
        ruc: "80055555-4",
        activity: "TEST",
      },
    });
    // cuenta imputable mínima
    await prisma.account.create({
      data: {
        companyId: companyB.id,
        code: "99.99.99",
        name: "Cuenta B",
        type: "IMPUTABLE",
      },
    });
    await prisma.party.create({
      data: {
        companyId: companyB.id,
        kind: "SUPPLIER",
        document: "80077777-8",
        name: "Proveedor B",
      },
    });
    companyB = await prisma.company.findUniqueOrThrow({
      where: { id: companyB.id },
      include: { accounts: true, parties: true },
    });
  }

  const acctB = companyB.accounts.find((a) => a.type === "IMPUTABLE") || companyB.accounts[0];
  const partyB = companyB.parties[0];
  const acctA1 = companyA.accounts.find((a) => a.type === "IMPUTABLE");
  const acctA2 = companyA.accounts.filter((a) => a.type === "IMPUTABLE")[1];
  if (!acctB || !partyB || !acctA1 || !acctA2) throw new Error("faltan cuentas/personas");

  const badAccount = await fetch(`${BASE}/api/vouchers`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      cookie: jar.header(),
    },
    body: JSON.stringify({
      companyId: companyA.id,
      kind: "PURCHASE",
      date: "2026-12-08",
      base10: 1000,
      vat10: 0,
      lines: [
        { accountId: acctB.id, debit: 1000, credit: 0 },
        { accountId: acctA2.id, debit: 0, credit: 1000 },
      ],
    }),
  });
  const badAccountBody = await badAccount.json();
  if (badAccount.status !== 400) {
    throw new Error(`esperaba 400 por cuenta ajena, got ${badAccount.status} ${JSON.stringify(badAccountBody)}`);
  }

  const badParty = await fetch(`${BASE}/api/vouchers`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      cookie: jar.header(),
    },
    body: JSON.stringify({
      companyId: companyA.id,
      kind: "PURCHASE",
      date: "2026-12-08",
      partyId: partyB.id,
      base10: 1000,
      vat10: 0,
      lines: [
        { accountId: acctA1.id, debit: 1000, credit: 0 },
        { accountId: acctA2.id, debit: 0, credit: 1000 },
      ],
    }),
  });
  const badPartyBody = await badParty.json();
  if (badParty.status !== 400) {
    throw new Error(`esperaba 400 por persona ajena, got ${badParty.status} ${JSON.stringify(badPartyBody)}`);
  }

  const paidPlan = await fetch(`${BASE}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify({
      name: "Hack Plan",
      email: `hack-plan-${Date.now()}@summa.py`,
      password: "PasswordLarga1",
      planCode: "estudio",
    }),
  });
  const paidBody = await paidPlan.json();
  if (!paidPlan.ok) throw new Error(`registro con plan debería funcionar: ${JSON.stringify(paidBody)}`);
  const created = await prisma.user.findUnique({
    where: { id: paidBody.userId },
    include: { subscription: { include: { plan: true } } },
  });
  if (created?.subscription.plan.code !== "estudio") {
    throw new Error(`el registro con plan debía quedar en estudio, got ${created?.subscription.plan.code}`);
  }
  if (created?.subscriptionId) {
    await prisma.subscription.delete({ where: { id: created.subscriptionId } });
  }

  console.log("OK tests aislamiento comprobantes + registro con plan");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
