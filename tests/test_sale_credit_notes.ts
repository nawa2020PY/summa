/**
 * Notas de crédito de ventas: reglas, API y plantilla de lista.
 * Uso: npx tsx --env-file=.env tests/test_sale_credit_notes.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  SALE_CREDIT_NOTE_STAMP_TYPES,
  SALE_CREDIT_NOTE_TYPES,
  applySaleCreditNoteExchangeDifference,
  buildSaleDiscountCreditNoteJournalLines,
  buildSaleReturnCreditNoteJournalLines,
  creditNoteExceedsInvoice,
  validateSaleCreditNoteInput,
} from "../src/lib/sale-credit-notes";
import {
  DEFAULT_SALE_CREDIT_DISCOUNT_CODE,
  DEFAULT_SALE_CREDIT_DISCOUNT_NAME,
} from "../src/lib/sale-credit-discount-account";
import { deriveSaleAmounts } from "../src/lib/sales";
import {
  documentCodesForSaleCreditNoteStampType,
  isSaleCreditNoteStamp,
} from "../src/lib/stamps";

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

function baseNote(over: Record<string, unknown> = {}) {
  return {
    date: "2026-04-02",
    partyId: "c1",
    relatedVoucherId: "inv1",
    stampType: "MANUAL",
    timbrado: "12345678",
    number: "001-088-0000008",
    currency: "PYG",
    exchangeRate: 1,
    form145: "ORIGINAL",
    base10: 1000,
    vat10: 100,
    base5: 0,
    vat5: 0,
    exempt: 0,
    rounding: 0,
    ...over,
  };
}

type Line = { accountId: string; debit: number; credit: number; memo?: string | null };

function sum(lines: Line[], key: "debit" | "credit") {
  return lines.reduce((s, l) => s + l[key], 0);
}

function assertUnit() {
  assert.equal(validateSaleCreditNoteInput(baseNote()), null);
  assert.deepEqual(
    SALE_CREDIT_NOTE_STAMP_TYPES.map((t) => t.code),
    ["ELECTRONICO", "MANUAL"],
  );
  assert.deepEqual(
    SALE_CREDIT_NOTE_TYPES.map((t) => t.code),
    ["DEVOLUCION", "DESCUENTO"],
  );
  assert.match(
    String(validateSaleCreditNoteInput(baseNote({ stampType: "VIRTUAL" }))),
    /tipo de timbrado/,
  );
  assert.match(
    String(validateSaleCreditNoteInput(baseNote({ partyId: "" }))),
    /cliente/,
  );
  assert.match(
    String(validateSaleCreditNoteInput(baseNote({ relatedVoucherId: "" }))),
    /factura de venta/,
  );
  assert.match(
    String(validateSaleCreditNoteInput(baseNote({ timbrado: "" }))),
    /timbrado/,
  );
  assert.match(
    String(validateSaleCreditNoteInput(baseNote({ number: "12" }))),
    /EEE-PPP-NNNNNNN/,
  );
  assert.match(
    String(
      validateSaleCreditNoteInput(baseNote({ stampType: "ELECTRONICO", cdc: "" })),
    ),
    /CDC/,
  );
  assert.equal(
    validateSaleCreditNoteInput(
      baseNote({ stampType: "ELECTRONICO", cdc: "1".repeat(44) }),
    ),
    null,
  );
  assert.match(
    String(
      validateSaleCreditNoteInput(
        baseNote({ base10: 0, vat10: 0, base5: 0, vat5: 0, exempt: 0 }),
      ),
    ),
    /mayor a cero/,
  );
  assert.match(
    String(validateSaleCreditNoteInput(baseNote({ creditNoteType: "OTRA" }))),
    /causa/,
  );

  assert.deepEqual(documentCodesForSaleCreditNoteStampType("MANUAL"), ["6"]);
  assert.deepEqual(documentCodesForSaleCreditNoteStampType("ELECTRONICO"), ["5020"]);
  assert.deepEqual(documentCodesForSaleCreditNoteStampType("VIRTUAL"), []);
  assert.equal(isSaleCreditNoteStamp("6"), true);
  assert.equal(isSaleCreditNoteStamp("5020"), true);
  assert.equal(isSaleCreditNoteStamp("1"), false);
  assert.equal(DEFAULT_SALE_CREDIT_DISCOUNT_CODE, "04.98");
  assert.equal(DEFAULT_SALE_CREDIT_DISCOUNT_NAME, "DESCUENTOS CONCEDIDOS");

  const invoiceLines = [
    { accountId: "deudores", partyId: "c1", debit: 110000, credit: 0, memo: "CONTRAPARTIDA" },
    { accountId: "ventas10", partyId: null, debit: 0, credit: 100000, memo: "GRAVADAS_10" },
    { accountId: "iva10", partyId: null, debit: 0, credit: 10000, memo: "IVA_10" },
  ];

  const amounts = deriveSaleAmounts({ base10: 55000, base5: 0, exempt: 0, rounding: 0 });
  const returned = buildSaleReturnCreditNoteJournalLines({
    invoiceLines,
    amounts,
    partyId: "c1",
  });
  assert.ok("lines" in returned, JSON.stringify(returned));
  const rl = returned.lines;
  assert.equal(rl.find((l) => l.memo === "CONTRAPARTIDA")?.credit, 55000);
  assert.equal(rl.find((l) => l.memo === "GRAVADAS_10")?.debit, 50000);
  assert.equal(rl.find((l) => l.memo === "IVA_10")?.debit, 5000);
  assert.equal(sum(rl, "debit"), sum(rl, "credit"));

  const withRounding = buildSaleReturnCreditNoteJournalLines({
    invoiceLines,
    amounts: deriveSaleAmounts({ base10: 55000, base5: 0, exempt: 0, rounding: -50 }),
    partyId: "c1",
  });
  assert.ok("lines" in withRounding, JSON.stringify(withRounding));
  assert.equal(sum(withRounding.lines, "debit"), sum(withRounding.lines, "credit"));

  const noRoles = buildSaleReturnCreditNoteJournalLines({
    invoiceLines: invoiceLines.map((l) => ({ ...l, memo: null })),
    amounts,
    partyId: "c1",
  });
  assert.ok("lines" in noRoles, JSON.stringify(noRoles));
  assert.equal(sum(noRoles.lines, "credit"), 55000);
  assert.equal(sum(noRoles.lines, "debit"), 55000);

  const discount = buildSaleDiscountCreditNoteJournalLines({
    invoiceLines,
    amounts,
    partyId: "c1",
    discountAccountId: "desc",
  });
  assert.ok("lines" in discount, JSON.stringify(discount));
  const dl = discount.lines;
  assert.equal(dl.find((l) => l.memo === "CONTRAPARTIDA")?.credit, 55000);
  assert.equal(dl.find((l) => l.memo === "DESCUENTO")?.debit, 50000);
  assert.equal(dl.find((l) => l.memo === "DESCUENTO")?.accountId, "desc");
  assert.equal(dl.find((l) => l.memo === "IVA_10")?.debit, 5000);
  assert.equal(dl.find((l) => l.memo === "IVA_10")?.accountId, "iva10");
  assert.equal(sum(dl, "debit"), sum(dl, "credit"));
  assert.match(
    String(
      "error" in
        buildSaleDiscountCreditNoteJournalLines({
          invoiceLines,
          amounts,
          partyId: "c1",
          discountAccountId: null,
        }) &&
        (
          buildSaleDiscountCreditNoteJournalLines({
            invoiceLines,
            amounts,
            partyId: "c1",
            discountAccountId: null,
          }) as { error: string }
        ).error,
    ),
    /cuenta de descuento de las notas de crédito de ventas/,
  );

  const gain = applySaleCreditNoteExchangeDifference({
    lines: [
      { accountId: "deudores", partyId: "c1", debit: 0, credit: 710000, memo: "CONTRAPARTIDA" },
      { accountId: "ventas10", partyId: null, debit: 645455, credit: 0, memo: "GRAVADAS_10" },
      { accountId: "iva10", partyId: null, debit: 64545, credit: 0, memo: "IVA_10" },
    ],
    invoiceTotalGs: 700000,
    gainAccountId: "gain",
    lossAccountId: "loss",
    partyId: "c1",
  });
  assert.ok("lines" in gain, JSON.stringify(gain));
  assert.equal(gain.lines.find((l) => l.memo === "CONTRAPARTIDA")?.credit, 700000);
  assert.equal(gain.lines.find((l) => l.memo === "DIFERENCIA_CAMBIO")?.credit, 10000);
  assert.equal(gain.lines.find((l) => l.memo === "DIFERENCIA_CAMBIO")?.accountId, "gain");

  const loss = applySaleCreditNoteExchangeDifference({
    lines: [
      { accountId: "deudores", partyId: "c1", debit: 0, credit: 690000, memo: "CONTRAPARTIDA" },
      { accountId: "ventas10", partyId: null, debit: 627273, credit: 0, memo: "GRAVADAS_10" },
      { accountId: "iva10", partyId: null, debit: 62727, credit: 0, memo: "IVA_10" },
    ],
    invoiceTotalGs: 700000,
    gainAccountId: "gain",
    lossAccountId: "loss",
    partyId: "c1",
  });
  assert.ok("lines" in loss, JSON.stringify(loss));
  assert.equal(loss.lines.find((l) => l.memo === "DIFERENCIA_CAMBIO")?.debit, 10000);
  assert.equal(loss.lines.find((l) => l.memo === "DIFERENCIA_CAMBIO")?.accountId, "loss");

  const slice = {
    base10: 100000,
    vat10: 10000,
    base5: 0,
    vat5: 0,
    exempt: 0,
    total: 110000,
  };
  assert.equal(
    creditNoteExceedsInvoice({
      invoice: slice,
      previous: [],
      current: { ...slice, base10: 50000, vat10: 5000, total: 55000 },
    }),
    null,
  );
  assert.match(
    String(
      creditNoteExceedsInvoice({
        invoice: slice,
        previous: [],
        current: { ...slice, base10: 100001, total: 110001 },
      }),
    ),
    /no puede superar/,
  );

  const page = readFileSync(
    join(root, "src/app/app/movimientos/nc/ventas/page.tsx"),
    "utf8",
  );
  assert.ok(!page.includes("ComingSoonPage"));
  assert.ok(page.includes("/api/sale-credit-notes"));
  assert.ok(page.includes("forSaleCreditNote=1"));
  assert.ok(page.includes("openInvoiceFinder"), "recarga facturas del cliente al buscar");
  assert.ok(page.includes("notifyInvoicesChanged"), "avisa a Ventas/Compras al cambiar saldos");
  for (const rel of [
    "src/app/app/movimientos/facturas/ventas/page.tsx",
    "src/app/app/movimientos/facturas/compras/page.tsx",
  ]) {
    assert.ok(
      readFileSync(join(root, rel), "utf8").includes("useOnInvoicesChanged"),
      `${rel} recarga saldos`,
    );
  }
  assert.ok(page.includes('id: "nc-ventas"'));
  assert.ok(page.includes("Notas de crédito · Ventas"));
  assert.ok(page.includes("Buscar factura de venta"));
  assert.ok(page.includes("Cliente"));
  assert.ok(!page.includes("/api/purchase-credit-notes"));
  assert.ok(!page.includes("Anexo F120"));
  assert.ok(!page.includes("Formulario 120"));
  assert.equal(page.split('label: "Asiento"').length - 1, 1);
  console.log("OK unit: nota de crédito de ventas");
}

async function cleanupCompany(companyId: string) {
  const rows = await prisma.fiscalVoucher.findMany({
    where: {
      companyId,
      kind: { in: ["SALE_CREDIT_NOTE", "SALE"] },
      number: { startsWith: "001-088-" },
    },
    include: { journals: true },
  });
  const notes = rows.filter((r) => r.kind === "SALE_CREDIT_NOTE");
  const sales = rows.filter((r) => r.kind === "SALE");
  for (const v of [...notes, ...sales]) {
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

  const anon = await jsonFetch("/api/sale-credit-notes?companyId=x");
  assert.equal(anon.res.status, 401);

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
  await cleanupCompany(company.id);

  const customers = await prisma.party.findMany({
    where: {
      companyId: company.id,
      active: true,
      kind: { in: ["CUSTOMER", "BOTH"] },
    },
    take: 2,
  });
  assert.ok(customers[0], "hace falta un cliente demo");
  const customer = customers[0];
  const supplier = await prisma.party.findFirst({
    where: { companyId: company.id, active: true, kind: "SUPPLIER" },
  });
  const otherCustomer =
    customers[1] ||
    (await prisma.party.create({
      data: {
        companyId: company.id,
        kind: "CUSTOMER",
        docType: "RUC",
        document: "80077777-7",
        name: "Cliente Dos",
      },
    }));

  async function ensureStamp(row: {
    number: string;
    documentTypeCode: string;
    documentTypeLabel: string;
    generationMedium: string;
    point: string;
    validFrom?: string;
    validTo?: string | null;
    forInvoicing?: boolean;
  }) {
    const key = {
      companyId: company!.id,
      number: row.number,
      documentTypeCode: row.documentTypeCode,
      establishmentNumber: "001",
      expeditionPointCode: row.point,
    };
    const data = {
      generationMedium: row.generationMedium,
      documentTypeLabel: row.documentTypeLabel,
      validFrom: new Date(row.validFrom || "2026-01-01"),
      validTo:
        row.validTo === undefined
          ? new Date("2027-12-31")
          : row.validTo
            ? new Date(row.validTo)
            : null,
      initialNumber: 1,
      finalNumber: row.generationMedium === "7" ? null : 9999999,
      decommissioned: false,
      forInvoicing: row.forInvoicing ?? true,
    };
    await prisma.stamp.upsert({
      where: {
        companyId_number_documentTypeCode_establishmentNumber_expeditionPointCode:
          key,
      },
      update: data,
      create: { ...key, ...data },
    });
  }
  await ensureStamp({
    number: "19253888",
    documentTypeCode: "1",
    documentTypeLabel: "Factura",
    generationMedium: "3",
    point: "088",
  });
  await ensureStamp({
    number: "19253890",
    documentTypeCode: "6",
    documentTypeLabel: "Nota de crédito",
    generationMedium: "3",
    point: "088",
  });
  await ensureStamp({
    number: "19253891",
    documentTypeCode: "5020",
    documentTypeLabel: "Nota de crédito electrónica",
    generationMedium: "7",
    point: "088",
    validTo: null,
    forInvoicing: false,
  });
  await ensureStamp({
    number: "19253892",
    documentTypeCode: "6",
    documentTypeLabel: "Nota de crédito",
    generationMedium: "3",
    point: "088",
    validFrom: "2025-01-01",
    validTo: "2025-12-31",
  });

  const listedStamps = await jsonFetch(
    `/api/stamps?companyId=${company.id}&forSaleCreditNote=1`,
    { cookie: jar.header() },
  );
  assert.equal(listedStamps.res.status, 200, JSON.stringify(listedStamps.data));
  const ncStamps = listedStamps.data.stamps as Array<{
    number: string;
    documentTypeCode: string;
  }>;
  assert.ok(ncStamps.length >= 3);
  assert.ok(ncStamps.every((s) => ["6", "5020"].includes(s.documentTypeCode)));
  assert.ok(ncStamps.some((s) => s.number === "19253890"));
  assert.ok(ncStamps.some((s) => s.number === "19253891"));

  const saleBody = (over: Record<string, unknown> = {}) => ({
    companyId: company.id,
    date: "2026-04-01",
    partyId: customer.id,
    stampType: "MANUAL",
    saleType: "BIENES_SERVICIOS",
    timbrado: "19253888",
    number: "1-88-1",
    form145: "ORIGINAL",
    cash: true,
    base10: 110000,
    base5: 0,
    exempt: 22000,
    rounding: 0,
    ...over,
  });

  const draftSale = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: saleBody(),
  });
  assert.equal(draftSale.res.status, 200, JSON.stringify(draftSale.data));
  const saleId = draftSale.data.sale.id as string;

  const notePayload = (over: Record<string, unknown> = {}) => ({
    companyId: company.id,
    date: "2026-04-02",
    partyId: customer.id,
    relatedVoucherId: saleId,
    stampType: "MANUAL",
    timbrado: "19253890",
    number: "1-88-10",
    form145: "ORIGINAL",
    currency: "PYG",
    exchangeRate: 1,
    base10: 55000,
    vat10: 5000,
    base5: 0,
    vat5: 0,
    exempt: 0,
    rounding: 0,
    ...over,
  });
  const post = (body: unknown) =>
    jsonFetch("/api/sale-credit-notes", {
      method: "POST",
      cookie: jar.header(),
      body,
    });

  const onDraft = await post(notePayload());
  assert.equal(onDraft.res.status, 400);
  assert.match(String(onDraft.data.error), /contabilizada/);

  const postedSale = await jsonFetch(`/api/sales/${saleId}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "post" },
  });
  assert.equal(postedSale.res.status, 200, JSON.stringify(postedSale.data));
  assert.equal(postedSale.data.sale.status, "POSTED");

  const invoices = await jsonFetch(
    `/api/sale-credit-notes?companyId=${company.id}&invoicesFor=${customer.id}`,
    { cookie: jar.header() },
  );
  assert.equal(invoices.res.status, 200);
  const listed = (invoices.data.invoices as Array<{ id: string; remaining: number }>).find(
    (i) => i.id === saleId,
  );
  assert.ok(listed, "la venta contabilizada aparece para la nota");
  assert.equal(listed!.remaining, 132000);

  const otherCustomerNote = await post(
    notePayload({ partyId: otherCustomer.id, number: "1-88-11" }),
  );
  assert.equal(otherCustomerNote.res.status, 400);
  assert.match(String(otherCustomerNote.data.error), /otro cliente/);

  if (supplier) {
    const supplierNote = await post(
      notePayload({ partyId: supplier.id, number: "1-88-12" }),
    );
    assert.equal(supplierNote.res.status, 400);
    assert.match(String(supplierNote.data.error), /cliente/);
  }

  const badStamp = await post(notePayload({ timbrado: "19253999", number: "1-88-13" }));
  assert.equal(badStamp.res.status, 400);
  assert.match(String(badStamp.data.error), /timbrado/i);

  const expiredStamp = await post(
    notePayload({ timbrado: "19253892", number: "1-88-13" }),
  );
  assert.equal(expiredStamp.res.status, 400);
  assert.match(String(expiredStamp.data.error), /timbrado/i);

  const invoiceStampForNote = await post(
    notePayload({ timbrado: "19253888", number: "1-88-13" }),
  );
  assert.equal(invoiceStampForNote.res.status, 400);

  const wrongPoint = await post(notePayload({ number: "1-77-13" }));
  assert.equal(wrongPoint.res.status, 400);

  const tooMuch = await post(
    notePayload({ number: "1-88-14", base10: 110001, vat10: 0 }),
  );
  assert.equal(tooMuch.res.status, 400);
  assert.match(String(tooMuch.data.error), /Grav\. 10%/);

  const beforeInvoice = await post(
    notePayload({ number: "1-88-15", date: "2026-03-30" }),
  );
  assert.equal(beforeInvoice.res.status, 400);
  assert.match(String(beforeInvoice.data.error), /anterior/);

  // Devolución parcial.
  const devolucion = await post(notePayload());
  assert.equal(devolucion.res.status, 200, JSON.stringify(devolucion.data));
  const note = devolucion.data.creditNote;
  assert.equal(note.status, "DRAFT");
  assert.equal(note.number, "001-088-0000010");
  assert.equal(note.timbrado, "19253890");
  assert.equal(note.total, 60000);
  assert.equal(note.creditNoteType, "DEVOLUCION");
  assert.equal(note.kind, "SALE_CREDIT_NOTE");
  assert.equal(note.relatedInvoice.id, saleId);
  const dLines = note.lines as Array<{ debit: number; credit: number; memo: string | null }>;
  assert.equal(sum(dLines as Line[], "debit"), sum(dLines as Line[], "credit"));
  assert.equal(dLines.find((l) => l.memo === "CONTRAPARTIDA")?.credit, 60000);
  assert.ok(dLines.some((l) => l.memo === "GRAVADAS_10" && l.debit === 55000));
  assert.ok(dLines.some((l) => l.memo === "IVA_10" && l.debit === 5000));

  const duplicateNumber = await post(notePayload());
  assert.equal(duplicateNumber.res.status, 400, "la venta ya está aplicada a otra nota");

  const patched = await jsonFetch(`/api/sale-credit-notes/${note.id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { base10: 110000, vat10: 0, exempt: 22000 },
  });
  assert.equal(patched.res.status, 200, JSON.stringify(patched.data));
  assert.equal(patched.data.creditNote.total, 132000);

  const patchedBack = await jsonFetch(`/api/sale-credit-notes/${note.id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { base10: 55000, vat10: 5000, exempt: 0 },
  });
  assert.equal(patchedBack.res.status, 200, JSON.stringify(patchedBack.data));
  assert.equal(patchedBack.data.creditNote.total, 60000);

  const noteGet = await jsonFetch(`/api/sale-credit-notes/${note.id}`, {
    cookie: jar.header(),
  });
  assert.equal(noteGet.res.status, 200);
  assert.equal(noteGet.data.creditNote.number, "001-088-0000010");

  const list = await jsonFetch(`/api/sale-credit-notes?companyId=${company.id}`, {
    cookie: jar.header(),
  });
  assert.ok(
    (list.data.creditNotes as Array<{ id: string }>).some((n) => n.id === note.id),
  );

  const purchaseList = await jsonFetch(`/api/purchase-credit-notes?companyId=${company.id}`, {
    cookie: jar.header(),
  });
  assert.ok(
    !(purchaseList.data.creditNotes as Array<{ id: string }>).some((n) => n.id === note.id),
    "las notas de venta no aparecen en compras",
  );

  const postedNote = await jsonFetch(`/api/sale-credit-notes/${note.id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "post" },
  });
  assert.equal(postedNote.res.status, 200, JSON.stringify(postedNote.data));
  assert.equal(postedNote.data.creditNote.status, "POSTED");
  const journal = await prisma.journalEntry.findFirst({
    where: { voucherId: note.id, status: "POSTED" },
  });
  assert.equal(journal?.origin, "NC_VENTAS");

  const saleAfter = await prisma.fiscalVoucher.findUnique({ where: { id: saleId } });
  assert.equal(Number(saleAfter!.balanceAmount), 132000 - 60000);

  const unpostSale = await jsonFetch(`/api/sales/${saleId}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "unpost" },
  });
  assert.equal(unpostSale.res.status, 400);
  assert.match(String(unpostSale.data.error), /notas de crédito vigentes/);
  const voidSale = await jsonFetch(`/api/sales/${saleId}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "void" },
  });
  assert.equal(voidSale.res.status, 400);
  assert.match(String(voidSale.data.error), /notas de crédito vigentes/);

  const patchPostedNote = await jsonFetch(`/api/sale-credit-notes/${note.id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { observation: "x" },
  });
  assert.equal(patchPostedNote.res.status, 400);
  const deletePostedNote = await jsonFetch(`/api/sale-credit-notes/${note.id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(deletePostedNote.res.status, 400);

  const second = await post(notePayload({ number: "1-88-16", base10: 11000, vat10: 1000 }));
  assert.equal(second.res.status, 400);
  assert.match(String(second.data.error), /ya fue aplicada/);

  const voided = await jsonFetch(`/api/sale-credit-notes/${note.id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "void" },
  });
  assert.equal(voided.res.status, 200, JSON.stringify(voided.data));
  assert.equal(voided.data.creditNote.status, "VOID");
  const saleVoided = await prisma.fiscalVoucher.findUnique({ where: { id: saleId } });
  assert.equal(Number(saleVoided!.balanceAmount), 132000);

  // Descuento: sin cuenta propia usa 04.98; sin cuenta activa, error.
  const prevDiscount = await prisma.company.findUnique({
    where: { id: company.id },
    select: { saleCreditDiscountAccountId: true },
  });
  await prisma.company.update({
    where: { id: company.id },
    data: { saleCreditDiscountAccountId: null },
  });
  const defaultLoss = await prisma.account.findFirst({
    where: { companyId: company.id, code: "04.98", active: true },
  });
  assert.ok(defaultLoss, "la empresa debe tener 04.98 DESCUENTOS CONCEDIDOS");
  assert.match(defaultLoss!.name, /DESCUENTOS CONCEDIDOS/);
  await prisma.account.update({ where: { id: defaultLoss!.id }, data: { active: false } });
  const discountWithoutAccount = await post(
    notePayload({
      number: "1-88-20",
      creditNoteType: "DESCUENTO",
      base10: 11000,
      vat10: 1000,
    }),
  );
  await prisma.account.update({ where: { id: defaultLoss!.id }, data: { active: true } });
  assert.equal(discountWithoutAccount.res.status, 400);
  assert.match(String(discountWithoutAccount.data.error), /Empresa/);

  const discountDefault = await post(
    notePayload({
      number: "1-88-22",
      creditNoteType: "DESCUENTO",
      base10: 11000,
      vat10: 1000,
    }),
  );
  assert.equal(discountDefault.res.status, 200, JSON.stringify(discountDefault.data));
  const dd = discountDefault.data.creditNote;
  assert.equal(dd.creditNoteType, "DESCUENTO");
  const ddLines = dd.lines as Array<{
    debit: number;
    credit: number;
    memo: string | null;
    account: { code: string };
  }>;
  assert.equal(ddLines.find((l) => l.memo === "CONTRAPARTIDA")?.credit, 12000);
  assert.equal(ddLines.find((l) => l.memo === "DESCUENTO")?.account.code, "04.98");
  assert.equal(ddLines.find((l) => l.memo === "DESCUENTO")?.debit, 11000);
  assert.equal(ddLines.find((l) => l.memo === "IVA_10")?.debit, 1000);
  assert.equal(sum(ddLines as unknown as Line[], "debit"), sum(ddLines as unknown as Line[], "credit"));

  const proposal = await jsonFetch("/api/sale-credit-notes/proposal", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      relatedVoucherId: saleId,
      creditNoteType: "DEVOLUCION",
      partyId: customer.id,
      currency: "PYG",
      exchangeRate: 1,
      base10: 11000,
      vat10: 1000,
      base5: 0,
      vat5: 0,
      exempt: 0,
      rounding: 0,
    },
  });
  assert.equal(proposal.res.status, 200, JSON.stringify(proposal.data));
  assert.equal(
    sum(proposal.data.lines as Line[], "debit"),
    sum(proposal.data.lines as Line[], "credit"),
  );

  const deleted = await jsonFetch(`/api/sale-credit-notes/${dd.id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(deleted.res.status, 200, JSON.stringify(deleted.data));

  // Electrónico exige CDC y timbrado electrónico.
  const electronicNoCdc = await post(
    notePayload({ number: "1-88-30", stampType: "ELECTRONICO", timbrado: "19253891" }),
  );
  assert.equal(electronicNoCdc.res.status, 400);
  assert.match(String(electronicNoCdc.data.error), /CDC/);
  const electronic = await post(
    notePayload({
      number: "1-88-31",
      stampType: "ELECTRONICO",
      timbrado: "19253891",
      cdc: "1".repeat(44),
    }),
  );
  assert.equal(electronic.res.status, 200, JSON.stringify(electronic.data));
  const electronicPosted = await jsonFetch(
    `/api/sale-credit-notes/${electronic.data.creditNote.id}`,
    { method: "POST", cookie: jar.header(), body: { action: "post" } },
  );
  assert.equal(electronicPosted.res.status, 200, JSON.stringify(electronicPosted.data));
  const electronicVoid = await jsonFetch(
    `/api/sale-credit-notes/${electronic.data.creditNote.id}`,
    { method: "POST", cookie: jar.header(), body: { action: "void" } },
  );
  assert.equal(electronicVoid.res.status, 200);

  // Moneda extranjera con tasa distinta: diferencia de cambio.
  const usdSale = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: saleBody({
      number: "1-88-2",
      currency: "USD",
      exchangeRate: 7000,
      base10: 100,
      exempt: 0,
    }),
  });
  assert.equal(usdSale.res.status, 200, JSON.stringify(usdSale.data));
  const usdPosted = await jsonFetch(`/api/sales/${usdSale.data.sale.id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "post" },
  });
  assert.equal(usdPosted.res.status, 200, JSON.stringify(usdPosted.data));

  const wrongCurrency = await post(
    notePayload({
      number: "1-88-40",
      relatedVoucherId: usdSale.data.sale.id,
      currency: "PYG",
      exchangeRate: 1,
    }),
  );
  assert.equal(wrongCurrency.res.status, 400);
  assert.match(String(wrongCurrency.data.error), /moneda/);

  const usdNote = (over: Record<string, unknown>) =>
    notePayload({
      relatedVoucherId: usdSale.data.sale.id,
      currency: "USD",
      base10: 50,
      vat10: 0,
      ...over,
    });
  const sameRate = await post(usdNote({ number: "1-88-41", exchangeRate: 7000 }));
  assert.equal(sameRate.res.status, 200, JSON.stringify(sameRate.data));
  assert.ok(
    !(sameRate.data.creditNote.lines as Array<{ memo: string | null }>).some(
      (l) => l.memo === "DIFERENCIA_CAMBIO",
    ),
  );
  assert.equal(
    sum(sameRate.data.creditNote.lines as Line[], "debit"),
    sum(sameRate.data.creditNote.lines as Line[], "credit"),
  );
  await jsonFetch(`/api/sale-credit-notes/${sameRate.data.creditNote.id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });

  const higher = await post(usdNote({ number: "1-88-42", exchangeRate: 7100 }));
  assert.equal(higher.res.status, 200, JSON.stringify(higher.data));
  const hl = higher.data.creditNote.lines as Array<{
    debit: number;
    credit: number;
    memo: string | null;
    account: { code: string };
  }>;
  assert.equal(sum(hl as unknown as Line[], "debit"), sum(hl as unknown as Line[], "credit"));
  assert.equal(hl.find((l) => l.memo === "CONTRAPARTIDA")?.credit, 350000);
  const fxGain = hl.find((l) => l.memo === "DIFERENCIA_CAMBIO");
  assert.equal(fxGain?.credit, 5000);
  assert.equal(fxGain?.account.code, "08.05");
  await jsonFetch(`/api/sale-credit-notes/${higher.data.creditNote.id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });

  const lower = await post(usdNote({ number: "1-88-43", exchangeRate: 6900 }));
  assert.equal(lower.res.status, 200, JSON.stringify(lower.data));
  const ll = lower.data.creditNote.lines as Array<{
    debit: number;
    credit: number;
    memo: string | null;
    account: { code: string };
  }>;
  assert.equal(sum(ll as unknown as Line[], "debit"), sum(ll as unknown as Line[], "credit"));
  const fxLoss = ll.find((l) => l.memo === "DIFERENCIA_CAMBIO");
  assert.equal(fxLoss?.debit, 5000);
  assert.equal(fxLoss?.account.code, "13.04");
  await jsonFetch(`/api/sale-credit-notes/${lower.data.creditNote.id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });

  await prisma.company.update({
    where: { id: company.id },
    data: { saleCreditDiscountAccountId: prevDiscount?.saleCreditDiscountAccountId ?? null },
  });
  await cleanupCompany(company.id);
  console.log("OK http: notas de crédito de ventas");
}

async function main() {
  assertUnit();
  await assertHttp();
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
