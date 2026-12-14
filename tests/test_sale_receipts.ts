/**
 * Recibos de cobro (ventas): reglas, asiento, diferencia de cambio y saldos.
 * Uso: npx tsx --env-file=.env tests/test_sale_receipts.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  buildSaleReceiptJournalLines,
  receiptDifference,
  validateSaleReceiptInput,
} from "../src/lib/sale-receipts";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const prisma = new PrismaClient();
const root = process.cwd();

type Line = {
  accountId?: string;
  debit: number;
  credit: number;
  memo?: string | null;
  account?: { code: string } | null;
};

const sum = (lines: Line[], key: "debit" | "credit") =>
  lines.reduce((s, l) => s + l[key], 0);

function baseReceipt(over: Record<string, unknown> = {}) {
  return {
    date: "2026-04-10",
    partyId: "c1",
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
  assert.equal(validateSaleReceiptInput(baseReceipt() as never), null);
  assert.equal(receiptDifference(baseReceipt() as never), 0);
  assert.match(
    String(validateSaleReceiptInput(baseReceipt({ total: 0 }) as never)),
    /Valor Total/,
  );
  assert.match(
    String(validateSaleReceiptInput(baseReceipt({ applications: [] }) as never)),
    /al menos una factura/,
  );
  assert.match(
    String(
      validateSaleReceiptInput(
        baseReceipt({
          applications: [
            { invoiceId: "a", amount: 1 },
            { invoiceId: "a", amount: 2 },
          ],
          total: 3,
        }) as never,
      ),
    ),
    /repetirse/,
  );
  assert.match(
    String(validateSaleReceiptInput(baseReceipt({ total: 1000 }) as never)),
    /superan/,
  );
  assert.match(
    String(validateSaleReceiptInput(baseReceipt({ total: 2000000 }) as never, { forPost: true })),
    /Diferencia/,
  );
  assert.equal(
    receiptDifference(
      baseReceipt({ total: 1200000, otherInvoicesAmount: 145000 }) as never,
    ),
    0,
  );

  const pyg = buildSaleReceiptJournalLines({
    partyId: "p",
    debits: [{ accountId: "caja", amountGs: 1055000 }],
    credits: [
      { accountId: "deu", amountGs: 1000000 },
      { accountId: "deu", amountGs: 55000 },
    ],
    foreign: false,
  });
  assert.ok("lines" in pyg);
  if ("lines" in pyg) {
    assert.equal(pyg.lines.length, 2);
    assert.equal(sum(pyg.lines, "debit"), 1055000);
    assert.equal(sum(pyg.lines, "credit"), 1055000);
  }
  const gain = buildSaleReceiptJournalLines({
    partyId: "p",
    debits: [{ accountId: "caja", amountGs: 426000 }],
    credits: [{ accountId: "deu", amountGs: 420000 }],
    foreign: true,
    gainAccountId: "gan",
    lossAccountId: "per",
  });
  assert.ok("lines" in gain && gain.lines.some((l) => l.accountId === "gan" && l.credit === 6000));
  const loss = buildSaleReceiptJournalLines({
    partyId: "p",
    debits: [{ accountId: "caja", amountGs: 414000 }],
    credits: [{ accountId: "deu", amountGs: 420000 }],
    foreign: true,
    gainAccountId: "gan",
    lossAccountId: "per",
  });
  assert.ok("lines" in loss && loss.lines.some((l) => l.accountId === "per" && l.debit === 6000));
  const noGain = buildSaleReceiptJournalLines({
    partyId: "p",
    debits: [{ accountId: "caja", amountGs: 426000 }],
    credits: [{ accountId: "deu", amountGs: 420000 }],
    foreign: true,
  });
  assert.ok("error" in noGain && /08\.05/.test(noGain.error));

  const page = readFileSync(
    join(root, "src/app/app/movimientos/recibos/cobros/page.tsx"),
    "utf8",
  );
  assert.ok(!page.includes("ComingSoonPage"));
  assert.ok(page.includes("/api/sale-receipts"));
  assert.ok(page.includes("Agregar Facturas"));
  assert.ok(!page.includes("Asiento Debe"));
  assert.ok(!page.includes("Asiento Haber"));
  assert.ok(page.includes('{ id: "asiento", label: "Asiento" }'), "una sola pestaña de asiento");
  const tasaIdx = page.indexOf("<Label>Tasa de Cambio</Label>");
  const totalIdx = page.indexOf("<Label>Valor Total</Label>");
  const obsIdx = page.indexOf("<Label>Observación</Label>");
  assert.ok(tasaIdx > 0 && tasaIdx < totalIdx && totalIdx < obsIdx, "Valor Total junto a Tasa de Cambio");
  assert.ok(page.includes("Valor Otras Facturas"));
  assert.ok(page.includes("notifyInvoicesChanged"));
  console.log("OK unit: recibos de cobro");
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
      kind: { in: ["SALE_RECEIPT", "SALE"] },
      number: { startsWith: "001-089-" },
    },
    include: { journals: true },
  });
  const ordered = [
    ...vouchers.filter((v) => v.kind === "SALE_RECEIPT"),
    ...vouchers.filter((v) => v.kind === "SALE"),
  ];
  for (const v of ordered) {
    for (const j of v.journals) {
      await prisma.journalLine.deleteMany({ where: { journalId: j.id } });
      await prisma.journalEntry.delete({ where: { id: j.id } });
    }
    await prisma.fiscalVoucher.delete({ where: { id: v.id } });
  }
  await prisma.receiptBook.deleteMany({
    where: { companyId, name: { startsWith: "TEST RC" } },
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

  const anon = await jsonFetch("/api/sale-receipts?companyId=x");
  assert.equal(anon.res.status, 401);

  const demo = await prisma.user.findUnique({
    where: { email: DEMO_EMAIL },
    include: { subscription: { include: { companies: true } } },
  });
  const company =
    demo!.subscription.companies.find((c) => c.ruc.startsWith("80012345")) ||
    demo!.subscription.companies[0];
  await cleanup(company.id);

  const customers = await prisma.party.findMany({
    where: { companyId: company.id, active: true, kind: { in: ["CUSTOMER", "BOTH"] } },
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
        document: "80099991-1",
        name: "OTRO CLIENTE RECIBOS",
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
      companyId_number_documentTypeCode_establishmentNumber_expeditionPointCode: stampKey,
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
      number: `1-89-${n}`,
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
  const saleA = await makeSale(1); // 1.100.000 a crédito
  const saleB = await makeSale(2, { base10: 2350000 }); // 2.350.000 a crédito
  const saleDraft = await makeSale(3, {}, false);
  const saleOther = await makeSale(4, { partyId: otherCustomer.id });
  const saleUsd = await makeSale(5, {
    currency: "USD",
    exchangeRate: 7000,
    base10: 100,
  });

  const balanceOf = async (id: string) => {
    const r = await api(`/api/sales/${id}`);
    assert.equal(r.res.status, 200);
    return { balance: r.data.sale.balance as number, settled: r.data.sale.settledAmount as number };
  };
  assert.deepEqual(await balanceOf(saleA), { balance: 1100000, settled: 0 });

  // Talonarios.
  const books = await api(`/api/receipt-books?companyId=${company.id}`);
  assert.equal(books.res.status, 200);
  assert.ok((books.data.books as unknown[]).length >= 1, "talonario por defecto");
  const newBook = await api("/api/receipt-books", "POST", {
    companyId: company.id,
    name: "TEST RC 089",
    establishment: "001",
    expeditionPoint: "089",
    nextNumber: 1,
  });
  assert.equal(newBook.res.status, 200, JSON.stringify(newBook.data));
  const bookId = newBook.data.book.id as string;
  const dupBook = await api("/api/receipt-books", "POST", {
    companyId: company.id,
    name: "TEST RC 089",
  });
  assert.equal(dupBook.res.status, 409);

  // Selector de facturas: mismo cliente, moneda y con saldo.
  const pending = await api(
    `/api/sale-receipts?companyId=${company.id}&invoicesFor=${customer.id}&currency=PYG`,
  );
  assert.equal(pending.res.status, 200, JSON.stringify(pending.data));
  const ids = (pending.data.invoices as Array<{ id: string }>).map((i) => i.id);
  assert.ok(ids.includes(saleA) && ids.includes(saleB));
  assert.ok(!ids.includes(saleDraft), "no trae borradores");
  assert.ok(!ids.includes(saleOther), "no trae otro cliente");
  assert.ok(!ids.includes(saleUsd), "no trae otra moneda");
  const pendingUsd = await api(
    `/api/sale-receipts?companyId=${company.id}&invoicesFor=${customer.id}&currency=USD`,
  );
  assert.deepEqual(
    (pendingUsd.data.invoices as Array<{ id: string }>)
      .map((i) => i.id)
      .filter((id) => [saleA, saleB, saleUsd].includes(id)),
    [saleUsd],
  );

  const payload = (over: Record<string, unknown> = {}) => ({
    companyId: company.id,
    date: "2026-04-10",
    partyId: customer.id,
    receiptBookId: bookId,
    number: "1-89-1",
    currency: "PYG",
    exchangeRate: 1,
    total: 1055000,
    otherInvoicesAmount: 0,
    applications: [
      { invoiceId: saleB, amount: 1000000 },
      { invoiceId: saleA, amount: 55000 },
    ],
    observation: "Cobro de prueba",
    ...over,
  });
  const create = (body: unknown) => api("/api/sale-receipts", "POST", body);

  const exceed = await create(
    payload({ applications: [{ invoiceId: saleA, amount: 1100001 }], total: 1100001 }),
  );
  assert.equal(exceed.res.status, 400);
  assert.match(String(exceed.data.error), /saldo/);
  const wrongCustomer = await create(
    payload({ applications: [{ invoiceId: saleOther, amount: 1000 }], total: 1000 }),
  );
  assert.equal(wrongCustomer.res.status, 400);
  assert.match(String(wrongCustomer.data.error), /otro cliente/);
  const draftInvoice = await create(
    payload({ applications: [{ invoiceId: saleDraft, amount: 1000 }], total: 1000 }),
  );
  assert.equal(draftInvoice.res.status, 400);
  assert.match(String(draftInvoice.data.error), /contabilizada/);
  const wrongCurrency = await create(
    payload({
      applications: [{ invoiceId: saleUsd, amount: 10 }],
      total: 10,
    }),
  );
  assert.equal(wrongCurrency.res.status, 400);
  assert.match(String(wrongCurrency.data.error), /moneda/);
  const withDifference = await create(payload({ total: 2000000 }));
  assert.equal(withDifference.res.status, 400);
  assert.match(String(withDifference.data.error), /Valor Total|Diferencia/);
  const wrongPoint = await create(payload({ number: "1-77-1" }));
  assert.equal(wrongPoint.res.status, 400);
  assert.match(String(wrongPoint.data.error), /talonario/);
  const beforeInvoice = await create(payload({ date: "2026-03-30" }));
  assert.equal(beforeInvoice.res.status, 400);
  assert.match(String(beforeInvoice.data.error), /anterior/);

  // Alta en borrador: no mueve saldos todavía.
  const draft = await create(payload());
  assert.equal(draft.res.status, 200, JSON.stringify(draft.data));
  const r1 = draft.data.receipt;
  assert.equal(r1.status, "DRAFT");
  assert.equal(r1.number, "001-089-0000001");
  assert.equal(r1.total, 1055000);
  assert.equal(r1.applications.length, 2);
  const lines = r1.lines as Line[];
  assert.equal(sum(lines, "debit"), 1055000);
  assert.equal(sum(lines, "credit"), 1055000);
  assert.equal(lines.find((l) => l.debit > 0)?.account?.code, "01.01.01.02.01");
  assert.equal(lines.find((l) => l.credit > 0)?.account?.code, "01.01.03.01");
  assert.deepEqual(await balanceOf(saleB), { balance: 2350000, settled: 0 });
  const bookAfter = await api(`/api/receipt-books?companyId=${company.id}`);
  assert.equal(
    (bookAfter.data.books as Array<{ id: string; nextNumber: number }>).find((b) => b.id === bookId)
      ?.nextNumber,
    2,
  );

  const dup = await create(payload());
  assert.equal(dup.res.status, 409);

  // Edición del borrador.
  const patched = await api(`/api/sale-receipts/${r1.id}`, "PATCH", {
    total: 1000000,
    applications: [{ invoiceId: saleB, amount: 1000000 }],
  });
  assert.equal(patched.res.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.receipt.applications.length, 1);
  assert.equal(sum(patched.data.receipt.lines as Line[], "debit"), 1000000);
  const patchedBack = await api(`/api/sale-receipts/${r1.id}`, "PATCH", {
    total: 1055000,
    applications: payload().applications,
  });
  assert.equal(patchedBack.res.status, 200, JSON.stringify(patchedBack.data));

  // Contabilizar: actualiza saldos de cada factura.
  const posted = await api(`/api/sale-receipts/${r1.id}`, "POST", { action: "post" });
  assert.equal(posted.res.status, 200, JSON.stringify(posted.data));
  assert.equal(posted.data.receipt.status, "POSTED");
  assert.ok(posted.data.receipt.journalNumber > 0);
  const journal = await prisma.journalEntry.findFirst({
    where: { voucherId: r1.id, status: "POSTED" },
  });
  assert.equal(journal?.origin, "RECIBOS_COBROS");
  assert.deepEqual(await balanceOf(saleA), { balance: 1045000, settled: 55000 });
  assert.deepEqual(await balanceOf(saleB), { balance: 1350000, settled: 1000000 });
  const stored = await prisma.fiscalVoucher.findUnique({ where: { id: saleB } });
  assert.equal(Number(stored!.balanceAmount), 1350000);

  const edit = await api(`/api/sale-receipts/${r1.id}`, "PATCH", { observation: "x" });
  assert.equal(edit.res.status, 400);
  const del = await api(`/api/sale-receipts/${r1.id}`, "DELETE");
  assert.equal(del.res.status, 400);

  // La venta no se puede descontabilizar ni anular con recibos contabilizados.
  const saleUnpost = await api(`/api/sales/${saleB}`, "POST", { action: "unpost" });
  assert.equal(saleUnpost.res.status, 400);
  assert.match(String(saleUnpost.data.error), /recibos/);
  const saleVoid = await api(`/api/sales/${saleB}`, "POST", { action: "void" });
  assert.equal(saleVoid.res.status, 400);

  // El saldo disponible baja: no se puede cobrar más de lo que queda.
  const tooMuch = await create(
    payload({
      number: "1-89-2",
      total: 1350001,
      applications: [{ invoiceId: saleB, amount: 1350001 }],
    }),
  );
  assert.equal(tooMuch.res.status, 400);
  assert.match(String(tooMuch.data.error), /saldo/);
  const rest = await create(
    payload({
      number: "1-89-2",
      total: 1350000,
      applications: [{ invoiceId: saleB, amount: 1350000 }],
    }),
  );
  assert.equal(rest.res.status, 200, JSON.stringify(rest.data));
  const restPosted = await api(`/api/sale-receipts/${rest.data.receipt.id}`, "POST", {
    action: "post",
  });
  assert.equal(restPosted.res.status, 200, JSON.stringify(restPosted.data));
  assert.deepEqual(await balanceOf(saleB), { balance: 0, settled: 2350000 });
  const gone = await api(
    `/api/sale-receipts?companyId=${company.id}&invoicesFor=${customer.id}&currency=PYG`,
  );
  assert.ok(
    !(gone.data.invoices as Array<{ id: string }>).some((i) => i.id === saleB),
    "factura saldada ya no aparece",
  );

  // Descontabilizar y anular devuelven el saldo.
  const unposted = await api(`/api/sale-receipts/${rest.data.receipt.id}`, "POST", {
    action: "unpost",
  });
  assert.equal(unposted.res.status, 200, JSON.stringify(unposted.data));
  assert.equal(unposted.data.receipt.status, "DRAFT");
  assert.deepEqual(await balanceOf(saleB), { balance: 1350000, settled: 1000000 });
  assert.equal(
    await prisma.journalEntry.count({ where: { voucherId: rest.data.receipt.id } }),
    0,
    "al descontabilizar se elimina el asiento de la tabla de asientos",
  );
  await api(`/api/sale-receipts/${rest.data.receipt.id}`, "POST", { action: "post" });
  const voided = await api(`/api/sale-receipts/${rest.data.receipt.id}`, "POST", {
    action: "void",
  });
  assert.equal(voided.res.status, 200, JSON.stringify(voided.data));
  assert.equal(voided.data.receipt.status, "VOID");
  assert.deepEqual(await balanceOf(saleB), { balance: 1350000, settled: 1000000 });
  const delDraft = await api(`/api/sale-receipts/${rest.data.receipt.id}`, "DELETE");
  assert.equal(delDraft.res.status, 400, "un recibo anulado no se elimina");

  // Una nota de crédito posterior también reduce el saldo (se combinan).
  const list = await api(`/api/sale-receipts?companyId=${company.id}`);
  assert.equal(list.res.status, 200);
  assert.ok((list.data.receipts as Array<{ id: string }>).some((r) => r.id === r1.id));

  // Recibo en borrador se puede eliminar.
  const throwaway = await create(
    payload({
      number: "1-89-3",
      total: 1000,
      applications: [{ invoiceId: saleA, amount: 1000 }],
    }),
  );
  assert.equal(throwaway.res.status, 200, JSON.stringify(throwaway.data));
  const throwawayDel = await api(`/api/sale-receipts/${throwaway.data.receipt.id}`, "DELETE");
  assert.equal(throwawayDel.res.status, 200);

  // Otras facturas: parte del valor va a facturas fuera del sistema.
  const withOther = await create(
    payload({
      number: "1-89-4",
      total: 60000,
      otherInvoicesAmount: 50000,
      applications: [{ invoiceId: saleA, amount: 10000 }],
    }),
  );
  assert.equal(withOther.res.status, 200, JSON.stringify(withOther.data));
  assert.equal(sum(withOther.data.receipt.lines as Line[], "credit"), 60000);
  await api(`/api/sale-receipts/${withOther.data.receipt.id}`, "DELETE");

  // Propuesta de asiento.
  const proposal = await api("/api/sale-receipts/proposal", "POST", {
    companyId: company.id,
    date: "2026-04-10",
    partyId: customer.id,
    currency: "PYG",
    exchangeRate: 1,
    total: 1000,
    applications: [{ invoiceId: saleA, amount: 1000 }],
  });
  assert.equal(proposal.res.status, 200, JSON.stringify(proposal.data));
  assert.equal(sum(proposal.data.lines as Line[], "debit"), 1000);

  // Moneda extranjera: ganancia y pérdida por diferencia de cambio.
  const usd = (n: number, total: number, rate: number) =>
    create(
      payload({
        number: `1-89-${n}`,
        date: "2026-04-12",
        currency: "USD",
        exchangeRate: rate,
        total,
        applications: [{ invoiceId: saleUsd, amount: total }],
      }),
    );
  const gainDraft = await usd(10, 60, 7100);
  assert.equal(gainDraft.res.status, 200, JSON.stringify(gainDraft.data));
  const gl = gainDraft.data.receipt.lines as Line[];
  assert.equal(sum(gl, "debit"), sum(gl, "credit"));
  assert.equal(gl.find((l) => l.memo === "COBRO")?.debit, 426000);
  assert.equal(gl.find((l) => l.memo === "CONTRAPARTIDA")?.credit, 420000);
  const fxGain = gl.find((l) => l.memo === "DIFERENCIA_CAMBIO");
  assert.equal(fxGain?.credit, 6000);
  assert.equal(fxGain?.account?.code, "08.05");
  const gainPosted = await api(`/api/sale-receipts/${gainDraft.data.receipt.id}`, "POST", {
    action: "post",
  });
  assert.equal(gainPosted.res.status, 200, JSON.stringify(gainPosted.data));
  assert.deepEqual(await balanceOf(saleUsd), { balance: 40, settled: 60 });

  const lossDraft = await usd(11, 40, 6900);
  assert.equal(lossDraft.res.status, 200, JSON.stringify(lossDraft.data));
  const ll = lossDraft.data.receipt.lines as Line[];
  assert.equal(sum(ll, "debit"), sum(ll, "credit"));
  const fxLoss = ll.find((l) => l.memo === "DIFERENCIA_CAMBIO");
  assert.equal(fxLoss?.debit, 4000);
  assert.equal(fxLoss?.account?.code, "13.04");
  const lossPosted = await api(`/api/sale-receipts/${lossDraft.data.receipt.id}`, "POST", {
    action: "post",
  });
  assert.equal(lossPosted.res.status, 200, JSON.stringify(lossPosted.data));
  assert.deepEqual(await balanceOf(saleUsd), { balance: 0, settled: 100 });

  const sameRate = await usd(12, 1, 7000).catch(() => null);
  assert.ok(sameRate && sameRate.res.status === 400, "factura USD ya saldada");

  await cleanup(company.id);
  console.log("OK http: recibos de cobro");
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
