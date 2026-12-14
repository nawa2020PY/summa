/**
 * Retenciones recibidas: cálculo, asiento en guaraníes, filtro de comprobantes
 * y marca de factura retenida.
 * Uso: npx tsx --env-file=.env tests/test_received_withholdings.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  buildReceivedWithholdingJournalLines,
  validateReceivedWithholdingInput,
  withholdingTotals,
} from "../src/lib/received-withholdings";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const prisma = new PrismaClient();
const root = process.cwd();

function assertUnit() {
  const pyg = withholdingTotals(
    [{ base10: 1000000, vat10: 100000, base5: 0, vat5: 0, exempt: 0, total: 1100000 }],
    30,
    "PYG",
  );
  assert.equal(pyg.grav10, 1100000);
  assert.equal(pyg.vat10, 100000);
  assert.equal(pyg.ret10, 30000);
  assert.equal(pyg.withheld, 30000);
  assert.equal(pyg.total, 1100000);

  const usd = withholdingTotals(
    [
      {
        base10: 2000,
        vat10: 200,
        base5: 1000,
        vat5: 50,
        exempt: 50,
        total: 3300,
      },
    ],
    30,
    "USD",
  );
  assert.equal(usd.grav10, 2200);
  assert.equal(usd.vat10, 200);
  assert.equal(usd.grav5, 1050);
  assert.equal(usd.vat5, 50);
  assert.equal(usd.exempt, 50);
  assert.equal(usd.total, 3300);
  assert.equal(usd.vatTotal, 250);
  assert.equal(usd.withheld, 75);

  const journal = buildReceivedWithholdingJournalLines({
    partyId: "p",
    withheld: 75,
    currency: "USD",
    exchangeRate: 6200,
    debitAccountId: "ret",
    creditAccountId: "caja",
  });
  assert.ok("lines" in journal);
  if ("lines" in journal) {
    assert.equal(journal.amountGs, 465000);
    assert.equal(journal.lines[0].debit, 465000);
    assert.equal(journal.lines[1].credit, 465000);
  }

  assert.match(
    String(
      validateReceivedWithholdingInput({
        date: "2026-12-12",
        partyId: "c1",
        currency: "PYG",
        exchangeRate: 1,
        retentionPercent: 30,
        number: "001-001-0000012",
        timbrado: "17852369",
        stampType: "AUTOIMPRESO",
        invoiceIds: [],
      }),
    ),
    /comprobante/,
  );

  const page = readFileSync(
    join(root, "src/app/app/movimientos/retenciones/recibidas/page.tsx"),
    "utf8",
  );
  assert.ok(!page.includes("ComingSoonPage"));
  assert.ok(page.includes("/api/received-withholdings"));
  assert.ok(!page.includes("Asiento Debe"));
  assert.ok(!page.includes("Asiento Haber"));
  assert.ok(page.includes('{ id: "asiento", label: "Asiento" }'));
  assert.ok(page.includes("Porc. Retencion"));
  assert.ok(page.includes("Contabilizar"));
  assert.ok(page.includes("Descontabilizar"));
  assert.ok(!page.includes("Aprobar"));
  assert.ok(page.includes("Inicio Vigencia"));
  assert.ok(page.includes("Importe Retenido"));
  assert.ok(page.includes('{ id: "comprobantes", label: "Comprobante" }'));
  assert.ok(page.includes("Editar fila"));
  assert.ok(page.includes("beginEditJournalLine"));
  console.log("OK unit: retenciones recibidas");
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
    header: () => cookie,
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

async function cleanup(companyId: string) {
  const vouchers = await prisma.fiscalVoucher.findMany({
    where: {
      companyId,
      OR: [
        { kind: "RECEIVED_WITHHOLDING", number: { startsWith: "001-088-" } },
        { kind: "SALE", number: { startsWith: "001-088-" } },
      ],
    },
    include: { journals: true },
  });
  const ordered = [
    ...vouchers.filter((v) => v.kind === "RECEIVED_WITHHOLDING"),
    ...vouchers.filter((v) => v.kind === "SALE"),
  ];
  for (const v of ordered) {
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
  const api = (path: string, method = "GET", body?: unknown) =>
    jsonFetch(path, { method, body, cookie: jar.header() });

  const demo = await prisma.user.findUnique({
    where: { email: DEMO_EMAIL },
    include: { subscription: { include: { companies: true } } },
  });
  const company =
    demo!.subscription.companies.find((c) => c.ruc.startsWith("80012345")) ||
    demo!.subscription.companies[0];
  await cleanup(company.id);

  const customers = await prisma.party.findMany({
    where: {
      companyId: company.id,
      active: true,
      kind: { in: ["CUSTOMER", "BOTH"] },
    },
    take: 2,
  });
  const customer = customers[0];
  const otherCustomer =
    customers[1] ||
    (await prisma.party.create({
      data: {
        companyId: company.id,
        kind: "CUSTOMER",
        docType: "RUC",
        document: "80099992-2",
        name: "OTRO CLIENTE RETENCIONES",
      },
    }));

  const stampKey = {
    companyId: company.id,
    number: "19253888",
    documentTypeCode: "1",
    establishmentNumber: "001",
    expeditionPointCode: "088",
  };
  const stampData = {
    generationMedium: "3",
    documentTypeLabel: "Factura",
    validFrom: new Date("2026-01-01"),
    validTo: new Date("2027-12-31"),
    initialNumber: 1,
    finalNumber: 9999999,
    decommissioned: false,
    forInvoicing: true,
  };
  await prisma.stamp.upsert({
    where: {
      companyId_number_documentTypeCode_establishmentNumber_expeditionPointCode:
        stampKey,
    },
    update: stampData,
    create: { ...stampKey, ...stampData },
  });

  async function makeSale(
    n: number,
    over: Record<string, unknown> = {},
    post = true,
  ): Promise<string> {
    const created = await api("/api/sales", "POST", {
      companyId: company.id,
      date: "2026-04-01",
      partyId: customer.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: `1-88-${n}`,
      form145: "ORIGINAL",
      cash: false,
      dueDate: "2026-06-30",
      installments: 1,
      base10: 1100000,
      base5: 0,
      exempt: 0,
      rounding: 0,
      ...over,
    });
    assert.equal(created.res.status, 200, JSON.stringify(created.data));
    const id = created.data.sale.id as string;
    if (post) {
      const posted = await api(`/api/sales/${id}`, "POST", { action: "post" });
      assert.equal(posted.res.status, 200, JSON.stringify(posted.data));
    }
    return id;
  }

  const saleA = await makeSale(1);
  const saleDraft = await makeSale(2, {}, false);
  const saleOther = await makeSale(3, { partyId: otherCustomer.id });
  const saleUsd = await makeSale(4, {
    currency: "USD",
    exchangeRate: 7000,
    base10: 2200,
    base5: 1050,
    exempt: 50,
  });
  const saleB = await makeSale(5);

  const listed = await api(
    `/api/received-withholdings?companyId=${company.id}&invoicesFor=${customer.id}&currency=PYG`,
  );
  assert.equal(listed.res.status, 200, JSON.stringify(listed.data));
  const ids = (listed.data.invoices as Array<{ id: string }>).map((i) => i.id);
  assert.ok(ids.includes(saleA) && ids.includes(saleB));
  assert.ok(!ids.includes(saleDraft), "no trae borradores");
  assert.ok(!ids.includes(saleOther), "no trae otro cliente");
  assert.ok(!ids.includes(saleUsd), "no trae otra moneda");

  const listedUsd = await api(
    `/api/received-withholdings?companyId=${company.id}&invoicesFor=${customer.id}&currency=USD`,
  );
  assert.deepEqual(
    (listedUsd.data.invoices as Array<{ id: string }>)
      .map((i) => i.id)
      .filter((id) => [saleA, saleUsd].includes(id)),
    [saleUsd],
  );

  const payload = (over: Record<string, unknown> = {}) => ({
    companyId: company.id,
    date: "2026-04-10",
    partyId: customer.id,
    timbrado: "17852369",
    stampType: "AUTOIMPRESO",
    dueDate: "2026-12-31",
    form145: "ORIGINAL",
    number: "1-88-12",
    currency: "PYG",
    exchangeRate: 1,
    retentionPercent: 30,
    invoiceIds: [saleA],
    observation: "Retención de prueba",
    ...over,
  });

  const wrongCurrency = await api(
    "/api/received-withholdings",
    "POST",
    payload({ invoiceIds: [saleUsd] }),
  );
  assert.equal(wrongCurrency.res.status, 400);
  assert.match(String(wrongCurrency.data.error), /moneda/);

  const wrongParty = await api(
    "/api/received-withholdings",
    "POST",
    payload({ invoiceIds: [saleOther], number: "1-88-13" }),
  );
  assert.equal(wrongParty.res.status, 400);
  assert.match(String(wrongParty.data.error), /otro cliente/);

  const created = await api(
    "/api/received-withholdings",
    "POST",
    payload({ post: true }),
  );
  assert.equal(created.res.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.withholding.status, "POSTED");
  assert.equal(created.data.withholding.withheldAmount, 30000);
  const lines = created.data.withholding.lines as Array<{
    debit: number;
    credit: number;
    account: { code: string } | null;
  }>;
  assert.equal(lines.find((l) => l.debit > 0)?.debit, 30000);
  assert.equal(lines.find((l) => l.credit > 0)?.credit, 30000);
  assert.equal(lines.find((l) => l.debit > 0)?.account?.code, "01.01.03.05.02");
  assert.ok(
    (lines.find((l) => l.credit > 0)?.account?.code || "").startsWith("01.01.01"),
  );

  const saleAfter = await prisma.fiscalVoucher.findUniqueOrThrow({
    where: { id: saleA },
  });
  assert.equal(saleAfter.withheld, true);
  assert.equal(Number(saleAfter.settledAmount), 30000);

  const journals = await prisma.journalEntry.findMany({
    where: { voucherId: created.data.withholding.id, status: "POSTED" },
  });
  assert.equal(journals.length, 1);
  assert.equal(journals[0].origin, "RETENCIONES_RECIBIDAS");

  const again = await api(
    "/api/received-withholdings",
    "POST",
    payload({ number: "1-88-14", invoiceIds: [saleA] }),
  );
  assert.equal(again.res.status, 400);
  assert.match(String(again.data.error), /retenida|otra retención/);

  const listedAfter = await api(
    `/api/received-withholdings?companyId=${company.id}&invoicesFor=${customer.id}&currency=PYG`,
  );
  const idsAfter = (
    listedAfter.data.invoices as Array<{ id: string }>
  ).map((i) => i.id);
  assert.ok(!idsAfter.includes(saleA), "la factura retenida no se vuelve a listar");

  const blocked = await api(`/api/sales/${saleA}`, "POST", { action: "unpost" });
  assert.equal(blocked.res.status, 400);

  const usd = await api(
    "/api/received-withholdings",
    "POST",
    payload({
      number: "1-88-15",
      currency: "USD",
      exchangeRate: 6200,
      invoiceIds: [saleUsd],
      post: true,
    }),
  );
  assert.equal(usd.res.status, 200, JSON.stringify(usd.data));
  assert.equal(usd.data.withholding.withheldAmount, 75);
  const usdLines = usd.data.withholding.lines as Array<{
    debit: number;
    credit: number;
  }>;
  assert.equal(usdLines.find((l) => l.debit > 0)?.debit, 465000);
  assert.equal(usdLines.find((l) => l.credit > 0)?.credit, 465000);

  const unposted = await api(
    `/api/received-withholdings/${created.data.withholding.id}`,
    "POST",
    { action: "unpost" },
  );
  assert.equal(unposted.res.status, 200, JSON.stringify(unposted.data));
  assert.equal(unposted.data.withholding.status, "DRAFT");
  const saleRestored = await prisma.fiscalVoucher.findUniqueOrThrow({
    where: { id: saleA },
  });
  assert.equal(saleRestored.withheld, false);
  assert.equal(Number(saleRestored.settledAmount), 0);
  const remaining = await prisma.journalEntry.count({
    where: { voucherId: created.data.withholding.id },
  });
  assert.equal(remaining, 0);

  await cleanup(company.id);
  console.log("OK http: retenciones recibidas");
}

assertUnit();
assertHttp()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
