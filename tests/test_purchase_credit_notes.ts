/**
 * Notas de crédito de compras: reglas, API y plantilla de lista.
 * Uso: npx tsx --env-file=.env tests/test_purchase_credit_notes.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  buildPurchaseCreditNoteJournalLines,
  buildDiscountCreditNoteJournalLines,
  buildReturnCreditNoteJournalLines,
  applyCreditNoteExchangeDifference,
  purchaseCreditNoteAmountsInGuaranies,
  creditNoteExceedsInvoice,
  creditNoteExchangeDifference,
  stampRequiresDueDate,
  validatePurchaseCreditNoteInput,
} from "../src/lib/purchase-credit-notes";
import { derivePurchaseAmounts } from "../src/lib/purchases";
import {
  DEFAULT_PURCHASE_CREDIT_DISCOUNT_CODE,
  DEFAULT_PURCHASE_CREDIT_DISCOUNT_NAME,
  assignDefaultPurchaseCreditDiscountAccount,
} from "../src/lib/purchase-credit-discount-account";
import { importMasterPlan } from "../src/lib/accounting";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:4310";
const prisma = new PrismaClient();
const root = process.cwd();
const createdIds: string[] = [];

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
    partyId: "p1",
    relatedVoucherId: "inv1",
    stampType: "MANUAL",
    documentType: "NOTA_CREDITO",
    timbrado: "12345678",
    number: "001-001-0000008",
    currency: "PYG",
    exchangeRate: 1,
    form120: "DIRECTO",
    form145: "ORIGINAL",
    cash: true,
    dueDate: "2026-04-30",
    base10: 1000,
    vat10: 100,
    base5: 0,
    vat5: 0,
    exempt: 0,
    rounding: 0,
    ...over,
  };
}

function assertUnit() {
  assert.equal(validatePurchaseCreditNoteInput(baseNote()), null);
  assert.equal(stampRequiresDueDate("MANUAL"), true);
  assert.equal(stampRequiresDueDate("VIRTUAL"), true);
  assert.equal(stampRequiresDueDate("ELECTRONICO"), false);
  assert.equal(stampRequiresDueDate("ELECTRONICO_NO_VERIFICADO"), false);
  assert.match(
    String(validatePurchaseCreditNoteInput(baseNote({ dueDate: null }))),
    /vencimiento del timbrado/,
  );
  assert.match(
    String(
      validatePurchaseCreditNoteInput(
        baseNote({ stampType: "VIRTUAL", dueDate: "" }),
      ),
    ),
    /vencimiento del timbrado/,
  );
  assert.equal(
    validatePurchaseCreditNoteInput(
      baseNote({
        stampType: "ELECTRONICO",
        dueDate: null,
        cdc: "1".repeat(44),
      }),
    ),
    null,
  );
  assert.equal(
    validatePurchaseCreditNoteInput(
      baseNote({
        stampType: "ELECTRONICO_NO_VERIFICADO",
        dueDate: null,
        cash: false,
        installments: null,
      }),
    ),
    null,
  );
  assert.equal(
    validatePurchaseCreditNoteInput(
      baseNote({ stampType: "VIRTUAL", dueDate: "2026-05-01" }),
    ),
    null,
  );
  assert.match(
    String(validatePurchaseCreditNoteInput(baseNote({ relatedVoucherId: "" }))),
    /factura de compra/,
  );
  assert.equal(
    validatePurchaseCreditNoteInput(baseNote({ creditNoteType: "DEVOLUCION" })),
    null,
  );
  assert.match(
    String(validatePurchaseCreditNoteInput(baseNote({ creditNoteType: "OTRO" }))),
    /causa de la nota de crédito/,
  );
  assert.match(
    String(
      validatePurchaseCreditNoteInput(baseNote({ creditNoteType: "BONIFICACION" })),
    ),
    /causa de la nota de crédito/,
  );
  assert.equal(
    validatePurchaseCreditNoteInput(baseNote({ creditNoteType: "DESCUENTO" })),
    null,
  );
  assert.equal(
    creditNoteExchangeDifference({
      total: 100,
      noteRate: 7500,
      invoiceRate: 7000,
      currency: "USD",
    }),
    50000,
  );
  assert.equal(
    creditNoteExchangeDifference({
      total: 550000,
      noteRate: 1,
      invoiceRate: 1,
      currency: "PYG",
    }),
    0,
  );
  assert.match(
    String(validatePurchaseCreditNoteInput(baseNote({ partyId: "" }))),
    /proveedor/,
  );
  assert.match(
    String(validatePurchaseCreditNoteInput(baseNote({ number: "abc" }))),
    /nota de crédito/,
  );
  assert.match(
    String(
      validatePurchaseCreditNoteInput(
        baseNote({ base10: 0, vat10: 0, base5: 0, vat5: 0, exempt: 0 }),
      ),
    ),
    /mayor a cero/,
  );
  assert.match(
    String(
      validatePurchaseCreditNoteInput(
        baseNote({ cash: false, dueDate: null, installments: 1 }),
      ),
    ),
    /vencimiento/,
  );
  assert.match(
    String(validatePurchaseCreditNoteInput(baseNote({ stampType: "ELECTRONICO", cdc: "1" }))),
    /CDC/,
  );
  assert.match(
    String(
      validatePurchaseCreditNoteInput(
        baseNote({
          form120: "DISCRIMINADO",
          annexF120: [{ concept: "Item", base10: 1, base5: 0, exempt: 0 }],
        }),
      ),
    ),
    /Anexo F120/,
  );

  const amounts = derivePurchaseAmounts({
    base10: 110000,
    base5: 0,
    exempt: 0,
    rounding: 0,
  });
  const built = buildPurchaseCreditNoteJournalLines({
    partyId: "p1",
    amounts,
    presets: [
      { role: "GRAVADAS_10", accountId: "a-g10" },
      { role: "IVA_10", accountId: "a-iva10" },
      { role: "CONTRAPARTIDA", accountId: "a-c" },
    ],
  });
  assert.ok(!("error" in built));
  if (!("error" in built)) {
    const debit = built.lines.reduce((s, l) => s + l.debit, 0);
    const credit = built.lines.reduce((s, l) => s + l.credit, 0);
    assert.equal(debit, credit);
    assert.equal(debit, 110000);
    assert.equal(built.lines.find((l) => l.memo === "GRAVADAS_10")?.credit, 100000);
    assert.equal(built.lines.find((l) => l.memo === "IVA_10")?.credit, 10000);
    assert.equal(built.lines.find((l) => l.memo === "CONTRAPARTIDA")?.debit, 110000);
  }

  const invoice = {
    base10: 100000,
    vat10: 10000,
    base5: 0,
    vat5: 0,
    exempt: 0,
    total: 110000,
  };
  assert.match(
    String(
      creditNoteExceedsInvoice({
        invoice,
        previous: [],
        current: {
          base10: 10000,
          vat10: 1000,
          base5: 5000,
          vat5: 250,
          exempt: 0,
          total: 16250,
        },
      }),
    ),
    /no tiene Grav\. 5%/,
  );
  assert.match(
    String(
      creditNoteExceedsInvoice({
        invoice,
        previous: [],
        current: {
          base10: 120000,
          vat10: 12000,
          base5: 0,
          vat5: 0,
          exempt: 0,
          total: 132000,
        },
      }),
    ),
    /no puede superar el importe de la factura/,
  );
  assert.equal(
    creditNoteExceedsInvoice({
      invoice,
      previous: [],
      current: {
        base10: 50000,
        vat10: 5000,
        base5: 0,
        vat5: 0,
        exempt: 0,
        total: 55000,
      },
    }),
    null,
  );
  assert.equal(
    creditNoteExceedsInvoice({
      invoice,
      previous: [],
      current: { base10: 50000, vat10: 5000, base5: 0, vat5: 0, exempt: 0, total: 55000 },
    }),
    null,
  );
  assert.match(
    String(
      creditNoteExceedsInvoice({
        invoice,
        previous: [
          { base10: 50000, vat10: 5000, base5: 0, vat5: 0, exempt: 0, total: 55000 },
        ],
        current: { base10: 60000, vat10: 6000, base5: 0, vat5: 0, exempt: 0, total: 66000 },
      }),
    ),
    /saldo/,
  );

  const invoiceLines = [
    {
      accountId: "merc",
      partyId: null,
      debit: 100000,
      credit: 0,
      memo: "GRAVADAS_10",
      accountName: "MERCADERÍAS GRAVADAS",
    },
    {
      accountId: "iva",
      partyId: null,
      debit: 10000,
      credit: 0,
      memo: "IVA_10",
      accountName: "IVA CRÉDITO 10%",
    },
    {
      accountId: "prov",
      partyId: "p1",
      debit: 0,
      credit: 110000,
      memo: "CONTRAPARTIDA",
      accountName: "PROVEEDORES LOCALES",
    },
  ];
  const returned = buildReturnCreditNoteJournalLines({
    invoiceLines,
    partyId: "p1",
    amounts: {
      base10: 50000,
      vat10: 5000,
      base5: 0,
      vat5: 0,
      exempt: 0,
      rounding: 0,
    },
  });
  assert.ok(!("error" in returned));
  if (!("error" in returned)) {
    assert.equal(returned.lines.find((l) => l.accountId === "merc")?.credit, 50000);
    assert.equal(returned.lines.find((l) => l.accountId === "iva")?.credit, 5000);
    assert.equal(returned.lines.find((l) => l.accountId === "prov")?.debit, 55000);
    assert.equal(
      returned.lines.find((l) => l.accountId === "merc")?.debit,
      0,
    );
  }

  const missingGain = buildDiscountCreditNoteJournalLines({
    invoiceLines,
    partyId: "p1",
    amounts: {
      base10: 50000,
      vat10: 5000,
      base5: 0,
      vat5: 0,
      exempt: 0,
      rounding: 0,
    },
    discountAccountId: null,
  });
  assert.match(String("error" in missingGain ? missingGain.error : ""), /Empresa/);

  const discounted = buildDiscountCreditNoteJournalLines({
    invoiceLines,
    partyId: "p1",
    amounts: {
      base10: 50000,
      vat10: 5000,
      base5: 0,
      vat5: 0,
      exempt: 0,
      rounding: 0,
    },
    discountAccountId: "ganancia",
  });
  assert.ok(!("error" in discounted));
  if (!("error" in discounted)) {
    assert.equal(discounted.lines.find((l) => l.accountId === "prov")?.debit, 55000);
    assert.equal(discounted.lines.find((l) => l.accountId === "ganancia")?.credit, 50000);
    assert.equal(discounted.lines.find((l) => l.accountId === "iva")?.credit, 5000);
    assert.equal(
      discounted.lines.some((l) => l.accountId === "merc"),
      false,
    );
  }

  const foreignNote = {
    base10: 909.09,
    vat10: 90.91,
    base5: 0,
    vat5: 0,
    exempt: 0,
    rounding: 0,
  };
  const lossAmounts = purchaseCreditNoteAmountsInGuaranies(foreignNote, 6300);
  assert.equal(lossAmounts.vat10, 572727);
  assert.equal(lossAmounts.base10, 5727273);
  const lossBuilt = buildReturnCreditNoteJournalLines({
    invoiceLines,
    partyId: "p1",
    amounts: lossAmounts,
  });
  assert.ok(!("error" in lossBuilt));
  if (!("error" in lossBuilt)) {
    const loss = applyCreditNoteExchangeDifference({
      lines: lossBuilt.lines,
      invoiceTotalGs: 6200000,
      gainAccountId: "ganancia-cambio",
      lossAccountId: "perdida-cambio",
      partyId: "p1",
    });
    assert.ok(!("error" in loss));
    if (!("error" in loss)) {
      assert.equal(loss.lines.find((l) => l.accountId === "prov")?.debit, 6200000);
      assert.equal(loss.lines.find((l) => l.accountId === "perdida-cambio")?.debit, 100000);
      assert.equal(loss.lines.find((l) => l.accountId === "merc")?.credit, 5727273);
      assert.equal(loss.lines.find((l) => l.accountId === "iva")?.credit, 572727);
    }
  }

  const gainAmounts = purchaseCreditNoteAmountsInGuaranies(foreignNote, 6100);
  assert.equal(gainAmounts.vat10, 554545);
  assert.equal(gainAmounts.base10, 5545455);
  const gainBuilt = buildReturnCreditNoteJournalLines({
    invoiceLines,
    partyId: "p1",
    amounts: gainAmounts,
  });
  assert.ok(!("error" in gainBuilt));
  if (!("error" in gainBuilt)) {
    const gain = applyCreditNoteExchangeDifference({
      lines: gainBuilt.lines,
      invoiceTotalGs: 6200000,
      gainAccountId: "ganancia-cambio",
      lossAccountId: "perdida-cambio",
      partyId: "p1",
    });
    assert.ok(!("error" in gain));
    if (!("error" in gain)) {
      assert.equal(gain.lines.find((l) => l.accountId === "prov")?.debit, 6200000);
      assert.equal(gain.lines.find((l) => l.accountId === "ganancia-cambio")?.credit, 100000);
      assert.equal(gain.lines.find((l) => l.accountId === "merc")?.credit, 5545455);
      assert.equal(gain.lines.find((l) => l.accountId === "iva")?.credit, 554545);
    }
  }

  const page = readFileSync(
    join(root, "src/app/app/movimientos/nc/compras/page.tsx"),
    "utf8",
  );
  assert.ok(page.includes("RecordsChrome"));
  assert.ok(page.includes("RecordsTable"));
  assert.ok(page.includes("RecordsSearch"));
  assert.ok(page.includes('title="Notas de crédito · Compras"'));
  assert.ok(page.includes('header: "Fecha"'));
  assert.ok(page.includes('header: "Número"'));
  assert.ok(page.includes('header: "Timbrado"'));
  assert.ok(page.includes('header: "Proveedor"'));
  assert.ok(page.includes('header: "Total"'));
  assert.ok(page.includes('header: "Condición"'));
  assert.ok(!page.includes("Tipo de Doc."));
  assert.ok(!page.includes("<Label>Condición</Label>"));
  assert.ok(!page.includes("<Label>Cuota</Label>"));
  assert.ok(page.includes("stampRequiresDueDate(stampType)"));
  assert.ok(page.indexOf("<Label>Serie</Label>") < page.indexOf("<Label>Fecha</Label>"));
  assert.ok(page.indexOf("<Label>Timbrado</Label>") < page.indexOf("<Label>Vencimiento</Label>"));
  assert.ok(page.indexOf("<Label>Vencimiento</Label>") < page.indexOf("<Label>Causa N.C.</Label>"));
  assert.ok(page.includes('className="mt-1 w-24 font-mono text-[12px]"'));
  assert.ok(page.includes('className="w-40"'));
  assert.ok(page.includes('className="mt-1 w-32"'));
  assert.equal(page.split("<Label>Fecha</Label>").length - 1, 1);
  assert.ok(page.includes("appliedNoteIds"));
  assert.ok(page.includes("inv.currency === currency"));
  assert.ok(page.includes("inv.partyId === partyId"));
  assert.ok(page.includes("disabled={readOnly || !relatedVoucherId || invoiceAmount <= 0.009}"));
  assert.ok(page.includes("disabled={readOnly}\n                    value={currency}"));
  assert.ok(!page.includes("disabled\n                    value={currency}"));
  assert.ok(page.includes('header: "Estado"'));
  assert.ok(page.includes("formatInvoiceListAmount(r.total, r.currency)"));
  assert.ok(page.includes("onView"));
  assert.ok(page.includes('canDelete={(row) => row.status === "DRAFT"}'));
  assert.ok(page.includes("function PurchaseDetail") || page.includes("PurchaseDetail"));
  assert.ok(page.includes("viewMode"));
  assert.ok(page.includes("Encabezado"));
  assert.ok(page.includes('label: "Facturas"'));
  assert.ok(page.includes('label: "Asiento"'));
  assert.ok(page.includes("Anexo F120"));
  assert.ok(page.includes("Causa N.C."));
  assert.ok(page.includes("/api/purchase-credit-notes/proposal"));
  const companyPage = readFileSync(
    join(root, "src/app/app/empresas/page.tsx"),
    "utf8",
  );
  assert.ok(companyPage.includes("Cuenta descuento N.C. compras"));
  assert.ok(companyPage.includes("DESCUENTOS OBTENIDOS"));
  assert.equal(DEFAULT_PURCHASE_CREDIT_DISCOUNT_CODE, "08.03");
  assert.equal(DEFAULT_PURCHASE_CREDIT_DISCOUNT_NAME, "DESCUENTOS OBTENIDOS");
  const companiesRoute = readFileSync(
    join(root, "src/app/api/companies/route.ts"),
    "utf8",
  );
  assert.ok(companiesRoute.includes("assignDefaultPurchaseCreditDiscountAccount"));
  assert.ok(
    companiesRoute.indexOf("importMasterPlan") <
      companiesRoute.indexOf("assignDefaultPurchaseCreditDiscountAccount"),
  );
  assert.ok(page.includes("PURCHASE_CREDIT_NOTE_TYPES"));
  assert.ok(!page.includes("Tipo de N.C."));
  const causes = readFileSync(
    join(root, "src/lib/purchase-credit-notes.ts"),
    "utf8",
  );
  assert.ok(causes.includes('label: "Devolución"'));
  assert.ok(causes.includes('label: "Descuento"'));
  assert.ok(!causes.includes("Bonificación"));
  assert.ok(!causes.includes("Ajuste de precio"));
  assert.ok(page.includes("Nro. de N.C."));
  assert.ok(page.includes("Vencimiento"));
  assert.ok(page.includes("Diferencia de Cambio"));
  assert.ok(!page.includes("Asiento Debe"));
  assert.ok(!page.includes("Asiento Haber"));
  assert.equal(page.split('label: "Asiento"').length - 1, 1);
  assert.ok(!page.includes("ComingSoonPage"));
  console.log("OK unit: nota de crédito de compras");
}

async function cleanupCompany(companyId: string) {
  const rows = await prisma.fiscalVoucher.findMany({
    where: {
      companyId,
      OR: [
        { kind: "PURCHASE_CREDIT_NOTE", number: { startsWith: "001-088-" } },
        { kind: "PURCHASE", number: { startsWith: "001-088-" } },
      ],
    },
    include: { journals: true },
  });
  const notes = rows.filter((r) => r.kind === "PURCHASE_CREDIT_NOTE");
  const purchases = rows.filter((r) => r.kind === "PURCHASE");
  for (const v of [...notes, ...purchases]) {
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

  const anon = await jsonFetch("/api/purchase-credit-notes?companyId=x");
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

  const suppliers = await prisma.party.findMany({
    where: {
      companyId: company.id,
      active: true,
      kind: { in: ["SUPPLIER", "BOTH"] },
    },
    take: 2,
  });
  assert.ok(suppliers[0], "hace falta un proveedor demo");
  const supplier = suppliers[0];
  const otherSupplier = suppliers[1] || null;

  const purchaseBody = {
    companyId: company.id,
    date: "2026-04-01",
    partyId: supplier.id,
    stampType: "MANUAL",
    documentType: "FACTURA",
    timbrado: "19253888",
    number: "1-88-1",
    form120: "DIRECTO",
    form145: "ORIGINAL",
    cash: true,
    base10: 110000,
    base5: 0,
    exempt: 22000,
    rounding: 0,
  };

  const draftPurchase = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: purchaseBody,
  });
  assert.equal(draftPurchase.res.status, 200, JSON.stringify(draftPurchase.data));
  createdIds.push(draftPurchase.data.purchase.id);

  const notePayload = (over: Record<string, unknown> = {}) => ({
    companyId: company.id,
    date: "2026-04-02",
    partyId: supplier.id,
    relatedVoucherId: draftPurchase.data.purchase.id,
    stampType: "MANUAL",
    timbrado: "19253888",
    number: "1-88-10",
    form120: "DIRECTO",
    form145: "ORIGINAL",
    cash: true,
    dueDate: "2026-04-30",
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

  const onDraft = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload(),
  });
  assert.equal(onDraft.res.status, 400);
  assert.match(String(onDraft.data.error), /contabilizada/);

  const posted = await jsonFetch(`/api/purchases/${draftPurchase.data.purchase.id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "post" },
  });
  assert.equal(posted.res.status, 200, JSON.stringify(posted.data));
  assert.equal(posted.data.purchase.status, "POSTED");

  const previousDiscountAccount = await prisma.company.findUnique({
    where: { id: company.id },
    select: { purchaseCreditDiscountAccountId: true },
  });
  await prisma.company.update({
    where: { id: company.id },
    data: { purchaseCreditDiscountAccountId: null },
  });
  const defaultGain = await prisma.account.findFirst({
    where: { companyId: company.id, code: "08.03", active: true },
  });
  assert.ok(defaultGain, "la empresa debe tener 08.03 DESCUENTOS OBTENIDOS");
  assert.equal(defaultGain!.name, "DESCUENTOS OBTENIDOS");
  await prisma.account.update({
    where: { id: defaultGain!.id },
    data: { active: false },
  });
  const discountWithoutAccount = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      number: "1-88-20",
      creditNoteType: "DESCUENTO",
      base10: 11000,
      vat10: 1000,
    }),
  });
  await prisma.account.update({
    where: { id: defaultGain!.id },
    data: { active: true },
  });
  assert.equal(discountWithoutAccount.res.status, 400);
  assert.match(String(discountWithoutAccount.data.error), /Empresa/);

  const discountWithDefault = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      number: "1-88-22",
      creditNoteType: "DESCUENTO",
      base10: 11000,
      vat10: 1000,
    }),
  });
  assert.equal(discountWithDefault.res.status, 200, JSON.stringify(discountWithDefault.data));
  const defaultDiscountLine = discountWithDefault.data.creditNote.lines.find(
    (l: { accountId: string }) => l.accountId === defaultGain!.id,
  );
  assert.ok(defaultDiscountLine?.credit > 0);
  const removedDefaultDiscount = await jsonFetch(
    `/api/purchase-credit-notes/${discountWithDefault.data.creditNote.id}`,
    { method: "DELETE", cookie: jar.header() },
  );
  assert.equal(
    removedDefaultDiscount.res.status,
    200,
    JSON.stringify(removedDefaultDiscount.data),
  );

  const gainAccount =
    (await prisma.account.findFirst({
      where: {
        companyId: company.id,
        active: true,
        type: "IMPUTABLE",
        name: { contains: "DESCUENTOS OBTENIDOS", mode: "insensitive" },
      },
    })) ||
    (await prisma.account.findFirst({
      where: {
        companyId: company.id,
        active: true,
        type: "IMPUTABLE",
        name: { contains: "DESCUENTO", mode: "insensitive" },
      },
    }));
  assert.ok(gainAccount, "hace falta una cuenta de ganancia para el descuento");

  const badAccount = await jsonFetch(`/api/companies/${company.id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { purchaseCreditDiscountAccountId: "cuenta-inexistente" },
  });
  assert.equal(badAccount.res.status, 400);

  const savedAccount = await jsonFetch(`/api/companies/${company.id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { purchaseCreditDiscountAccountId: gainAccount!.id },
  });
  assert.equal(savedAccount.res.status, 200, JSON.stringify(savedAccount.data));
  assert.equal(
    savedAccount.data.company.purchaseCreditDiscountAccountId,
    gainAccount!.id,
  );

  const discountNote = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      number: "1-88-21",
      creditNoteType: "DESCUENTO",
      base10: 10000,
      vat10: 1000,
    }),
  });
  assert.equal(discountNote.res.status, 200, JSON.stringify(discountNote.data));
  assert.equal(discountNote.data.creditNote.creditNoteType, "DESCUENTO");
  const discountLine = discountNote.data.creditNote.lines.find(
    (l: { accountId: string }) => l.accountId === gainAccount!.id,
  );
  assert.ok(discountLine?.credit > 0);
  assert.equal(discountLine?.debit, 0);
  const merchandiseIds = new Set(
    (posted.data.purchase.lines as Array<{ accountId: string; memo: string | null }>)
      .filter((l) => l.memo === "GRAVADAS_10" || l.memo === "EXENTAS")
      .map((l) => l.accountId),
  );
  assert.equal(
    discountNote.data.creditNote.lines.some(
      (l: { accountId: string }) =>
        merchandiseIds.has(l.accountId) && l.accountId !== gainAccount!.id,
    ),
    false,
  );
  const discountCounter = discountNote.data.creditNote.lines.find(
    (l: { memo: string | null }) => l.memo === "CONTRAPARTIDA",
  );
  assert.ok(discountCounter?.debit > 0);

  const proposal = await jsonFetch("/api/purchase-credit-notes/proposal", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      relatedVoucherId: draftPurchase.data.purchase.id,
      creditNoteType: "DESCUENTO",
      partyId: supplier.id,
      currency: "PYG",
      exchangeRate: 1,
      base10: 10000,
      vat10: 1000,
      base5: 0,
      vat5: 0,
      exempt: 0,
      rounding: 0,
    },
  });
  assert.equal(proposal.res.status, 200, JSON.stringify(proposal.data));
  assert.ok(
    proposal.data.lines.some(
      (l: { accountId: string; credit: number }) =>
        l.accountId === gainAccount!.id && l.credit > 0,
    ),
  );

  const removedDiscount = await jsonFetch(
    `/api/purchase-credit-notes/${discountNote.data.creditNote.id}`,
    { method: "DELETE", cookie: jar.header() },
  );
  assert.equal(removedDiscount.res.status, 200, JSON.stringify(removedDiscount.data));

  const missingInvoice = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({ relatedVoucherId: "no-existe" }),
  });
  assert.equal(missingInvoice.res.status, 400);

  const early = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({ date: "2026-03-01" }),
  });
  assert.equal(early.res.status, 400);
  assert.match(String(early.data.error), /anterior/);

  const wrongCurrency = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      number: "1-88-30",
      currency: "USD",
      exchangeRate: 7000,
      base10: 11000,
      vat10: 1000,
    }),
  });
  assert.equal(wrongCurrency.res.status, 200, JSON.stringify(wrongCurrency.data));
  assert.equal(wrongCurrency.data.creditNote.currency, "USD");
  assert.equal(wrongCurrency.data.creditNote.exchangeRate, 7000);
  const removedCurrency = await jsonFetch(
    `/api/purchase-credit-notes/${wrongCurrency.data.creditNote.id}`,
    { method: "DELETE", cookie: jar.header() },
  );
  assert.equal(removedCurrency.res.status, 200, JSON.stringify(removedCurrency.data));

  const lossAccount = await prisma.account.findFirst({
    where: { companyId: company.id, code: "13.04", active: true },
  });
  const gainFxAccount = await prisma.account.findFirst({
    where: { companyId: company.id, code: "08.05", active: true },
  });
  assert.ok(lossAccount && gainFxAccount);

  async function postedUsdInvoice(number: string) {
    const createdUsd = await jsonFetch("/api/purchases", {
      method: "POST",
      cookie: jar.header(),
      body: {
        ...purchaseBody,
        number,
        currency: "USD",
        exchangeRate: 6200,
        cash: true,
        base10: 3300,
        base5: 0,
        exempt: 0,
      },
    });
    assert.equal(createdUsd.res.status, 200, JSON.stringify(createdUsd.data));
    createdIds.push(createdUsd.data.purchase.id);
    const postedUsd = await jsonFetch(`/api/purchases/${createdUsd.data.purchase.id}`, {
      method: "POST",
      cookie: jar.header(),
      body: { action: "post" },
    });
    assert.equal(postedUsd.res.status, 200, JSON.stringify(postedUsd.data));
    return createdUsd.data.purchase.id as string;
  }

  const lossInvoiceId = await postedUsdInvoice("1-88-40");
  const lossNote = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      relatedVoucherId: lossInvoiceId,
      number: "1-88-41",
      creditNoteType: "DEVOLUCION",
      currency: "USD",
      exchangeRate: 6300,
      base10: 1000,
      vat10: undefined,
      base5: 0,
      vat5: 0,
      exempt: 0,
    }),
  });
  assert.equal(lossNote.res.status, 200, JSON.stringify(lossNote.data));
  const lossLines = lossNote.data.creditNote.lines as Array<{
    accountId: string;
    debit: number;
    credit: number;
    memo: string | null;
  }>;
  assert.equal(lossLines.find((l) => l.memo === "CONTRAPARTIDA")?.debit, 6200000);
  assert.equal(lossLines.find((l) => l.accountId === lossAccount!.id)?.debit, 100000);
  assert.equal(lossLines.find((l) => l.memo === "GRAVADAS_10")?.credit, 5727273);
  assert.equal(lossLines.find((l) => l.memo === "IVA_10")?.credit, 572727);
  assert.equal(
    lossLines.reduce((s, l) => s + l.debit, 0),
    lossLines.reduce((s, l) => s + l.credit, 0),
  );

  const gainInvoiceId = await postedUsdInvoice("1-88-42");
  const gainNote = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      relatedVoucherId: gainInvoiceId,
      number: "1-88-43",
      creditNoteType: "DEVOLUCION",
      currency: "USD",
      exchangeRate: 6100,
      base10: 1000,
      vat10: undefined,
      base5: 0,
      vat5: 0,
      exempt: 0,
    }),
  });
  assert.equal(gainNote.res.status, 200, JSON.stringify(gainNote.data));
  const gainLines = gainNote.data.creditNote.lines as Array<{
    accountId: string;
    debit: number;
    credit: number;
    memo: string | null;
  }>;
  assert.equal(gainLines.find((l) => l.memo === "CONTRAPARTIDA")?.debit, 6200000);
  assert.equal(gainLines.find((l) => l.accountId === gainFxAccount!.id)?.credit, 100000);
  assert.equal(gainLines.find((l) => l.memo === "GRAVADAS_10")?.credit, 5545455);
  assert.equal(gainLines.find((l) => l.memo === "IVA_10")?.credit, 554545);

  const discountInvoiceId = await postedUsdInvoice("1-88-44");
  const discountFx = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      relatedVoucherId: discountInvoiceId,
      number: "1-88-45",
      creditNoteType: "DESCUENTO",
      currency: "USD",
      exchangeRate: 6300,
      base10: 1000,
      vat10: undefined,
      base5: 0,
      vat5: 0,
      exempt: 0,
    }),
  });
  assert.equal(discountFx.res.status, 200, JSON.stringify(discountFx.data));
  const discountFxLines = discountFx.data.creditNote.lines as Array<{
    accountId: string;
    debit: number;
    credit: number;
    memo: string | null;
  }>;
  assert.equal(discountFxLines.find((l) => l.memo === "CONTRAPARTIDA")?.debit, 6200000);
  assert.equal(discountFxLines.find((l) => l.accountId === lossAccount!.id)?.debit, 100000);

  const missingDue = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({ number: "1-88-31", dueDate: null }),
  });
  assert.equal(missingDue.res.status, 400);
  assert.match(String(missingDue.data.error), /vencimiento del timbrado/);

  const missingVirtualDue = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({ number: "1-88-32", stampType: "VIRTUAL", dueDate: null }),
  });
  assert.equal(missingVirtualDue.res.status, 400);
  assert.match(String(missingVirtualDue.data.error), /vencimiento del timbrado/);

  const virtualNote = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      number: "1-88-33",
      stampType: "VIRTUAL",
      dueDate: "2026-05-15",
      base10: 11000,
      vat10: 1000,
    }),
  });
  assert.equal(virtualNote.res.status, 200, JSON.stringify(virtualNote.data));
  assert.equal(virtualNote.data.creditNote.dueDate, "2026-05-15");
  const removedVirtual = await jsonFetch(
    `/api/purchase-credit-notes/${virtualNote.data.creditNote.id}`,
    { method: "DELETE", cookie: jar.header() },
  );
  assert.equal(removedVirtual.res.status, 200, JSON.stringify(removedVirtual.data));

  const electronicNote = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      number: "1-88-34",
      stampType: "ELECTRONICO",
      cdc: "1".repeat(44),
      dueDate: "2026-05-20",
      base10: 11000,
      vat10: 1000,
    }),
  });
  assert.equal(electronicNote.res.status, 200, JSON.stringify(electronicNote.data));
  assert.equal(electronicNote.data.creditNote.dueDate, null);
  const removedElectronic = await jsonFetch(
    `/api/purchase-credit-notes/${electronicNote.data.creditNote.id}`,
    { method: "DELETE", cookie: jar.header() },
  );
  assert.equal(removedElectronic.res.status, 200, JSON.stringify(removedElectronic.data));

  if (otherSupplier) {
    const wrongParty = await jsonFetch("/api/purchase-credit-notes", {
      method: "POST",
      cookie: jar.header(),
      body: notePayload({ partyId: otherSupplier.id }),
    });
    assert.equal(wrongParty.res.status, 400);
    assert.match(String(wrongParty.data.error), /proveedor/);
  }

  const tooMuch = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({ base10: 200000, vat10: 20000 }),
  });
  assert.equal(tooMuch.res.status, 400);
  assert.match(String(tooMuch.data.error), /superar|saldo/);

  const missingBucket = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      number: "1-88-35",
      base10: 0,
      vat10: 0,
      base5: 10000,
      vat5: 500,
      exempt: 0,
    }),
  });
  assert.equal(missingBucket.res.status, 400);
  assert.match(String(missingBucket.data.error), /no tiene Grav\. 5%/);

  const created = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload(),
  });
  assert.equal(created.res.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.creditNote.status, "DRAFT");
  assert.equal(created.data.creditNote.number, "001-088-0000010");
  assert.equal(created.data.creditNote.documentType, "NOTA_CREDITO");
  assert.equal(created.data.creditNote.creditNoteType, "DEVOLUCION");
  assert.equal(created.data.creditNote.relatedInvoice.base10, 100000);
  assert.equal(created.data.creditNote.relatedVoucherId, draftPurchase.data.purchase.id);
  assert.equal(created.data.creditNote.base10, 55000);
  assert.equal(created.data.creditNote.vat10, 5000);
  assert.equal(created.data.creditNote.total, 60000);
  assert.ok(created.data.creditNote.lines.length >= 2);
  const counter = created.data.creditNote.lines.find(
    (l: { memo: string | null }) => l.memo === "CONTRAPARTIDA",
  );
  assert.ok(counter?.debit > 0);
  assert.equal(counter?.credit, 0);
  const grav = created.data.creditNote.lines.find(
    (l: { memo: string | null }) => l.memo === "GRAVADAS_10",
  );
  assert.ok(grav?.credit > 0);
  const purchaseMerc = (
    posted.data.purchase.lines as Array<{ accountId: string; memo: string | null }>
  ).find((l) => l.memo === "GRAVADAS_10");
  assert.equal(grav?.accountId, purchaseMerc?.accountId);

  const listed = await jsonFetch(
    `/api/purchase-credit-notes?companyId=${company.id}`,
    { cookie: jar.header() },
  );
  assert.equal(listed.res.status, 200);
  assert.ok(
    listed.data.creditNotes.some((r: { id: string }) => r.id === created.data.creditNote.id),
  );

  const fetched = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    { cookie: jar.header() },
  );
  assert.equal(fetched.res.status, 200);
  assert.equal(fetched.data.creditNote.relatedInvoice.number, "001-088-0000001");

  const duplicateOnApplied = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({ exempt: 1000, base10: 0, vat10: 0 }),
  });
  assert.equal(duplicateOnApplied.res.status, 400);
  assert.match(
    String(duplicateOnApplied.data.error),
    /ya fue aplicada a otra nota de crédito/,
  );

  const otherPurchase = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: { ...purchaseBody, number: "1-88-2" },
  });
  assert.equal(otherPurchase.res.status, 200, JSON.stringify(otherPurchase.data));
  const otherPosted = await jsonFetch(
    `/api/purchases/${otherPurchase.data.purchase.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "post" },
    },
  );
  assert.equal(otherPosted.res.status, 200, JSON.stringify(otherPosted.data));
  const duplicate = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      relatedVoucherId: otherPurchase.data.purchase.id,
      exempt: 1000,
      base10: 0,
      vat10: 0,
    }),
  });
  assert.equal(duplicate.res.status, 409, JSON.stringify(duplicate.data));

  const edited = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "PATCH",
      cookie: jar.header(),
      body: {
        base10: 22000,
        vat10: 2000,
        exempt: 0,
        observation: "ajuste parcial",
      },
    },
  );
  assert.equal(edited.res.status, 200, JSON.stringify(edited.data));
  assert.equal(edited.data.creditNote.total, 24000);
  assert.equal(edited.data.creditNote.observation, "ajuste parcial");
  assert.equal(edited.data.creditNote.creditNoteType, "DEVOLUCION");

  const editedCurrency = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "PATCH",
      cookie: jar.header(),
      body: { currency: "USD", exchangeRate: 7100 },
    },
  );
  assert.equal(editedCurrency.res.status, 200, JSON.stringify(editedCurrency.data));
  assert.equal(editedCurrency.data.creditNote.currency, "USD");
  assert.equal(editedCurrency.data.creditNote.exchangeRate, 7100);

  const restoredCurrency = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "PATCH",
      cookie: jar.header(),
      body: { currency: "PYG", exchangeRate: 1 },
    },
  );
  assert.equal(restoredCurrency.res.status, 200, JSON.stringify(restoredCurrency.data));
  assert.equal(restoredCurrency.data.creditNote.currency, "PYG");

  const typed = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "PATCH",
      cookie: jar.header(),
      body: { creditNoteType: "DESCUENTO", dueDate: "2026-04-30" },
    },
  );
  assert.equal(typed.res.status, 200, JSON.stringify(typed.data));
  assert.equal(typed.data.creditNote.creditNoteType, "DESCUENTO");
  assert.equal(typed.data.creditNote.dueDate, "2026-04-30");
  assert.equal(typed.data.creditNote.total, 24000);

  const badType = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({ number: "1-88-19", creditNoteType: "OTRO" }),
  });
  assert.equal(badType.res.status, 400);

  const rejectedCause = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({ number: "1-88-18", creditNoteType: "BONIFICACION" }),
  });
  assert.equal(rejectedCause.res.status, 400);

  const second = await jsonFetch("/api/purchase-credit-notes", {
    method: "POST",
    cookie: jar.header(),
    body: notePayload({
      number: "1-88-11",
      base10: 40000,
      vat10: 4000,
      exempt: 0,
    }),
  });
  assert.equal(second.res.status, 400, JSON.stringify(second.data));
  assert.match(String(second.data.error), /ya fue aplicada a otra nota de crédito/);

  const listedApplied = await jsonFetch(
    `/api/purchase-credit-notes?companyId=${company.id}&invoicesFor=${supplier.id}`,
    { cookie: jar.header() },
  );
  assert.equal(listedApplied.res.status, 200);
  const appliedInvoice = listedApplied.data.invoices.find(
    (r: { id: string }) => r.id === draftPurchase.data.purchase.id,
  );
  assert.ok(appliedInvoice?.appliedNoteIds?.includes(created.data.creditNote.id));

  const voidDraft = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "void" },
    },
  );
  assert.equal(voidDraft.res.status, 400);
  assert.match(String(voidDraft.data.error), /aprobado|contabiliz/i);

  const postedNote = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "post" },
    },
  );
  assert.equal(postedNote.res.status, 200, JSON.stringify(postedNote.data));
  assert.equal(postedNote.data.creditNote.status, "POSTED");
  assert.ok(postedNote.data.creditNote.journalNumber);

  const editPosted = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "PATCH",
      cookie: jar.header(),
      body: { observation: "no" },
    },
  );
  assert.equal(editPosted.res.status, 400);

  const deletePosted = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    { method: "DELETE", cookie: jar.header() },
  );
  assert.equal(deletePosted.res.status, 400);

  const blockUnpost = await jsonFetch(
    `/api/purchases/${draftPurchase.data.purchase.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "unpost" },
    },
  );
  assert.equal(blockUnpost.res.status, 400);
  assert.match(String(blockUnpost.data.error), /notas de crédito/);

  const blockVoidPurchase = await jsonFetch(
    `/api/purchases/${draftPurchase.data.purchase.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "void" },
    },
  );
  assert.equal(blockVoidPurchase.res.status, 400);
  assert.match(String(blockVoidPurchase.data.error), /notas de crédito/);

  const unposted = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "unpost" },
    },
  );
  assert.equal(unposted.res.status, 200, JSON.stringify(unposted.data));
  assert.equal(unposted.data.creditNote.status, "DRAFT");

  const reposted = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "post" },
    },
  );
  assert.equal(reposted.res.status, 200, JSON.stringify(reposted.data));

  const voided = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "void" },
    },
  );
  assert.equal(voided.res.status, 200, JSON.stringify(voided.data));
  assert.equal(voided.data.creditNote.status, "VOID");

  const voidAgain = await jsonFetch(
    `/api/purchase-credit-notes/${created.data.creditNote.id}`,
    {
      method: "POST",
      cookie: jar.header(),
      body: { action: "void" },
    },
  );
  assert.equal(voidAgain.res.status, 400);

  const invoices = await jsonFetch(
    `/api/purchase-credit-notes?companyId=${company.id}&invoicesFor=${supplier.id}`,
    { cookie: jar.header() },
  );
  assert.equal(invoices.res.status, 200);
  const invoice = invoices.data.invoices.find(
    (r: { id: string }) => r.id === draftPurchase.data.purchase.id,
  );
  assert.ok(invoice, "la factura vuelve a tener saldo cuando las notas se anulan o eliminan");
  assert.equal(invoice.remaining, 132000);

  const missing = await jsonFetch("/api/purchase-credit-notes/no-existe", {
    cookie: jar.header(),
  });
  assert.equal(missing.res.status, 404);

  const scratch = await prisma.company.create({
    data: {
      subscriptionId: company.subscriptionId,
      legalName: "Empresa descuento NC",
      ruc: "80077777-1",
    },
  });
  try {
    await importMasterPlan(scratch.id);
    const assigned = await assignDefaultPurchaseCreditDiscountAccount(
      prisma,
      scratch.id,
    );
    assert.equal(assigned?.code, "08.03");
    assert.equal(assigned?.name, "DESCUENTOS OBTENIDOS");
    const stored = await prisma.company.findUnique({
      where: { id: scratch.id },
      select: { purchaseCreditDiscountAccountId: true },
    });
    assert.equal(stored?.purchaseCreditDiscountAccountId, assigned?.id);
  } finally {
    await prisma.company.delete({ where: { id: scratch.id } });
  }

  await prisma.company.update({
    where: { id: company.id },
    data: { purchaseCreditDiscountAccountId: null },
  });
  const opened = await jsonFetch(`/api/companies/${company.id}`, {
    cookie: jar.header(),
  });
  assert.equal(opened.res.status, 200, JSON.stringify(opened.data));
  assert.equal(opened.data.company.purchaseCreditDiscountAccount?.code, "08.03");
  assert.equal(
    opened.data.company.purchaseCreditDiscountAccount?.name,
    "DESCUENTOS OBTENIDOS",
  );

  await cleanupCompany(company.id);
  await prisma.company.update({
    where: { id: company.id },
    data: {
      purchaseCreditDiscountAccountId:
        previousDiscountAccount?.purchaseCreditDiscountAccountId || null,
    },
  });
  console.log("OK HTTP: notas de crédito de compras");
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
