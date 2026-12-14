/**
 * Recibos de pago (compras): reglas, asiento, diferencia de cambio y saldos.
 * Uso: npx tsx --env-file=.env tests/test_purchase_payments.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  buildPurchasePaymentJournalLines,
  validatePurchasePaymentInput,
} from "../src/lib/purchase-payments";
import { receiptDifference } from "../src/lib/sale-receipts";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const prisma = new PrismaClient();
const root = process.cwd();

type Line = {
  debit: number;
  credit: number;
  memo?: string | null;
  account?: { code: string } | null;
};

const sum = (lines: Line[], key: "debit" | "credit") =>
  lines.reduce((s, l) => s + l[key], 0);

function basePayment(over: Record<string, unknown> = {}) {
  return {
    date: "2026-04-10",
    partyId: "s1",
    currency: "PYG",
    exchangeRate: 1,
    total: 1055000,
    otherInvoicesAmount: 0,
    applications: [
      { invoiceId: "a", amount: 1000000 },
      { invoiceId: "b", amount: 55000 },
    ],
    ...over,
  };
}

function assertUnit() {
  assert.equal(validatePurchasePaymentInput(basePayment() as never), null);
  assert.match(
    String(validatePurchasePaymentInput(basePayment({ partyId: "" }) as never)),
    /proveedor/,
  );
  assert.match(
    String(validatePurchasePaymentInput(basePayment({ applications: [] }) as never)),
    /al menos una factura/,
  );
  assert.match(
    String(validatePurchasePaymentInput(basePayment({ total: 2000000 }) as never, { forPost: true })),
    /Diferencia/,
  );
  assert.equal(receiptDifference(basePayment() as never), 0);

  const pyg = buildPurchasePaymentJournalLines({
    partyId: "p",
    debits: [
      { accountId: "prov", amountGs: 1000000 },
      { accountId: "prov", amountGs: 55000 },
    ],
    credits: [{ accountId: "caja", amountGs: 1055000 }],
    foreign: false,
  });
  assert.ok("lines" in pyg);
  if ("lines" in pyg) {
    assert.equal(pyg.lines.length, 2);
    assert.equal(pyg.lines[0].debit, 1055000, "proveedores al Debe");
    assert.equal(pyg.lines[1].credit, 1055000, "caja al Haber");
  }
  // Pagar a una tasa menor que la de la factura: ganancia.
  const gain = buildPurchasePaymentJournalLines({
    partyId: "p",
    debits: [{ accountId: "prov", amountGs: 420000 }],
    credits: [{ accountId: "caja", amountGs: 414000 }],
    foreign: true,
    gainAccountId: "gan",
    lossAccountId: "per",
  });
  assert.ok("lines" in gain && gain.lines.some((l) => l.accountId === "gan" && l.credit === 6000));
  // Pagar a una tasa mayor: pérdida.
  const loss = buildPurchasePaymentJournalLines({
    partyId: "p",
    debits: [{ accountId: "prov", amountGs: 420000 }],
    credits: [{ accountId: "caja", amountGs: 426000 }],
    foreign: true,
    gainAccountId: "gan",
    lossAccountId: "per",
  });
  assert.ok("lines" in loss && loss.lines.some((l) => l.accountId === "per" && l.debit === 6000));
  const noLoss = buildPurchasePaymentJournalLines({
    partyId: "p",
    debits: [{ accountId: "prov", amountGs: 420000 }],
    credits: [{ accountId: "caja", amountGs: 426000 }],
    foreign: true,
  });
  assert.ok("error" in noLoss && /13\.04/.test(noLoss.error));

  const page = readFileSync(
    join(root, "src/app/app/movimientos/recibos/pagos/page.tsx"),
    "utf8",
  );
  assert.ok(!page.includes("ComingSoonPage"));
  assert.ok(page.includes("/api/purchase-payments"));
  assert.ok(page.includes("Agregar Facturas"));
  assert.ok(page.includes('{ id: "asiento", label: "Asiento" }'), "una sola pestaña de asiento");
  assert.ok(page.includes("<Label>Proveedor</Label>"));
  assert.ok(page.includes('kind: "SUPPLIER"') || page.includes('p.kind === "SUPPLIER"'));
  assert.ok(!page.includes("Asiento Debe"));
  assert.ok(!page.includes("Asiento Haber"));
  const tasaIdx = page.indexOf("<Label>Tasa de Cambio</Label>");
  const totalIdx = page.indexOf("<Label>Valor Total</Label>");
  const obsIdx = page.indexOf("<Label>Observación</Label>");
  assert.ok(tasaIdx > 0 && tasaIdx < totalIdx && totalIdx < obsIdx, "Valor Total junto a Tasa de Cambio");
  assert.ok(page.includes("Valor Otras Facturas"));
  assert.ok(page.includes("notifyInvoicesChanged"));
  console.log("OK unit: recibos de pago");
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
  { method = "GET", body, cookie }: { method?: string; body?: unknown; cookie?: string } = {},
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
      kind: { in: ["PURCHASE_PAYMENT", "PURCHASE"] },
      OR: [
        { kind: "PURCHASE_PAYMENT" },
        { number: { startsWith: "001-077-" } },
      ],
    },
    include: { journals: true },
  });
  const testPurchases = vouchers.filter(
    (v) => v.kind === "PURCHASE" && v.number?.startsWith("001-077-"),
  );
  const testIds = new Set(testPurchases.map((v) => v.id));
  // Solo pagos que aplican a las compras de prueba (o sin aplicaciones).
  const payments = await prisma.fiscalVoucher.findMany({
    where: { companyId, kind: "PURCHASE_PAYMENT" },
    include: { journals: true, receiptApplications: true },
  });
  const ordered = [
    ...payments.filter(
      (p) =>
        !p.receiptApplications.length ||
        p.receiptApplications.some((a) => testIds.has(a.invoiceId)),
    ),
    ...testPurchases,
  ];
  for (const v of ordered) {
    for (const j of v.journals) {
      await prisma.journalLine.deleteMany({ where: { journalId: j.id } });
      await prisma.journalEntry.delete({ where: { id: j.id } });
    }
    await prisma.fiscalVoucher.delete({ where: { id: v.id } });
  }
  await prisma.receiptBook.deleteMany({
    where: { companyId, name: { startsWith: "TEST RP" } },
  });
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
  const api = (path: string, method = "GET", body?: unknown) =>
    jsonFetch(path, { method, body, cookie: jar.header() });

  const anon = await jsonFetch("/api/purchase-payments?companyId=x");
  assert.equal(anon.res.status, 401);

  const demo = await prisma.user.findUnique({
    where: { email: DEMO_EMAIL },
    include: { subscription: { include: { companies: true } } },
  });
  const company =
    demo!.subscription.companies.find((c) => c.ruc.startsWith("80012345")) ||
    demo!.subscription.companies[0];
  await cleanup(company.id);

  const suppliers = await prisma.party.findMany({
    where: { companyId: company.id, active: true, kind: { in: ["SUPPLIER", "BOTH"] } },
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
        document: "80099992-1",
        name: "OTRO PROVEEDOR PAGOS",
      },
    }));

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
      number: `001-077-${String(n).padStart(7, "0")}`,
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
  const buyA = await makePurchase(1); // 1.100.000 a crédito
  const buyB = await makePurchase(2, { base10: 2350000 }); // 2.350.000 a crédito
  const buyDraft = await makePurchase(3, {}, false);
  const buyOther = await makePurchase(4, { partyId: otherSupplier.id });
  const buyUsd = await makePurchase(5, {
    currency: "USD",
    exchangeRate: 7000,
    base10: 100,
  });

  const balanceOf = async (id: string) => {
    const r = await api(`/api/purchases/${id}`);
    assert.equal(r.res.status, 200);
    return {
      balance: r.data.purchase.balance as number,
      settled: r.data.purchase.settledAmount as number,
    };
  };
  assert.deepEqual(await balanceOf(buyA), { balance: 1100000, settled: 0 });

  // Talonario de pagos (independiente del de cobros).
  const books = await api(`/api/receipt-books?companyId=${company.id}&kind=PAGOS`);
  assert.equal(books.res.status, 200);
  assert.ok(
    (books.data.books as Array<{ kind: string; name: string }>).some(
      (b) => b.kind === "PAGOS" && b.name === "RECIBOS DE PAGOS",
    ),
    "talonario de pagos por defecto",
  );
  const newBook = await api("/api/receipt-books", "POST", {
    companyId: company.id,
    kind: "PAGOS",
    name: "TEST RP 089",
    establishment: "001",
    expeditionPoint: "089",
    nextNumber: 1,
  });
  assert.equal(newBook.res.status, 200, JSON.stringify(newBook.data));
  const bookId = newBook.data.book.id as string;
  const cobrosBook = await api("/api/receipt-books", "POST", {
    companyId: company.id,
    name: "TEST RP COBROS",
  });
  assert.equal(cobrosBook.res.status, 200);
  const wrongBook = bookId;

  // Selector: mismo proveedor, misma moneda y con saldo.
  const pending = await api(
    `/api/purchase-payments?companyId=${company.id}&invoicesFor=${supplier.id}&currency=PYG`,
  );
  assert.equal(pending.res.status, 200, JSON.stringify(pending.data));
  const ids = (pending.data.invoices as Array<{ id: string }>).map((i) => i.id);
  assert.ok(ids.includes(buyA) && ids.includes(buyB));
  assert.ok(!ids.includes(buyDraft), "no trae borradores");
  assert.ok(!ids.includes(buyOther), "no trae otro proveedor");
  assert.ok(!ids.includes(buyUsd), "no trae otra moneda");
  const pendingUsd = await api(
    `/api/purchase-payments?companyId=${company.id}&invoicesFor=${supplier.id}&currency=USD`,
  );
  assert.deepEqual(
    (pendingUsd.data.invoices as Array<{ id: string }>)
      .map((i) => i.id)
      .filter((id) => [buyA, buyB, buyUsd].includes(id)),
    [buyUsd],
  );

  const payload = (over: Record<string, unknown> = {}) => ({
    companyId: company.id,
    date: "2026-04-10",
    partyId: supplier.id,
    receiptBookId: bookId,
    number: "1-89-1",
    currency: "PYG",
    exchangeRate: 1,
    total: 1055000,
    otherInvoicesAmount: 0,
    applications: [
      { invoiceId: buyB, amount: 1000000 },
      { invoiceId: buyA, amount: 55000 },
    ],
    observation: "Pago de prueba",
    ...over,
  });
  const create = (body: unknown) => api("/api/purchase-payments", "POST", body);

  const exceed = await create(
    payload({ applications: [{ invoiceId: buyA, amount: 1100001 }], total: 1100001 }),
  );
  assert.equal(exceed.res.status, 400);
  assert.match(String(exceed.data.error), /saldo/);
  const wrongSupplier = await create(
    payload({ applications: [{ invoiceId: buyOther, amount: 1000 }], total: 1000 }),
  );
  assert.equal(wrongSupplier.res.status, 400);
  assert.match(String(wrongSupplier.data.error), /otro proveedor/);
  const draftInvoice = await create(
    payload({ applications: [{ invoiceId: buyDraft, amount: 1000 }], total: 1000 }),
  );
  assert.equal(draftInvoice.res.status, 400);
  assert.match(String(draftInvoice.data.error), /contabilizada/);
  const wrongCurrency = await create(
    payload({ applications: [{ invoiceId: buyUsd, amount: 10 }], total: 10 }),
  );
  assert.equal(wrongCurrency.res.status, 400);
  assert.match(String(wrongCurrency.data.error), /moneda/);
  const customerParty = await create(payload({ partyId: (
    await prisma.party.findFirst({ where: { companyId: company.id, kind: "CUSTOMER" } })
  )!.id }));
  assert.equal(customerParty.res.status, 400);
  assert.match(String(customerParty.data.error), /proveedor/);
  const cobrosBookUsed = await create(
    payload({ receiptBookId: cobrosBook.data.book.id }),
  );
  assert.equal(cobrosBookUsed.res.status, 400, "no acepta talonario de cobros");
  assert.ok(wrongBook);

  // Alta en borrador: no mueve saldos.
  const draft = await create(payload());
  assert.equal(draft.res.status, 200, JSON.stringify(draft.data));
  const r1 = draft.data.receipt;
  assert.equal(r1.status, "DRAFT");
  assert.equal(r1.number, "001-089-0000001");
  assert.equal(r1.applications.length, 2);
  const lines = r1.lines as Line[];
  assert.equal(sum(lines, "debit"), 1055000);
  assert.equal(sum(lines, "credit"), 1055000);
  const supplierLine = lines.find((l) => l.debit > 0);
  assert.ok(supplierLine?.account?.code.startsWith("02."), `proveedores al debe: ${supplierLine?.account?.code}`);
  assert.equal(lines.find((l) => l.credit > 0)?.account?.code, "01.01.01.02.01");
  assert.deepEqual(await balanceOf(buyB), { balance: 2350000, settled: 0 });
  const dup = await create(payload());
  assert.equal(dup.res.status, 409);

  // Contabilizar: descuenta el saldo de cada factura y genera el asiento.
  const posted = await api(`/api/purchase-payments/${r1.id}`, "POST", { action: "post" });
  assert.equal(posted.res.status, 200, JSON.stringify(posted.data));
  assert.equal(posted.data.receipt.status, "POSTED");
  const journal = await prisma.journalEntry.findFirst({
    where: { voucherId: r1.id, status: "POSTED" },
  });
  assert.equal(journal?.origin, "RECIBOS_PAGOS");
  assert.deepEqual(await balanceOf(buyA), { balance: 1045000, settled: 55000 });
  assert.deepEqual(await balanceOf(buyB), { balance: 1350000, settled: 1000000 });
  const stored = await prisma.fiscalVoucher.findUnique({ where: { id: buyB } });
  assert.equal(Number(stored!.balanceAmount), 1350000);

  // La compra no se puede descontabilizar ni anular con pagos contabilizados.
  const buyUnpost = await api(`/api/purchases/${buyB}`, "POST", { action: "unpost" });
  assert.equal(buyUnpost.res.status, 400);
  assert.match(String(buyUnpost.data.error), /recibos de pago/);
  const buyVoid = await api(`/api/purchases/${buyB}`, "POST", { action: "void" });
  assert.equal(buyVoid.res.status, 400);

  const rest = await create(
    payload({
      number: "1-89-2",
      total: 1350000,
      applications: [{ invoiceId: buyB, amount: 1350000 }],
    }),
  );
  assert.equal(rest.res.status, 200, JSON.stringify(rest.data));
  const restId = rest.data.receipt.id as string;
  assert.equal((await api(`/api/purchase-payments/${restId}`, "POST", { action: "post" })).res.status, 200);
  assert.deepEqual(await balanceOf(buyB), { balance: 0, settled: 2350000 });
  const gone = await api(
    `/api/purchase-payments?companyId=${company.id}&invoicesFor=${supplier.id}&currency=PYG`,
  );
  assert.ok(!(gone.data.invoices as Array<{ id: string }>).some((i) => i.id === buyB));

  // Descontabilizar devuelve el saldo y borra el asiento; anular devuelve el saldo.
  const unposted = await api(`/api/purchase-payments/${restId}`, "POST", { action: "unpost" });
  assert.equal(unposted.res.status, 200, JSON.stringify(unposted.data));
  assert.equal(unposted.data.receipt.status, "DRAFT");
  assert.deepEqual(await balanceOf(buyB), { balance: 1350000, settled: 1000000 });
  assert.equal(
    await prisma.journalEntry.count({ where: { voucherId: restId } }),
    0,
    "al descontabilizar se elimina el asiento",
  );
  await api(`/api/purchase-payments/${restId}`, "POST", { action: "post" });
  const voided = await api(`/api/purchase-payments/${restId}`, "POST", { action: "void" });
  assert.equal(voided.res.status, 200, JSON.stringify(voided.data));
  assert.deepEqual(await balanceOf(buyB), { balance: 1350000, settled: 1000000 });

  // Los pagos no aparecen en la lista de cobros.
  const cobros = await api(`/api/sale-receipts?companyId=${company.id}`);
  assert.ok(!(cobros.data.receipts as Array<{ id: string }>).some((r) => r.id === r1.id));
  const list = await api(`/api/purchase-payments?companyId=${company.id}`);
  assert.ok((list.data.receipts as Array<{ id: string }>).some((r) => r.id === r1.id));

  // Propuesta de asiento.
  const proposal = await api("/api/purchase-payments/proposal", "POST", {
    companyId: company.id,
    date: "2026-04-10",
    partyId: supplier.id,
    currency: "PYG",
    exchangeRate: 1,
    total: 1000,
    applications: [{ invoiceId: buyA, amount: 1000 }],
  });
  assert.equal(proposal.res.status, 200, JSON.stringify(proposal.data));
  assert.equal(sum(proposal.data.lines as Line[], "credit"), 1000);

  // Factura al contado: el pago igual descarga Proveedores contra Caja.
  const buyCash = await makePurchase(6, { cash: true, base10: 53000 });
  const cashDraft = await create(
    payload({
      number: "1-89-20",
      total: 53000,
      applications: [{ invoiceId: buyCash, amount: 53000 }],
    }),
  );
  assert.equal(cashDraft.res.status, 200, JSON.stringify(cashDraft.data));
  const cl = cashDraft.data.receipt.lines as Line[];
  assert.ok(cl.find((l) => l.debit > 0)?.account?.code.startsWith("02."), "proveedores al debe en factura al contado");
  assert.equal(cl.find((l) => l.credit > 0)?.account?.code, "01.01.01.02.01");
  const cashId = cashDraft.data.receipt.id as string;
  assert.equal((await api(`/api/purchase-payments/${cashId}`, "POST", { action: "post" })).res.status, 200);
  assert.deepEqual(await balanceOf(buyCash), { balance: 0, settled: 53000 });
  assert.equal((await api(`/api/purchase-payments/${cashId}`, "POST", { action: "unpost" })).res.status, 200);
  assert.deepEqual(await balanceOf(buyCash), { balance: 53000, settled: 0 });
  assert.equal(await prisma.journalEntry.count({ where: { voucherId: cashId } }), 0);

  // Moneda extranjera: ganancia (tasa menor) y pérdida (tasa mayor).
  const usd = (n: number, total: number, rate: number) =>
    create(
      payload({
        number: `1-89-${n}`,
        date: "2026-04-12",
        currency: "USD",
        exchangeRate: rate,
        total,
        applications: [{ invoiceId: buyUsd, amount: total }],
      }),
    );
  const gainDraft = await usd(10, 60, 6900);
  assert.equal(gainDraft.res.status, 200, JSON.stringify(gainDraft.data));
  const gl = gainDraft.data.receipt.lines as Line[];
  assert.equal(sum(gl, "debit"), sum(gl, "credit"));
  assert.equal(gl.find((l) => l.memo === "CONTRAPARTIDA")?.debit, 420000);
  assert.equal(gl.find((l) => l.memo === "PAGO")?.credit, 414000);
  const fxGain = gl.find((l) => l.memo === "DIFERENCIA_CAMBIO");
  assert.equal(fxGain?.credit, 6000);
  assert.equal(fxGain?.account?.code, "08.05");
  assert.equal(
    (await api(`/api/purchase-payments/${gainDraft.data.receipt.id}`, "POST", { action: "post" })).res.status,
    200,
  );
  assert.deepEqual(await balanceOf(buyUsd), { balance: 40, settled: 60 });

  const lossDraft = await usd(11, 40, 7100);
  assert.equal(lossDraft.res.status, 200, JSON.stringify(lossDraft.data));
  const ll = lossDraft.data.receipt.lines as Line[];
  assert.equal(sum(ll, "debit"), sum(ll, "credit"));
  const fxLoss = ll.find((l) => l.memo === "DIFERENCIA_CAMBIO");
  assert.equal(fxLoss?.debit, 4000);
  assert.equal(fxLoss?.account?.code, "13.04");
  assert.equal(
    (await api(`/api/purchase-payments/${lossDraft.data.receipt.id}`, "POST", { action: "post" })).res.status,
    200,
  );
  assert.deepEqual(await balanceOf(buyUsd), { balance: 0, settled: 100 });

  await cleanup(company.id);
  await prisma.receiptBook.deleteMany({
    where: { companyId: company.id, name: "TEST RP COBROS" },
  });
  console.log("OK http: recibos de pago");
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
  .finally(() => prisma.$disconnect());
