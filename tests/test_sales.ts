/**
 * Facturas · Ventas: validación, wiring UI y API HTTP (borrador / contabilizar / anular).
 * Asiento propuesto desde presets de Empresa (SALE_CASH / SALE_CREDIT).
 * Uso: npx tsx --env-file=.env tests/test_sales.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  ANNUL_ONLY_APPROVED_MSG,
  buildSaleJournalLines,
  deriveSaleAmounts,
  normalizeInvoiceNumber,
  saleAmountsInGuaranies,
  saleMode,
  saleTotal,
  splitInclusiveVat,
  validateCdc,
  validateSaleInput,
  validateTimbrado,
  SALE_STAMP_TYPES,
} from "../src/lib/sales";
import {
  resolveSalePresetTemplates,
  salePresetsForMode,
} from "../src/lib/company-presets";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const prisma = new PrismaClient();
const root = process.cwd();

const CDC44 = "01800123456013001001000012320260310123456789";

function baseInput(over: Record<string, unknown> = {}) {
  return {
    date: "2026-03-01",
    partyId: "p1",
    stampType: "MANUAL",
    saleType: "BIENES_SERVICIOS",
    timbrado: "12345678",
    number: "001-001-0000001",
    currency: "PYG",
    exchangeRate: 1,
    form145: "ORIGINAL",
    cash: true,
    base10: 1000,
    vat10: 100,
    base5: 0,
    vat5: 0,
    exempt: 0,
    rounding: 0,
    merchandiseCost: 0,
    ...over,
  };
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

function assertUnit() {
  assert.equal(normalizeInvoiceNumber("1-1-123"), "001-001-0000123");
  assert.equal(validateTimbrado("12345678"), null);
  assert.equal(validateCdc(CDC44), null);
  assert.equal(saleMode(true), "SALE_CASH");
  assert.equal(saleMode(false), "SALE_CREDIT");

  assert.deepEqual(splitInclusiveVat(1100000, 10), {
    base: 1000000,
    vat: 100000,
  });

  const fromUi = deriveSaleAmounts({
    base10: 1100000,
    base5: 500000,
    exempt: 50000,
    rounding: 0,
  });
  assert.equal(fromUi.base10, 1000000);
  assert.equal(fromUi.vat10, 100000);
  assert.equal(fromUi.base5, 476190);
  assert.equal(fromUi.vat5, 23810);
  assert.equal(saleTotal(fromUi), 1650000);

  const built = buildSaleJournalLines({
    partyId: "cli-1",
    amounts: fromUi,
    presets: [
      { role: "IVA_10", accountId: "a-iva10" },
      { role: "IVA_5", accountId: "a-iva5" },
      { role: "GRAVADAS_10", accountId: "a-g10" },
      { role: "GRAVADAS_5", accountId: "a-g5" },
      { role: "EXENTAS", accountId: "a-ex" },
      {
        role: "CONTRAPARTIDA",
        accountId: "a-c",
        account: { requiresAuxiliary: true },
      },
    ],
  });
  assert.ok(!("error" in built));
  if (!("error" in built)) {
    assert.equal(built.lines.length, 6);
    const debit = built.lines.reduce((s, l) => s + l.debit, 0);
    const credit = built.lines.reduce((s, l) => s + l.credit, 0);
    assert.equal(debit, credit);
    assert.equal(debit, 1650000);
    const contraparta = built.lines.find((l) => l.memo === "CONTRAPARTIDA");
    const iva10 = built.lines.find((l) => l.memo === "IVA_10");
    const grav10 = built.lines.find((l) => l.memo === "GRAVADAS_10");
    assert.equal(contraparta?.debit, 1650000);
    assert.equal(contraparta?.partyId, "cli-1");
    assert.equal(iva10?.credit, 100000);
    assert.equal(grav10?.credit, 1000000);
  }

  const missingCounter = buildSaleJournalLines({
    partyId: "cli-1",
    amounts: { base10: 100, vat10: 0, base5: 0, vat5: 0, exempt: 0 },
    presets: [{ role: "GRAVADAS_10", accountId: "a" }],
  });
  assert.ok("error" in missingCounter);
  if ("error" in missingCounter) {
    assert.match(missingCounter.error, /contrapartida/i);
  }

  const withRounding = buildSaleJournalLines({
    partyId: "cli-1",
    amounts: {
      base10: 100000,
      vat10: 10000,
      base5: 0,
      vat5: 0,
      exempt: 0,
      rounding: 50,
    },
    presets: [
      {
        role: "IVA_10",
        accountId: "a-iva10",
        account: { requiresAuxiliary: false },
      },
      {
        role: "GRAVADAS_10",
        accountId: "a-g10",
        account: { requiresAuxiliary: false },
      },
      {
        role: "EXENTAS",
        accountId: "a-ex",
        account: { requiresAuxiliary: false },
      },
      {
        role: "CONTRAPARTIDA",
        accountId: "a-c",
        account: { requiresAuxiliary: true },
      },
    ],
  });
  assert.ok(!("error" in withRounding));
  if (!("error" in withRounding)) {
    const debit = withRounding.lines.reduce((s, l) => s + l.debit, 0);
    const credit = withRounding.lines.reduce((s, l) => s + l.credit, 0);
    assert.equal(debit, credit);
    assert.equal(debit, 110050);
    const contraparta = withRounding.lines.find(
      (l) => l.memo === "CONTRAPARTIDA",
    );
    assert.equal(contraparta?.debit, 110050);
    const roundLine = withRounding.lines.find((l) => l.memo === "REDONDEO");
    assert.equal(roundLine?.credit, 50);
  }

  const accounts = [
    { id: "1", code: "01.01.01.02.01", name: "Caja" },
    { id: "2", code: "01.01.03.01", name: "Deudores" },
    { id: "3", code: "02.01.03.01.02.01", name: "IVA 10" },
    { id: "4", code: "02.01.03.01.02.02", name: "IVA 5" },
    { id: "5", code: "04.01.01.01", name: "Grav 10" },
    { id: "6", code: "04.01.01.02", name: "Grav 5" },
    { id: "7", code: "04.01.02", name: "Exentas" },
  ];
  const cashPresets = salePresetsForMode(
    resolveSalePresetTemplates(accounts),
    "SALE_CASH",
  );
  const creditPresets = salePresetsForMode(
    resolveSalePresetTemplates(accounts),
    "SALE_CREDIT",
  );
  assert.ok(cashPresets.some((p) => p.role === "CONTRAPARTIDA" && p.accountId));
  assert.ok(
    creditPresets.some((p) => p.role === "CONTRAPARTIDA" && p.accountId),
  );
  assert.equal(
    cashPresets.find((p) => p.role === "CONTRAPARTIDA")?.accountId,
    "1",
  );
  assert.equal(
    creditPresets.find((p) => p.role === "CONTRAPARTIDA")?.accountId,
    "2",
  );

  assert.deepEqual(
    SALE_STAMP_TYPES.map((t) => t.code),
    ["ELECTRONICO", "MANUAL", "VIRTUAL"],
  );
  assert.ok(
    !SALE_STAMP_TYPES.some((t) => t.code === "ELECTRONICO_NO_VERIFICADO"),
  );
  assert.match(
    String(validateSaleInput(baseInput({ stampType: "ELECTRONICO_NO_VERIFICADO" }))),
    /tipo de timbrado/i,
  );
  assert.equal(validateSaleInput(baseInput()), null);
  assert.equal(
    validateSaleInput(
      baseInput({
        cash: false,
        dueDate: "2026-03-30",
        installments: 1,
      }),
    ),
    null,
  );
  assert.match(
    String(validateSaleInput(baseInput({ cash: false, installments: 1 }))),
    /vencimiento/i,
  );
  assert.equal(
    validateSaleInput(baseInput({ cash: false, dueDate: "2026-03-30" })),
    null,
  );
  assert.match(
    String(
      validateSaleInput(
        baseInput({ cash: false, dueDate: "2026-03-30", installments: 0 }),
      ),
    ),
    /cuotas/i,
  );
  assert.equal(
    validateSaleInput(baseInput({ cash: true, dueDate: null })),
    null,
  );
  assert.match(
    String(validateSaleInput(baseInput({ number: "mal" }))),
    /EEE-PPP/,
  );
  assert.match(
    String(validateSaleInput(baseInput({ saleType: "OTRO" }))),
    /tipo de venta/i,
  );
  assert.match(
    String(
      validateSaleInput(
        baseInput({
          stampType: "ELECTRONICO",
          cdc: null,
        }),
      ),
    ),
    /CDC/,
  );
  assert.match(
    String(validateSaleInput(baseInput({ merchandiseCost: -1 }))),
    /costo/i,
  );
  const pygSame = saleAmountsInGuaranies(
    { base10: 1000, vat10: 100, base5: 0, vat5: 0, exempt: 0, rounding: 0 },
    "PYG",
    6267.43,
  );
  assert.equal(pygSame.base10, 1000);
  assert.equal(pygSame.vat10, 100);

  const usd = saleAmountsInGuaranies(
    { base10: 3000, vat10: 300, base5: 0, vat5: 0, exempt: 10, rounding: 0 },
    "USD",
    6267.43,
  );
  assert.equal(usd.base10, Math.round(3000 * 6267.43));
  assert.equal(usd.vat10, Math.round(300 * 6267.43));
  assert.equal(usd.exempt, Math.round(10 * 6267.43));

  const usdJournal = buildSaleJournalLines({
    partyId: "cli-1",
    amounts: usd,
    presets: [
      { role: "IVA_10", accountId: "a-iva10" },
      { role: "GRAVADAS_10", accountId: "a-g10" },
      { role: "EXENTAS", accountId: "a-ex" },
      {
        role: "CONTRAPARTIDA",
        accountId: "a-c",
        account: { requiresAuxiliary: true },
      },
    ],
  });
  assert.ok(!("error" in usdJournal), JSON.stringify(usdJournal));
  if (!("error" in usdJournal)) {
    const debit = usdJournal.lines.reduce((s, l) => s + l.debit, 0);
    const credit = usdJournal.lines.reduce((s, l) => s + l.credit, 0);
    assert.equal(debit, credit);
    assert.equal(
      usdJournal.lines.find((l) => l.memo === "GRAVADAS_10")?.credit,
      Math.round(3000 * 6267.43),
    );
    assert.equal(
      usdJournal.lines.find((l) => l.memo === "IVA_10")?.credit,
      Math.round(300 * 6267.43),
    );
    assert.ok(usdJournal.lines.every((l) => Number.isInteger(l.debit) && Number.isInteger(l.credit)));
  }

  const customRate = saleAmountsInGuaranies(
    { base10: 100, vat10: 10, base5: 0, vat5: 0, exempt: 0, rounding: 0 },
    "USD",
    6500.5,
  );
  assert.equal(customRate.base10, Math.round(100 * 6500.5));
  assert.notEqual(customRate.base10, Math.round(100 * 6267.43));

  assert.ok(ANNUL_ONLY_APPROVED_MSG.includes("aprobado"));
  console.log("OK unit: IVA, asiento Empresa SALE_CASH/SALE_CREDIT, validación");
}

function assertUiWiring() {
  const page = readFileSync(
    join(root, "src/app/app/movimientos/facturas/ventas/page.tsx"),
    "utf8",
  );
  assert.ok(!page.includes("ComingSoonPage"));
  assert.ok(page.includes("useLaunchModule"));
  assert.ok(page.includes("RecordsChrome"));
  assert.ok(page.includes("Encabezado"));
  assert.ok(page.includes('label: "Asiento"'));
  assert.ok(!page.includes("Asiento Debe"));
  assert.ok(!page.includes("Asiento Haber"));
  assert.ok(!page.includes("Anexo F120"));
  assert.ok(!page.includes("Formulario 120"));
  assert.ok(page.includes("Formulario 145"));
  assert.ok(page.includes("Tipo de venta"));
  assert.ok(page.includes("Costo Merc."));
  assert.ok(page.includes("Cliente"));
  assert.ok(page.includes("Contabilizar"));
  assert.ok(page.includes("Descontabilizar"));
  assert.ok(page.includes("Anular"));
  assert.ok(page.includes('"unpost"'));
  assert.ok(page.includes('tabExtras={<JournalStatusChecks status={status} />}'));
  assert.ok(page.includes("/api/sales"));
  assert.ok(page.includes("/api/companies/"));
  assert.ok(page.includes("proposeAsientoFromCompany"));
  assert.ok(page.includes("buildSaleJournalLines"));
  assert.ok(page.includes("companyPresetRows"));
  assert.ok(page.includes("Regenerar desde Empresa"));
  assert.ok(page.includes("Asiento propuesto desde Empresa"));
  assert.ok(page.includes("beginEditJournalLine"));
  assert.ok(page.includes("editingLineKey"));
  assert.ok(page.includes("Editar fila"));
  assert.ok(page.includes("Pencil"));
  assert.ok(page.includes("salePresetsForMode"));
  assert.ok(page.includes("SALE_TYPES"));
  assert.ok(page.includes("merchandiseCost"));
  assert.ok(page.includes("IVA incluido") || page.includes("con IVA incluido"));
  assert.ok(!page.includes("function SaleView"), "vista usa el mismo editor con pestañas");
  assert.ok(page.includes("function SaleDetail"), "wrapper vista/edición");
  assert.ok(page.includes("viewMode"));
  assert.ok(page.includes("onRequestEdit"));
  assert.ok(page.includes('mode: "view" | "edit"') || page.includes('"view"'));
  assert.ok(
    page.includes('viewMode && status === "DRAFT"') ||
      page.includes("viewMode && status === 'DRAFT'"),
  );
  assert.ok(page.includes("SaleEditor"));
  assert.ok(
    page.includes("Siempre abre en modo vista"),
    "al abrir desde la lista la venta queda en consulta hasta Editar",
  );
  assert.ok(page.includes("AddRecordButton"));
  assert.ok(page.includes('title="Nueva persona"'));
  assert.ok(page.includes("openNewParty"));
  assert.ok(page.includes("PartyEditor"));
  assert.ok(page.includes('defaultKind="CUSTOMER"'));
  assert.ok(page.includes("persona-nueva-desde-venta"));
  assert.ok(page.includes("setPartyDoc(saved.document)"));
  assert.ok(page.includes("useInvoiceExchangeRate"));
  assert.ok(page.includes('kind: "SALE"'));
  assert.ok(page.includes("saleAmountsInGuaranies"));
  assert.ok(page.includes("setExchangeRate(e.target.value)"));
  assert.ok(page.includes("setRateTouched(true)"));
  assert.ok(page.includes("skipLookup: rateTouched || keepSavedRate"));
  assert.ok(
    page.includes('(initial?.currency || "PYG") === "PYG"'),
    "al abrir una venta en otra moneda se rearma el asiento en guaraníes",
  );
  const hookSrc = readFileSync(
    join(root, "src/hooks/use-invoice-exchange-rate.ts"),
    "utf8",
  );
  assert.ok(hookSrc.includes("skipLookup"));
  assert.ok(hookSrc.includes("if (readOnly || !companyId || skipLookup) return;"));
  assert.ok(page.includes("disabled={readOnly || currency === \"PYG\"}"));
  assert.ok(page.includes("exchangeRate,"));
  assert.ok(page.includes("/api/exchange-rates/lookup") || page.includes("useInvoiceExchangeRate"));
  assert.ok(page.includes("applyParty(opt)"));
  assert.ok(page.includes("forSale=1"));
  assert.ok(!page.includes("Electrónico (no verificado)"));
  assert.ok(page.includes('className="!w-40"'));
  assert.ok(!page.includes('className="!w-36"'));
  assert.ok(page.includes("SALE_STAMP_TYPES"));
  assert.ok(page.includes("formatStampChoice"));
  assert.ok(page.includes("Sin timbrados activos"));
  assert.ok(page.includes("Fecha Vencimiento"));
  assert.ok(page.includes(">Cuota<") || page.includes("Cuota"));
  assert.ok(page.includes("dueDate"));
  assert.ok(page.includes("installments"));
  const serieAt = page.indexOf(">Serie<");
  const condicionAt = page.indexOf(">Condición<");
  const fechaAt = page.indexOf(">Fecha<");
  assert.ok(serieAt > 0 && condicionAt > serieAt);
  assert.ok(fechaAt > condicionAt);
  const stampsLib = readFileSync(join(root, "src/lib/stamps.ts"), "utf8");
  assert.ok(stampsLib.includes("formatStampChoice"));
  assert.ok(stampsLib.includes("isStampActiveOn"));

  const apiList = readFileSync(join(root, "src/app/api/sales/route.ts"), "utf8");
  assert.ok(apiList.includes('kind: "SALE"'));
  assert.ok(apiList.includes("buildSaleJournalLines"));
  assert.ok(apiList.includes("resolvePresetsForCompany") || apiList.includes("presetLines"));

  const apiId = readFileSync(
    join(root, "src/app/api/sales/[id]/route.ts"),
    "utf8",
  );
  assert.ok(apiId.includes('"unpost"'));
  assert.ok(apiId.includes('"void"'));
  assert.ok(apiId.includes('"post"'));

  const salesLib = readFileSync(join(root, "src/lib/sales.ts"), "utf8");
  assert.ok(salesLib.includes("buildSaleJournalLines"));
  assert.ok(salesLib.includes("SALE_CASH"));
  assert.ok(salesLib.includes("debit: total"));

  const companyPresets = readFileSync(
    join(root, "src/lib/company-presets.ts"),
    "utf8",
  );
  assert.ok(companyPresets.includes("SALE_CASH_TEMPLATE"));
  assert.ok(companyPresets.includes("SALE_CREDIT_TEMPLATE"));

  const appShell = readFileSync(
    join(root, "src/components/summa/app-shell.tsx"),
    "utf8",
  );
  assert.ok(appShell.includes("/app/movimientos/facturas/ventas"));

  const schema = readFileSync(join(root, "prisma/schema.prisma"), "utf8");
  assert.ok(schema.includes("saleType"));
  assert.ok(schema.includes("merchandiseCost"));

  console.log("OK UI/wiring: Encabezado / Asiento + presets Empresa");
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

  const customer = await prisma.party.findFirst({
    where: {
      companyId: company.id,
      active: true,
      kind: { in: ["CUSTOMER", "BOTH"] },
    },
  });
  assert.ok(customer, "hace falta un cliente demo");

  async function ensureStamp(row: {
    number: string;
    documentTypeCode: string;
    documentTypeLabel: string;
    generationMedium: string;
    establishmentNumber: string;
    expeditionPointCode: string;
    decommissioned?: boolean;
    forInvoicing?: boolean;
    validFrom?: string;
    validTo?: string | null;
  }) {
    const key = {
      companyId: company!.id,
      number: row.number,
      documentTypeCode: row.documentTypeCode,
      establishmentNumber: row.establishmentNumber,
      expeditionPointCode: row.expeditionPointCode,
    };
    const data = {
      generationMedium: row.generationMedium,
      documentTypeLabel: row.documentTypeLabel,
      validFrom: new Date(row.validFrom || "2026-01-01"),
      validTo: row.validTo === undefined ? new Date("2027-12-31") : row.validTo ? new Date(row.validTo) : null,
      initialNumber: 1,
      finalNumber: row.generationMedium === "7" ? null : 9999999,
      decommissioned: row.decommissioned ?? false,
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
    establishmentNumber: "001",
    expeditionPointCode: "008",
  });
  await ensureStamp({
    number: "19253888",
    documentTypeCode: "60",
    documentTypeLabel: "Factura electrónica",
    generationMedium: "7",
    establishmentNumber: "001",
    expeditionPointCode: "008",
    validTo: null,
  });
  await ensureStamp({
    number: "19253888",
    documentTypeCode: "15",
    documentTypeLabel: "Factura virtual",
    generationMedium: "6",
    establishmentNumber: "001",
    expeditionPointCode: "008",
  });
  await ensureStamp({
    number: "19253887",
    documentTypeCode: "1",
    documentTypeLabel: "Factura",
    generationMedium: "3",
    establishmentNumber: "001",
    expeditionPointCode: "001",
    decommissioned: true,
  });
  await ensureStamp({
    number: "19253886",
    documentTypeCode: "1",
    documentTypeLabel: "Factura",
    generationMedium: "3",
    establishmentNumber: "001",
    expeditionPointCode: "001",
    validFrom: "2025-01-01",
    validTo: "2025-12-31",
  });

  let companyRow = await prisma.company.findUnique({
    where: { id: company.id },
    include: { presetLines: true },
  });
  if (!companyRow?.presetLines?.length) {
    const accounts = await prisma.account.findMany({
      where: { companyId: company.id, active: true },
      select: { id: true, code: true, name: true },
    });
    const resolved = resolveSalePresetTemplates(accounts).filter(
      (p) => p.accountId,
    );
    assert.ok(
      resolved.length >= 6,
      "el plan de cuentas demo debe resolver presets de venta",
    );
    await prisma.companyPresetLine.createMany({
      data: resolved.map((p) => ({
        companyId: company.id,
        mode: p.mode,
        role: p.role,
        accountId: p.accountId,
        locked: p.locked,
        sortOrder: p.sortOrder,
        sampleDebit: p.sampleDebit,
        sampleCredit: p.sampleCredit,
      })),
    });
    companyRow = await prisma.company.findUnique({
      where: { id: company.id },
      include: { presetLines: true },
    });
  }
  assert.ok(
    (companyRow?.presetLines?.length || 0) > 0,
    "la Empresa demo debe tener presets de venta",
  );

  const old = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: company.id,
      kind: "SALE",
      number: { startsWith: "001-008-" },
    },
    include: { journals: true },
  });
  for (const v of old) {
    for (const j of v.journals) {
      await prisma.journalLine.deleteMany({ where: { journalId: j.id } });
      await prisma.journalEntry.delete({ where: { id: j.id } });
    }
    await prisma.fiscalVoucher.delete({ where: { id: v.id } });
  }

  const created = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-15",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "1-8-15",
      form145: "ORIGINAL",
      cash: true,
      base10: 110000,
      base5: 0,
      exempt: 0,
      rounding: 0,
      merchandiseCost: 45000,
    },
  });
  assert.equal(created.res.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.sale.number, "001-008-0000015");
  assert.equal(created.data.sale.status, "DRAFT");
  assert.equal(created.data.sale.base10, 100000);
  assert.equal(created.data.sale.vat10, 10000);
  assert.equal(created.data.sale.total, 110000);
  assert.equal(created.data.sale.saleType, "BIENES_SERVICIOS");
  assert.equal(created.data.sale.merchandiseCost, 45000);
  assert.ok(created.data.sale.lines.length >= 2);
  const contraparta = created.data.sale.lines.find(
    (l: { debit: number; credit: number }) => l.debit > 0,
  );
  const haber = created.data.sale.lines.filter(
    (l: { credit: number }) => l.credit > 0,
  );
  assert.ok(contraparta);
  assert.ok(haber.length >= 1);
  assert.equal(
    contraparta.debit,
    haber.reduce((s: number, l: { credit: number }) => s + l.credit, 0),
  );
  assert.equal(created.data.sale.journalId, null);
  const draftVoucher = await prisma.fiscalVoucher.findUnique({
    where: { id: created.data.sale.id },
    include: { journals: true },
  });
  assert.ok(draftVoucher);
  assert.equal(draftVoucher!.journals.length, 0);
  assert.ok(Array.isArray(draftVoucher!.proposedJournal));
  assert.ok((draftVoucher!.proposedJournal as unknown[]).length >= 2);
  const id = created.data.sale.id as string;

  const electronicOk = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-15",
      partyId: customer!.id,
      stampType: "ELECTRONICO",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000099",
      cdc: CDC44,
      form145: "ORIGINAL",
      cash: true,
      base10: 11000,
      exempt: 0,
    },
  });
  assert.equal(electronicOk.res.status, 200, JSON.stringify(electronicOk.data));
  assert.equal(electronicOk.data.sale.cdc, CDC44);
  assert.equal(electronicOk.data.sale.vat10, 1000);
  assert.equal(electronicOk.data.sale.journalId, null);
  await prisma.fiscalVoucher.delete({
    where: { id: electronicOk.data.sale.id },
  });

  const voidDraft = await jsonFetch(`/api/sales/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "void" },
  });
  assert.equal(voidDraft.res.status, 400);
  assert.match(String(voidDraft.data.error), /aprobado|Contabilizalo/i);

  const unpostDraft = await jsonFetch(`/api/sales/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "unpost" },
  });
  assert.equal(unpostDraft.res.status, 400);

  const posted = await jsonFetch(`/api/sales/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "post" },
  });
  assert.equal(posted.res.status, 200, JSON.stringify(posted.data));
  assert.equal(posted.data.sale.status, "POSTED");
  assert.ok(posted.data.sale.journalId);
  assert.ok(posted.data.sale.journalNumber);
  const postedVoucher = await prisma.fiscalVoucher.findUnique({
    where: { id },
    include: { journals: true },
  });
  assert.equal(postedVoucher!.journals.length, 1);
  assert.equal(postedVoucher!.journals[0]?.status, "POSTED");
  assert.equal(postedVoucher!.proposedJournal, null);

  const patchPosted = await jsonFetch(`/api/sales/${id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { base10: 200000 },
  });
  assert.equal(patchPosted.res.status, 400);

  const unposted = await jsonFetch(`/api/sales/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "unpost" },
  });
  assert.equal(unposted.res.status, 200, JSON.stringify(unposted.data));
  assert.equal(unposted.data.sale.status, "DRAFT");
  assert.equal(unposted.data.sale.journalId, null);
  assert.ok(unposted.data.sale.lines.length >= 2);
  const unpostedVoucher = await prisma.fiscalVoucher.findUnique({
    where: { id },
    include: { journals: true },
  });
  assert.equal(unpostedVoucher!.journals.length, 0);
  assert.ok(Array.isArray(unpostedVoucher!.proposedJournal));

  const reposted = await jsonFetch(`/api/sales/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "post" },
  });
  assert.equal(reposted.res.status, 200, JSON.stringify(reposted.data));
  assert.equal(reposted.data.sale.status, "POSTED");
  assert.ok(reposted.data.sale.journalId);

  const voided = await jsonFetch(`/api/sales/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "void" },
  });
  assert.equal(voided.res.status, 200, JSON.stringify(voided.data));
  assert.equal(voided.data.sale.status, "VOID");

  const deleteVoid = await jsonFetch(`/api/sales/${id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(deleteVoid.res.status, 400);

  const draft2 = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: customer!.id,
      stampType: "VIRTUAL",
      saleType: "PRODUCTOS_AGRICOLAS",
      timbrado: "19253888",
      number: "001-008-0000016",
      form145: "ORIGINAL",
      cash: false,
      dueDate: "2026-04-16",
      base10: 55000,
      base5: 21000,
      exempt: 0,
    },
  });
  assert.equal(draft2.res.status, 200, JSON.stringify(draft2.data));
  assert.equal(draft2.data.sale.vat10, 5000);
  assert.equal(draft2.data.sale.base10, 50000);
  assert.equal(draft2.data.sale.vat5, 1000);
  assert.equal(draft2.data.sale.base5, 20000);
  assert.equal(draft2.data.sale.total, 76000);
  assert.equal(draft2.data.sale.cash, false);
  assert.equal(draft2.data.sale.saleType, "PRODUCTOS_AGRICOLAS");
  assert.equal(draft2.data.sale.dueDate, "2026-04-16");
  assert.equal(draft2.data.sale.installments, 1);
  assert.equal(created.data.sale.dueDate, null);
  assert.equal(created.data.sale.installments, null);

  const listedStamps = await jsonFetch(
    `/api/stamps?companyId=${company.id}&forSale=1`,
    { cookie: jar.header() },
  );
  assert.equal(listedStamps.res.status, 200, JSON.stringify(listedStamps.data));
  const saleStamps = listedStamps.data.stamps as Array<{
    number: string;
    establishmentNumber: string;
    expeditionPointCode: string;
    decommissioned: boolean;
    documentTypeCode: string;
  }>;
  assert.ok(
    saleStamps.some(
      (s) =>
        s.number === "19253888" &&
        s.establishmentNumber === "001" &&
        s.expeditionPointCode === "008",
    ),
  );
  assert.ok(!saleStamps.some((s) => s.number === "19253887"));
  assert.ok(saleStamps.every((s) => s.decommissioned === false));
  assert.ok(
    saleStamps.every((s) => ["1", "15", "60"].includes(s.documentTypeCode)),
  );
  const { formatStampChoice } = await import("../src/lib/stamps");
  assert.equal(
    formatStampChoice({
      number: "19253888",
      establishmentNumber: "1",
      expeditionPointCode: "1",
    }),
    "19253888 001-001",
  );

  const customerDoc = "45981237";
  const previousCustomers = await prisma.party.findMany({
    where: {
      companyId: company.id,
      OR: [
        { document: { startsWith: customerDoc } },
        { document: { startsWith: "45981238" } },
      ],
    },
  });
  for (const p of previousCustomers) {
    const used = await prisma.fiscalVoucher.findMany({
      where: { partyId: p.id },
      include: { journals: true },
    });
    for (const v of used) {
      for (const j of v.journals) {
        await prisma.journalLine.deleteMany({ where: { journalId: j.id } });
        await prisma.journalEntry.delete({ where: { id: j.id } });
      }
      await prisma.fiscalVoucher.delete({ where: { id: v.id } });
    }
    await prisma.partyPresetLine.deleteMany({ where: { partyId: p.id } });
    await prisma.party.delete({ where: { id: p.id } });
  }

  const createdCustomer = await jsonFetch("/api/parties", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      kind: "CUSTOMER",
      docType: "RUC",
      document: customerDoc,
      name: "Cliente alta desde venta",
    },
  });
  assert.equal(
    createdCustomer.res.status,
    200,
    JSON.stringify(createdCustomer.data),
  );
  assert.equal(createdCustomer.data.party.kind, "CUSTOMER");
  assert.match(String(createdCustomer.data.party.document), /^45981237-\d$/);

  const saleWithNewCustomer = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: createdCustomer.data.party.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000032",
      form145: "ORIGINAL",
      cash: true,
      base10: 11000,
    },
  });
  assert.equal(
    saleWithNewCustomer.res.status,
    200,
    JSON.stringify(saleWithNewCustomer.data),
  );
  assert.equal(
    saleWithNewCustomer.data.sale.party.document,
    createdCustomer.data.party.document,
  );
  assert.equal(
    saleWithNewCustomer.data.sale.partyId,
    createdCustomer.data.party.id,
  );
  await prisma.fiscalVoucher.delete({
    where: { id: saleWithNewCustomer.data.sale.id },
  });

  const supplierOnly = await jsonFetch("/api/parties", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      kind: "SUPPLIER",
      docType: "RUC",
      document: "45981238",
      name: "Proveedor no cliente",
    },
  });
  assert.equal(supplierOnly.res.status, 200, JSON.stringify(supplierOnly.data));
  const saleWithSupplier = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: supplierOnly.data.party.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000033",
      form145: "ORIGINAL",
      cash: true,
      base10: 11000,
    },
  });
  assert.equal(saleWithSupplier.res.status, 400);
  assert.match(String(saleWithSupplier.data.error), /cliente/i);

  const usdSale = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000041",
      form145: "ORIGINAL",
      cash: true,
      currency: "USD",
      exchangeRate: 6267.43,
      base10: 3300,
      base5: 0,
      exempt: 0,
    },
  });
  assert.equal(usdSale.res.status, 200, JSON.stringify(usdSale.data));
  assert.equal(usdSale.data.sale.currency, "USD");
  assert.equal(usdSale.data.sale.exchangeRate, 6267.43);
  assert.equal(usdSale.data.sale.base10, 3000);
  assert.equal(usdSale.data.sale.vat10, 300);
  const usdLines = usdSale.data.sale.lines as Array<{
    debit: number;
    credit: number;
    memo: string | null;
  }>;
  assert.equal(
    usdLines.find((l) => l.memo === "GRAVADAS_10")?.credit,
    Math.round(3000 * 6267.43),
  );
  assert.equal(
    usdLines.find((l) => l.memo === "IVA_10")?.credit,
    Math.round(300 * 6267.43),
  );
  const usdDebit = usdLines.reduce((s, l) => s + l.debit, 0);
  const usdCredit = usdLines.reduce((s, l) => s + l.credit, 0);
  assert.equal(usdDebit, usdCredit);
  assert.ok(usdDebit > 3300, "el asiento debe quedar en guaraníes");

  const usdWithDollarLines = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000042",
      form145: "ORIGINAL",
      cash: true,
      currency: "USD",
      exchangeRate: 6267.43,
      base10: 3000,
      vat10: 300,
      base5: 0,
      vat5: 0,
      exempt: 100,
      lines: usdSale.data.sale.lines.map(
        (l: {
          accountId: string;
          partyId: string | null;
          debit: number;
          credit: number;
          memo: string | null;
        }) => ({
          accountId: l.accountId,
          partyId: l.partyId,
          debit: l.debit > 0 ? 3300 : 0,
          credit: l.credit > 0 ? (l.memo === "IVA_10" ? 300 : 3000) : 0,
          memo: l.memo || "",
        }),
      ),
    },
  });
  assert.equal(
    usdWithDollarLines.res.status,
    200,
    JSON.stringify(usdWithDollarLines.data),
  );
  assert.equal(usdWithDollarLines.data.sale.exchangeRate, 6267.43);
  const rebuilt = usdWithDollarLines.data.sale.lines as Array<{
    debit: number;
    credit: number;
    memo: string | null;
  }>;
  assert.equal(
    rebuilt.find((l) => l.memo === "GRAVADAS_10")?.credit,
    Math.round(3000 * 6267.43),
  );
  assert.equal(
    rebuilt.find((l) => l.memo === "IVA_10")?.credit,
    Math.round(300 * 6267.43),
  );
  assert.equal(
    rebuilt.find((l) => l.memo === "EXENTAS")?.credit,
    Math.round(100 * 6267.43),
    "el exento ingresado se multiplica por la tasa",
  );
  assert.equal(
    rebuilt.reduce((s, l) => s + l.debit, 0),
    Math.round(3300 * 6267.43) + Math.round(100 * 6267.43),
    "el debe en guaraníes multiplica gravado y exento ingresados por la tasa",
  );

  const keptRate = await jsonFetch(
    `/api/sales/${usdWithDollarLines.data.sale.id}`,
    {
      method: "PATCH",
      cookie: jar.header(),
      body: {
        exchangeRate: 6267.43,
        currency: "USD",
        lines: rebuilt.map((l) => ({
          accountId: (usdWithDollarLines.data.sale.lines as Array<{ accountId: string; memo: string | null }>).find(
            (src) => src.memo === l.memo,
          )?.accountId,
          debit: l.debit,
          credit: l.credit,
          memo: l.memo || "",
        })),
      },
    },
  );
  assert.equal(keptRate.res.status, 200, JSON.stringify(keptRate.data));
  assert.equal(keptRate.data.sale.exchangeRate, 6267.43);
  assert.equal(
    (keptRate.data.sale.lines as Array<{ memo: string | null; credit: number }>).find(
      (l) => l.memo === "GRAVADAS_10",
    )?.credit,
    Math.round(3000 * 6267.43),
  );
  await prisma.fiscalVoucher.delete({
    where: { id: usdWithDollarLines.data.sale.id },
  });

  const usdCustom = await jsonFetch(`/api/sales/${usdSale.data.sale.id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { exchangeRate: 6500.5, currency: "USD" },
  });
  assert.equal(usdCustom.res.status, 200, JSON.stringify(usdCustom.data));
  assert.equal(usdCustom.data.sale.exchangeRate, 6500.5);
  const customLines = usdCustom.data.sale.lines as Array<{
    credit: number;
    memo: string | null;
  }>;
  assert.equal(
    customLines.find((l) => l.memo === "GRAVADAS_10")?.credit,
    Math.round(3000 * 6500.5),
  );
  assert.notEqual(
    customLines.find((l) => l.memo === "GRAVADAS_10")?.credit,
    Math.round(3000 * 6267.43),
  );
  await prisma.fiscalVoucher.delete({
    where: { id: usdSale.data.sale.id },
  });

  const pygJournal = await prisma.fiscalVoucher.findFirst({
    where: { companyId: company.id, kind: "SALE", number: "001-008-0000015" },
  });
  void pygJournal;

  const unverifiedType = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: customer!.id,
      stampType: "ELECTRONICO_NO_VERIFICADO",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000031",
      form145: "ORIGINAL",
      cash: true,
      base10: 11000,
    },
  });
  assert.equal(unverifiedType.res.status, 400);
  assert.match(String(unverifiedType.data.error), /inválid|tipo de timbrado/i);

  const creditMissingDue = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000018",
      form145: "ORIGINAL",
      cash: false,
      base10: 11000,
    },
  });
  assert.equal(creditMissingDue.res.status, 400);
  assert.match(String(creditMissingDue.data.error), /vencimiento/i);

  const inactiveStamp = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253887",
      number: "001-001-0000019",
      form145: "ORIGINAL",
      cash: true,
      base10: 11000,
    },
  });
  assert.equal(inactiveStamp.res.status, 400);
  assert.match(String(inactiveStamp.data.error), /timbrado activo/i);

  const expiredStamp = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253886",
      number: "001-001-0000020",
      form145: "ORIGINAL",
      cash: true,
      base10: 11000,
    },
  });
  assert.equal(expiredStamp.res.status, 400);
  assert.match(String(expiredStamp.data.error), /timbrado activo/i);

  const wrongPoint = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-001-0000021",
      form145: "ORIGINAL",
      cash: true,
      base10: 11000,
    },
  });
  assert.equal(wrongPoint.res.status, 400);

  const creditOk = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000022",
      form145: "ORIGINAL",
      cash: false,
      dueDate: "2026-05-01",
      installments: 3,
      base10: 22000,
    },
  });
  assert.equal(creditOk.res.status, 200, JSON.stringify(creditOk.data));
  assert.equal(creditOk.data.sale.dueDate, "2026-05-01");
  assert.equal(creditOk.data.sale.installments, 3);

  const creditPatchMissing = await jsonFetch(
    `/api/sales/${creditOk.data.sale.id}`,
    {
      method: "PATCH",
      cookie: jar.header(),
      body: { cash: false, dueDate: null, installments: 2 },
    },
  );
  assert.equal(creditPatchMissing.res.status, 400);

  const creditPatch = await jsonFetch(`/api/sales/${creditOk.data.sale.id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { dueDate: "2026-06-01", installments: 4 },
  });
  assert.equal(creditPatch.res.status, 200, JSON.stringify(creditPatch.data));
  assert.equal(creditPatch.data.sale.dueDate, "2026-06-01");
  assert.equal(creditPatch.data.sale.installments, 4);

  const toCash = await jsonFetch(`/api/sales/${creditOk.data.sale.id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { cash: true },
  });
  assert.equal(toCash.res.status, 200, JSON.stringify(toCash.data));
  assert.equal(toCash.data.sale.cash, true);
  assert.equal(toCash.data.sale.dueDate, null);
  assert.equal(toCash.data.sale.installments, null);
  await prisma.fiscalVoucher.delete({
    where: { id: creditOk.data.sale.id },
  });

  const del = await jsonFetch(`/api/sales/${draft2.data.sale.id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(del.res.status, 200);

  const badNumber = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: customer!.id,
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "sin-formato",
      form145: "ORIGINAL",
      cash: true,
      base10: 1000,
    },
  });
  assert.equal(badNumber.res.status, 400);

  const badCustomer = await jsonFetch("/api/sales", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: "no-existe",
      stampType: "MANUAL",
      saleType: "BIENES_SERVICIOS",
      timbrado: "19253888",
      number: "001-008-0000017",
      form145: "ORIGINAL",
      cash: true,
      base10: 1100,
    },
  });
  assert.equal(badCustomer.res.status, 400);

  console.log("OK HTTP: venta borrador, asiento Empresa, contabilizar, anular");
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
