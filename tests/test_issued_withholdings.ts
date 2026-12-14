/**
 * Retenciones emitidas: cálculo, asiento en guaraníes, filtro de comprobantes
 * y marca de factura retenida.
 * Uso: npx tsx --env-file=.env tests/test_issued_withholdings.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  buildIssuedWithholdingJournalLines,
  validateIssuedWithholdingInput,
  withholdingTotals,
} from "../src/lib/issued-withholdings";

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

  const journal = buildIssuedWithholdingJournalLines({
    partyId: "p",
    withheld: 75,
    currency: "USD",
    exchangeRate: 6200,
    debitAccountId: "caja",
    creditAccountId: "ret",
  });
  assert.ok("lines" in journal);
  if ("lines" in journal) {
    assert.equal(journal.amountGs, 465000);
    assert.equal(journal.lines[0].accountId, "caja");
    assert.equal(journal.lines[0].debit, 465000);
    assert.equal(journal.lines[1].accountId, "ret");
    assert.equal(journal.lines[1].credit, 465000);
  }

  assert.match(
    String(
      validateIssuedWithholdingInput({
        date: "2026-12-12",
        partyId: "c1",
        currency: "PYG",
        exchangeRate: 1,
        retentionPercent: 30,
        number: "001-001-0000012",
        timbrado: "12345671",
        invoiceIds: [],
      }),
    ),
    /comprobante/,
  );

  const page = readFileSync(
    join(root, "src/app/app/movimientos/retenciones/emitidas/page.tsx"),
    "utf8",
  );
  assert.ok(!page.includes("ComingSoonPage"));
  assert.ok(page.includes("/api/issued-withholdings"));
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
  assert.ok(page.includes("formatStampChoice"));
  assert.ok(page.includes("padStart(7, \"0\")"));
  assert.ok(page.includes("Editar fila"));
  assert.ok(page.includes("beginEditJournalLine"));
  assert.ok(page.includes("Proveedor"));
  console.log("OK unit: retenciones emitidas");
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
        { kind: "ISSUED_WITHHOLDING", number: { startsWith: "001-089-" } },
        { kind: "PURCHASE", number: { startsWith: "001-089-" } },
      ],
    },
    include: { journals: true },
  });
  const ordered = [
    ...vouchers.filter((v) => v.kind === "ISSUED_WITHHOLDING"),
    ...vouchers.filter((v) => v.kind === "PURCHASE"),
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

  const suppliers = await prisma.party.findMany({
    where: {
      companyId: company.id,
      active: true,
      kind: { in: ["SUPPLIER", "BOTH"] },
    },
    take: 2,
  });
  const supplier = suppliers[0];
  const otherSupplier =
    suppliers[1] ||
    (await prisma.party.create({
      data: {
        companyId: company.id,
        kind: "SUPPLIER",
        docType: "RUC",
        document: "80099991-8",
        name: "OTRO PROVEEDOR RETENCIONES",
      },
    }));

  const stampKey = {
    companyId: company.id,
    number: "19253888",
    documentTypeCode: "1",
    establishmentNumber: "001",
    expeditionPointCode: "089",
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

  async function makePurchase(
    n: number,
    over: Record<string, unknown> = {},
    post = true,
  ): Promise<string> {
    const created = await api("/api/purchases", "POST", {
      companyId: company.id,
      date: "2026-04-01",
      partyId: supplier.id,
      stampType: "MANUAL",
      documentType: "FACTURA",
      timbrado: "19253888",
      number: `001-089-${String(n).padStart(7, "0")}`,
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: false,
      dueDate: "2026-06-30",
      installments: 1,
      base10: 1100000,
      base5: 0,
      exempt: 0,
      ...over,
    });
    assert.equal(created.res.status, 200, JSON.stringify(created.data));
    const id = created.data.purchase.id as string;
    if (post) {
      const posted = await api(`/api/purchases/${id}`, "POST", { action: "post" });
      assert.equal(posted.res.status, 200, JSON.stringify(posted.data));
    }
    return id;
  }

  const buyA = await makePurchase(1);
  const buyDraft = await makePurchase(2, {}, false);
  const buyOther = await makePurchase(3, { partyId: otherSupplier.id });
  const buyUsd = await makePurchase(4, {
    currency: "USD",
    exchangeRate: 7000,
    base10: 2200,
    base5: 1050,
    exempt: 50,
  });
  const buyB = await makePurchase(5);

  const listed = await api(
    `/api/issued-withholdings?companyId=${company.id}&invoicesFor=${supplier.id}&currency=PYG`,
  );
  assert.equal(listed.res.status, 200, JSON.stringify(listed.data));
  const ids = (listed.data.invoices as Array<{ id: string }>).map((i) => i.id);
  assert.ok(ids.includes(buyA) && ids.includes(buyB));
  assert.ok(!ids.includes(buyDraft), "no trae borradores");
  assert.ok(!ids.includes(buyOther), "no trae otro proveedor");
  assert.ok(!ids.includes(buyUsd), "no trae otra moneda");

  const listedUsd = await api(
    `/api/issued-withholdings?companyId=${company.id}&invoicesFor=${supplier.id}&currency=USD`,
  );
  assert.deepEqual(
    (listedUsd.data.invoices as Array<{ id: string }>)
      .map((i) => i.id)
      .filter((id) => [buyA, buyUsd].includes(id)),
    [buyUsd],
  );

  const payload = (over: Record<string, unknown> = {}) => ({
    companyId: company.id,
    date: "2026-04-10",
    partyId: supplier.id,
    timbrado: "12345671",
    stampType: "AUTOIMPRESO",
    dueDate: "2026-12-31",
    series: "2026-12-01",
    form145: "ORIGINAL",
    number: "1-89-12",
    currency: "PYG",
    exchangeRate: 1,
    retentionPercent: 30,
    invoiceIds: [buyA],
    observation: "Retención de prueba",
    ...over,
  });

  const wrongCurrency = await api(
    "/api/issued-withholdings",
    "POST",
    payload({ invoiceIds: [buyUsd] }),
  );
  assert.equal(wrongCurrency.res.status, 400);
  assert.match(String(wrongCurrency.data.error), /moneda/);

  const wrongParty = await api(
    "/api/issued-withholdings",
    "POST",
    payload({ invoiceIds: [buyOther], number: "1-89-13" }),
  );
  assert.equal(wrongParty.res.status, 400);
  assert.match(String(wrongParty.data.error), /otro proveedor/);

  const created = await api(
    "/api/issued-withholdings",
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
  assert.ok(
    (lines.find((l) => l.debit > 0)?.account?.code || "").startsWith("01.01.01"),
  );
  assert.equal(lines.find((l) => l.credit > 0)?.account?.code, "02.01.03.01.03");

  const buyAfter = await prisma.fiscalVoucher.findUniqueOrThrow({
    where: { id: buyA },
  });
  assert.equal(buyAfter.withheld, true);
  assert.equal(Number(buyAfter.settledAmount), 30000);

  const journals = await prisma.journalEntry.findMany({
    where: { voucherId: created.data.withholding.id, status: "POSTED" },
  });
  assert.equal(journals.length, 1);
  assert.equal(journals[0].origin, "RETENCIONES_EMITIDAS");

  const again = await api(
    "/api/issued-withholdings",
    "POST",
    payload({ number: "1-89-14", invoiceIds: [buyA] }),
  );
  assert.equal(again.res.status, 400);
  assert.match(String(again.data.error), /retenida|otra retención/);

  const listedAfter = await api(
    `/api/issued-withholdings?companyId=${company.id}&invoicesFor=${supplier.id}&currency=PYG`,
  );
  const idsAfter = (
    listedAfter.data.invoices as Array<{ id: string }>
  ).map((i) => i.id);
  assert.ok(!idsAfter.includes(buyA), "la factura retenida no se vuelve a listar");

  const blocked = await api(`/api/purchases/${buyA}`, "POST", { action: "unpost" });
  assert.equal(blocked.res.status, 400);

  const usd = await api(
    "/api/issued-withholdings",
    "POST",
    payload({
      number: "1-89-15",
      currency: "USD",
      exchangeRate: 6200,
      invoiceIds: [buyUsd],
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
    `/api/issued-withholdings/${created.data.withholding.id}`,
    "POST",
    { action: "unpost" },
  );
  assert.equal(unposted.res.status, 200, JSON.stringify(unposted.data));
  assert.equal(unposted.data.withholding.status, "DRAFT");
  const buyRestored = await prisma.fiscalVoucher.findUniqueOrThrow({
    where: { id: buyA },
  });
  assert.equal(buyRestored.withheld, false);
  assert.equal(Number(buyRestored.settledAmount), 0);
  const remaining = await prisma.journalEntry.count({
    where: { voucherId: created.data.withholding.id },
  });
  assert.equal(remaining, 0);

  await cleanup(company.id);
  console.log("OK http: retenciones emitidas");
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
