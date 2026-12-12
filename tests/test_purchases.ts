/**
 * Facturas · Compras: validación, wiring UI y API HTTP (borrador / contabilizar / anular).
 * Uso: npx tsx --env-file=.env tests/test_purchases.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  ANNUL_ONLY_APPROVED_MSG,
  INVOICE_NUMBER_MASK,
  buildPurchaseJournalLines,
  calcVatFromInclusive,
  derivePurchaseAmounts,
  purchaseAmountsInGuaranies,
  formatInvoiceNumberTyping,
  normalizeInvoiceNumber,
  purchaseTotal,
  splitInclusiveVat,
  validateCdc,
  validatePurchaseInput,
  validateTimbrado,
} from "../src/lib/purchases";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:4310";
const prisma = new PrismaClient();
const root = process.cwd();

const CDC44 = "01800123456013001001000012320260310123456789";

function baseInput(over: Record<string, unknown> = {}) {
  return {
    date: "2026-03-01",
    partyId: "p1",
    stampType: "MANUAL",
    documentType: "FACTURA",
    timbrado: "12345678",
    number: "001-001-0000001",
    currency: "PYG",
    exchangeRate: 1,
    form120: "DIRECTO",
    form145: "ORIGINAL",
    cash: true,
    base10: 1000,
    vat10: 100,
    base5: 0,
    vat5: 0,
    exempt: 0,
    rounding: 0,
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
  assert.equal(INVOICE_NUMBER_MASK, "___-___-_______");
  assert.equal(normalizeInvoiceNumber("1-1-123"), "001-001-0000123");
  assert.equal(normalizeInvoiceNumber("1-1-56"), "001-001-0000056");
  assert.equal(normalizeInvoiceNumber("001-001-0000123"), "001-001-0000123");
  assert.equal(normalizeInvoiceNumber("abc"), null);
  assert.equal(normalizeInvoiceNumber(""), null);
  assert.equal(formatInvoiceNumberTyping("1-1-56"), "1-1-56");
  assert.equal(formatInvoiceNumberTyping("0010010000056"), "001-001-0000056");
  assert.equal(validateTimbrado("12345678"), null);
  assert.match(String(validateTimbrado("123")), /8 dígitos/);
  assert.equal(validateCdc(CDC44), null);
  assert.match(String(validateCdc("123")), /44 dígitos/);
  assert.deepEqual(splitInclusiveVat(1100000, 10), {
    base: 1000000,
    vat: 100000,
  });
  assert.equal(calcVatFromInclusive(1100000, 10), 100000);
  assert.deepEqual(splitInclusiveVat(500000, 5), {
    base: 476190,
    vat: 23810,
  });
  assert.equal(calcVatFromInclusive(500000, 5), 23810);

  const fromUi = derivePurchaseAmounts({
    base10: 1100000,
    base5: 500000,
    exempt: 50000,
    rounding: 0,
  });
  assert.equal(fromUi.base10, 1000000);
  assert.equal(fromUi.vat10, 100000);
  assert.equal(fromUi.base5, 476190);
  assert.equal(fromUi.vat5, 23810);
  assert.equal(purchaseTotal(fromUi), 1650000);

  assert.equal(
    purchaseTotal({
      base10: 1000000,
      vat10: 100000,
      base5: 0,
      vat5: 0,
      exempt: 0,
      rounding: 50,
    }),
    1100050,
  );

  const built = buildPurchaseJournalLines({
    partyId: "p1",
    amounts: fromUi,
    presets: [
      { role: "IVA_10", accountId: "a-iva10" },
      { role: "IVA_5", accountId: "a-iva5" },
      { role: "GRAVADAS_10", accountId: "a-g10" },
      { role: "GRAVADAS_5", accountId: "a-g5" },
      { role: "EXENTAS", accountId: "a-ex" },
      { role: "CONTRAPARTIDA", accountId: "a-c" },
    ],
  });
  assert.ok(!("error" in built));
  if (!("error" in built)) {
    assert.equal(built.lines.length, 6);
    const debit = built.lines.reduce((s, l) => s + l.debit, 0);
    const credit = built.lines.reduce((s, l) => s + l.credit, 0);
    assert.equal(debit, credit);
    assert.equal(credit, 1650000);
    const iva10 = built.lines.find((l) => l.memo === "IVA_10");
    const grav10 = built.lines.find((l) => l.memo === "GRAVADAS_10");
    assert.equal(iva10?.debit, 100000);
    assert.equal(grav10?.debit, 1000000);
    // Orden canónico: cada gravada seguida de su IVA (no IVA primero)
    assert.deepEqual(
      built.lines.map((l) => l.memo),
      [
        "GRAVADAS_10",
        "IVA_10",
        "GRAVADAS_5",
        "IVA_5",
        "EXENTAS",
        "CONTRAPARTIDA",
      ],
    );
  }

  const orderedByPreset = buildPurchaseJournalLines({
    partyId: "p1",
    amounts: {
      base10: 1000,
      vat10: 100,
      base5: 0,
      vat5: 0,
      exempt: 0,
    },
    presets: [
      { role: "IVA_10", accountId: "a-iva10", sortOrder: 1 },
      { role: "GRAVADAS_10", accountId: "a-g10", sortOrder: 2 },
      { role: "CONTRAPARTIDA", accountId: "a-c", sortOrder: 3 },
    ],
  });
  assert.ok(!("error" in orderedByPreset));
  if (!("error" in orderedByPreset)) {
    assert.deepEqual(
      orderedByPreset.lines.map((l) => l.memo),
      ["IVA_10", "GRAVADAS_10", "CONTRAPARTIDA"],
    );
  }

  const missingCounter = buildPurchaseJournalLines({
    partyId: "p1",
    amounts: { base10: 100, vat10: 0, base5: 0, vat5: 0, exempt: 0 },
    presets: [{ role: "GRAVADAS_10", accountId: "a" }],
  });
  assert.ok("error" in missingCounter);
  if ("error" in missingCounter) {
    assert.match(missingCounter.error, /contrapartida/i);
  }

  const withRounding = buildPurchaseJournalLines({
    partyId: "prov-1",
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
    assert.equal(credit, 110050);
    const counter = withRounding.lines.find((l) => l.memo === "CONTRAPARTIDA");
    assert.equal(counter?.partyId, "prov-1");
    assert.equal(counter?.credit, 110050);
    const roundLine = withRounding.lines.find((l) => l.memo === "REDONDEO");
    assert.equal(roundLine?.debit, 50);
  }

  assert.equal(validatePurchaseInput(baseInput()), null);
  assert.match(
    String(validatePurchaseInput(baseInput({ cash: false }))),
    /vencimiento/i,
  );
  assert.equal(
    validatePurchaseInput(
      baseInput({ cash: false, dueDate: "2026-04-01", installments: 1 }),
    ),
    null,
  );
  assert.match(
    String(
      validatePurchaseInput(
        baseInput({ cash: false, dueDate: "2026-04-01", installments: 0 }),
      ),
    ),
    /cuota/i,
  );
  assert.match(
    String(validatePurchaseInput(baseInput({ number: "mal" }))),
    /EEE-PPP/,
  );
  assert.match(
    String(
      validatePurchaseInput(
        baseInput({
          stampType: "ELECTRONICO",
          cdc: null,
        }),
      ),
    ),
    /CDC/,
  );
  assert.ok(ANNUL_ONLY_APPROVED_MSG.includes("aprobado"));

  const pygSame = purchaseAmountsInGuaranies(
    { base10: 3000, vat10: 300, base5: 0, vat5: 0, exempt: 100, rounding: 0 },
    "PYG",
    6267.43,
  );
  assert.equal(pygSame.base10, 3000);
  assert.equal(pygSame.exempt, 100);

  const usd = purchaseAmountsInGuaranies(
    { base10: 3000, vat10: 300, base5: 0, vat5: 0, exempt: 100, rounding: 0 },
    "USD",
    6267.43,
  );
  assert.equal(usd.base10, Math.round(3000 * 6267.43));
  assert.equal(usd.vat10, Math.round(300 * 6267.43));
  assert.equal(usd.exempt, Math.round(100 * 6267.43));
  const usdJournal = buildPurchaseJournalLines({
    partyId: "prov-1",
    amounts: usd,
    presets: [
      { role: "IVA_10", accountId: "a-iva10" },
      { role: "GRAVADAS_10", accountId: "a-g10" },
      { role: "EXENTAS", accountId: "a-ex" },
      { role: "CONTRAPARTIDA", accountId: "a-c" },
    ],
  });
  assert.ok(!("error" in usdJournal), JSON.stringify(usdJournal));
  if (!("error" in usdJournal)) {
    const debit = usdJournal.lines.reduce((s, l) => s + l.debit, 0);
    const credit = usdJournal.lines.reduce((s, l) => s + l.credit, 0);
    assert.equal(debit, credit);
    assert.equal(
      usdJournal.lines.find((l) => l.memo === "GRAVADAS_10")?.debit,
      Math.round(3000 * 6267.43),
    );
    assert.equal(
      usdJournal.lines.find((l) => l.memo === "EXENTAS")?.debit,
      Math.round(100 * 6267.43),
    );
    assert.equal(
      debit,
      Math.round(3300 * 6267.43) + Math.round(100 * 6267.43),
    );
  }
  const customRate = purchaseAmountsInGuaranies(
    { base10: 3000, vat10: 300, base5: 0, vat5: 0, exempt: 0, rounding: 0 },
    "USD",
    6500.5,
  );
  assert.equal(customRate.base10, Math.round(3000 * 6500.5));
  assert.notEqual(customRate.base10, Math.round(3000 * 6267.43));

  console.log("OK unit: número, timbrado, CDC, IVA, asiento desde presets");
}

function assertUiWiring() {
  const page = readFileSync(
    join(root, "src/app/app/movimientos/facturas/compras/page.tsx"),
    "utf8",
  );
  assert.ok(!page.includes("ComingSoonPage"));
  assert.ok(page.includes("useLaunchModule"));
  assert.ok(page.includes("RecordsChrome"));
  assert.ok(page.includes("Encabezado"));
  assert.ok(page.includes('label: "Asiento"'));
  assert.ok(!page.includes("Asiento Debe"));
  assert.ok(!page.includes("Asiento Haber"));
  assert.ok(page.includes("Anexo F120"));
  assert.ok(page.includes("Formulario 120"));
  assert.ok(page.includes("Contabilizar"));
  assert.ok(page.includes("Descontabilizar"));
  assert.ok(page.includes("Anular"));
  assert.ok(page.includes('action: "unpost"') || page.includes('"unpost"'));
  assert.ok(page.includes("tabExtras"));
  assert.ok(page.includes("JournalStatusChecks"));
  assert.ok(page.includes('tabExtras={<JournalStatusChecks status={status} />}'));
  assert.ok(page.includes("/api/purchases"));
  assert.ok(page.includes("purchaseAmountsInGuaranies"));
  assert.ok(page.includes("setRateTouched(true)"));
  assert.ok(page.includes("skipLookup: rateTouched || keepSavedRate"));
  assert.ok(page.includes("parseMoneyInput(exchangeRate)"));
  assert.ok(
    page.includes('(initial?.currency || "PYG") === "PYG"'),
    "al abrir una compra en otra moneda se rearma el asiento en guaraníes",
  );
  const purchaseApi = readFileSync(
    join(root, "src/app/api/purchases/route.ts"),
    "utf8",
  );
  assert.ok(purchaseApi.includes("purchaseAmountsInGuaranies"));
  assert.ok(purchaseApi.includes('input.currency !== "PYG"'));

  const api = readFileSync(
    join(root, "src/app/api/purchases/[id]/route.ts"),
    "utf8",
  );
  assert.ok(api.includes('"unpost"'));

  const formShell = readFileSync(
    join(root, "src/components/summa/record-form.tsx"),
    "utf8",
  );
  assert.ok(formShell.includes("tabExtras"));
  assert.ok(page.includes("Proveedor"));
  assert.ok(page.includes("InvoiceNumberInput"));
  assert.ok(page.includes("MoneyInput"));
  assert.ok(page.includes("LookupButton"));
  // Montos en cuatro columnas compactas, sin scroll horizontal.
  const gravIdx = page.indexOf('["Grav. 10%", base10, setBase10]');
  const ivaIdx = page.indexOf(">I.V.A. 10%<");
  const totalIdx = page.indexOf(">Valor Total<");
  const brutoIdx = page.indexOf(">Valor Bruto<");
  const redondeoIdx = page.indexOf(">Redondeo<");
  assert.ok(
    gravIdx > 0 && gravIdx < ivaIdx && ivaIdx < totalIdx && totalIdx < brutoIdx && brutoIdx < redondeoIdx,
    "columnas: Grav., I.V.A., Valor Total, Valor Bruto y Redondeo",
  );
  assert.ok(
    page.includes('className="flex flex-nowrap items-start gap-x-3"'),
    "montos en una sola fila de columnas sin wrap",
  );
  assert.ok(!page.includes("max-w-3xl grid-cols-1"), "sin grilla angosta de montos");
  assert.ok(page.includes("formatMoneyTyping") || page.includes("MoneyInput"));
  assert.ok(page.includes("onPartyDocChange") || page.includes("partyDoc"));
  assert.ok(page.includes('title="Buscar proveedor"'));
  assert.ok(page.includes("AddRecordButton"));
  assert.ok(page.includes('title="Nueva persona"'));
  assert.ok(page.includes("openNewParty"));
  assert.ok(page.includes("PartyEditor"));
  assert.ok(page.includes('defaultKind="SUPPLIER"'));
  assert.ok(!page.includes("<Search"), "lupa sin componente Search con texto");
  assert.ok(page.includes("partySuggestions") || page.includes("applyParty"));
  assert.ok(page.includes("proposeAsientoFromParty"));
  assert.ok(page.includes("buildPurchaseJournalLines"));
  assert.ok(page.includes("derivePurchaseAmounts"));
  assert.ok(page.includes("asientoTouched"));
  assert.ok(page.includes("Regenerar desde proveedor"));
  assert.ok(page.includes("beginEditJournalLine"));
  assert.ok(page.includes("editingLineKey"));
  assert.ok(page.includes("Editar fila"));
  assert.ok(page.includes("Pencil"));
  assert.ok(page.includes("/api/parties/"));
  assert.ok(page.includes("partyPresetRows"));
  assert.ok(page.includes("IVA incluido") || page.includes("con IVA incluido"));
  assert.ok(!page.includes("function PurchaseView"), "vista usa el mismo editor con pestañas");
  assert.ok(page.includes("function PurchaseDetail"), "wrapper vista/edición");
  assert.ok(page.includes("viewMode"));
  assert.ok(page.includes("onRequestEdit"));
  assert.ok(page.includes('mode: "view" | "edit"') || page.includes('"view"'));
  assert.ok(
    page.includes("viewMode && status === \"DRAFT\"") ||
      page.includes("viewMode && status === 'DRAFT'"),
  );
  assert.ok(page.includes("PurchaseDetail") || page.includes("PurchaseEditor"));
  assert.ok(page.includes("Fecha Vencimiento"));
  assert.ok(page.includes(">Cuota<") || page.includes("Cuota"));
  assert.ok(page.includes("!cash") && page.includes("Fecha Vencimiento"));
  assert.ok(page.includes('setInstallments((prev) =>'));
  // Condición arriba (fila de timbrado/serie), no junto al proveedor
  const condicionIdx = page.indexOf("<Label>Condición</Label>");
  const proveedorIdx = page.indexOf("<Label>Proveedor</Label>");
  assert.ok(
    condicionIdx > 0 && proveedorIdx > condicionIdx,
    "Condición debe ir arriba del Proveedor",
  );
  // Proveedor + Fecha + Vencimiento + Cuota en una sola fila; Nombre ocupa el sobrante
  const proveedorBlock = page.slice(
    proveedorIdx,
    page.indexOf("Formulario 120", proveedorIdx),
  );
  assert.ok(
    proveedorBlock.includes("flex-nowrap"),
    "Proveedor/Fecha/Vencimiento/Cuota en una sola fila",
  );
  assert.ok(
    !proveedorBlock.includes("flex-wrap items-center"),
    "el grupo Proveedor no debe hacer wrap interno",
  );
  assert.ok(
    proveedorBlock.includes('className="min-w-[8rem] flex-1"') ||
      proveedorBlock.includes("min-w-[8rem] flex-1"),
    "Nombre debe crecer y ocupar el espacio sobrante",
  );
  assert.ok(
    proveedorBlock.includes("flex-1") &&
      proveedorBlock.includes('placeholder="Nombre"'),
    "Nombre flex-1 junto a Fecha/Vencimiento/Cuota fijos",
  );

  const purchasesLib = readFileSync(join(root, "src/lib/purchases.ts"), "utf8");
  assert.ok(purchasesLib.includes("splitInclusiveVat"));
  assert.ok(purchasesLib.includes("(100 + rate)"));

  const maskInput = readFileSync(
    join(root, "src/components/summa/invoice-number-input.tsx"),
    "utf8",
  );
  assert.ok(maskInput.includes("INVOICE_NUMBER_MASK"));
  assert.ok(maskInput.includes("normalizeInvoiceNumber"));

  const partiesApi = readFileSync(
    join(root, "src/app/api/parties/[id]/route.ts"),
    "utf8",
  );
  assert.ok(partiesApi.includes("requiresAuxiliary: true"));
  assert.ok(partiesApi.includes("presetLines"));

  const appShell = readFileSync(join(root, "src/components/summa/app-shell.tsx"), "utf8");
  assert.ok(appShell.includes("/app/movimientos/facturas/compras"));

  const notes = readFileSync(
    "/cursor/stores/self/summa/compras-factura-modelo.md",
    "utf8",
  );
  assert.ok(notes.includes("Asiento en una sola pestaña"));
  assert.ok(notes.includes("Formulario 120"));
  assert.ok(notes.includes("asiento parametrizado") || notes.includes("proponer el asiento"));
  assert.ok(notes.includes("Descontabilizar"));
  assert.ok(notes.includes("Contabilizado"));

  const seed = readFileSync(join(root, "prisma/seed.ts"), "utf8");
  const readme = readFileSync(join(root, "README.md"), "utf8");
  assert.ok(seed.includes("SEED_DEMO_PASSWORD"));
  assert.ok(readme.includes("SEED_DEMO_PASSWORD"));
  assert.ok(
    !/bcrypt\.hash\(\s*["'`][^"'`]+["'`]\s*,/.test(seed),
    "seed no debe hashear una clave literal",
  );
  assert.ok(!/\|\s*Clave\s*\|/.test(readme), "README no debe tabular la clave demo");

  console.log("OK UI/wiring: Encabezado / Asiento / Anexo F120");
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

  const supplier = await prisma.party.findFirst({
    where: {
      companyId: company.id,
      active: true,
      kind: { in: ["SUPPLIER", "BOTH"] },
    },
  });
  assert.ok(supplier, "hace falta un proveedor demo");

  const old = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: company.id,
      kind: "PURCHASE",
      number: { startsWith: "001-009-" },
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

  const created = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-15",
      partyId: supplier!.id,
      stampType: "MANUAL",
      documentType: "FACTURA",
      timbrado: "19253888",
      number: "1-9-15",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: true,
      // Grav. 10% con IVA incluido
      base10: 110000,
      base5: 0,
      exempt: 0,
      rounding: 0,
    },
  });
  assert.equal(created.res.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.purchase.number, "001-009-0000015");
  assert.equal(created.data.purchase.status, "DRAFT");
  assert.equal(created.data.purchase.base10, 100000);
  assert.equal(created.data.purchase.vat10, 10000);
  assert.equal(created.data.purchase.total, 110000);
  assert.equal(created.data.purchase.stampType, "MANUAL");
  assert.equal(created.data.purchase.form120, "DIRECTO");
  assert.ok(created.data.purchase.lines.length >= 2);
  assert.equal(created.data.purchase.journalId, null);
  const draftVoucher = await prisma.fiscalVoucher.findUnique({
    where: { id: created.data.purchase.id },
    include: { journals: true },
  });
  assert.ok(draftVoucher);
  assert.equal(draftVoucher!.journals.length, 0);
  assert.ok(Array.isArray(draftVoucher!.proposedJournal));
  assert.ok((draftVoucher!.proposedJournal as unknown[]).length >= 2);
  const id = created.data.purchase.id as string;

  const usdPurchase = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: supplier!.id,
      stampType: "MANUAL",
      documentType: "FACTURA",
      timbrado: "19253888",
      number: "001-009-0000088",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: true,
      currency: "USD",
      exchangeRate: 6267.43,
      base10: 3300,
      base5: 0,
      exempt: 100,
    },
  });
  assert.equal(usdPurchase.res.status, 200, JSON.stringify(usdPurchase.data));
  assert.equal(usdPurchase.data.purchase.currency, "USD");
  assert.equal(usdPurchase.data.purchase.exchangeRate, 6267.43);
  assert.equal(usdPurchase.data.purchase.base10, 3000);
  assert.equal(usdPurchase.data.purchase.vat10, 300);
  const usdLines = usdPurchase.data.purchase.lines as Array<{
    accountId: string;
    partyId: string | null;
    debit: number;
    credit: number;
    memo: string | null;
  }>;
  assert.equal(
    usdLines.find((l) => l.memo === "GRAVADAS_10")?.debit,
    Math.round(3000 * 6267.43),
  );
  assert.equal(
    usdLines.find((l) => l.memo === "IVA_10")?.debit,
    Math.round(300 * 6267.43),
  );
  assert.equal(
    usdLines.find((l) => l.memo === "EXENTAS")?.debit,
    Math.round(100 * 6267.43),
  );
  assert.equal(
    usdLines.reduce((s, l) => s + l.credit, 0),
    Math.round(3300 * 6267.43) + Math.round(100 * 6267.43),
  );

  const usdWithDollarLines = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: supplier!.id,
      stampType: "MANUAL",
      documentType: "FACTURA",
      timbrado: "19253888",
      number: "001-009-0000089",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: true,
      currency: "USD",
      exchangeRate: 6267.43,
      base10: 3000,
      vat10: 300,
      base5: 0,
      vat5: 0,
      exempt: 100,
      lines: usdLines.map((l) => ({
        accountId: l.accountId,
        partyId: l.partyId,
        debit: l.debit > 0 ? (l.memo === "EXENTAS" ? 100 : l.memo === "IVA_10" ? 300 : 3000) : 0,
        credit: l.credit > 0 ? 3400 : 0,
        memo: l.memo || "",
      })),
    },
  });
  assert.equal(
    usdWithDollarLines.res.status,
    200,
    JSON.stringify(usdWithDollarLines.data),
  );
  assert.equal(usdWithDollarLines.data.purchase.exchangeRate, 6267.43);
  const rebuilt = usdWithDollarLines.data.purchase.lines as Array<{
    debit: number;
    credit: number;
    memo: string | null;
  }>;
  assert.equal(
    rebuilt.find((l) => l.memo === "GRAVADAS_10")?.debit,
    Math.round(3000 * 6267.43),
  );
  assert.equal(
    rebuilt.find((l) => l.memo === "EXENTAS")?.debit,
    Math.round(100 * 6267.43),
    "el exento ingresado se multiplica por la tasa",
  );
  assert.equal(
    rebuilt.reduce((s, l) => s + l.credit, 0),
    Math.round(3300 * 6267.43) + Math.round(100 * 6267.43),
    "aunque lleguen líneas en dólares, el asiento queda en guaraníes",
  );

  const keptRate = await jsonFetch(
    `/api/purchases/${usdWithDollarLines.data.purchase.id}`,
    {
      method: "PATCH",
      cookie: jar.header(),
      body: {
        exchangeRate: 6267.43,
        currency: "USD",
        lines: rebuilt.map((l, idx) => ({
          accountId: (
            usdWithDollarLines.data.purchase.lines as Array<{
              accountId: string;
            }>
          )[idx]?.accountId,
          debit: l.debit,
          credit: l.credit,
          memo: l.memo || "",
        })),
      },
    },
  );
  assert.equal(keptRate.res.status, 200, JSON.stringify(keptRate.data));
  assert.equal(keptRate.data.purchase.exchangeRate, 6267.43);
  assert.equal(
    (
      keptRate.data.purchase.lines as Array<{
        memo: string | null;
        debit: number;
      }>
    ).find((l) => l.memo === "GRAVADAS_10")?.debit,
    Math.round(3000 * 6267.43),
  );

  const usdCustom = await jsonFetch(
    `/api/purchases/${usdPurchase.data.purchase.id}`,
    {
      method: "PATCH",
      cookie: jar.header(),
      body: {
        exchangeRate: 6500.5,
        currency: "USD",
        lines: usdLines.map((l) => ({
          accountId: l.accountId,
          partyId: l.partyId,
          debit: l.debit,
          credit: l.credit,
          memo: l.memo || "",
        })),
      },
    },
  );
  assert.equal(usdCustom.res.status, 200, JSON.stringify(usdCustom.data));
  assert.equal(usdCustom.data.purchase.exchangeRate, 6500.5);
  const customLines = usdCustom.data.purchase.lines as Array<{
    debit: number;
    memo: string | null;
  }>;
  assert.equal(
    customLines.find((l) => l.memo === "GRAVADAS_10")?.debit,
    Math.round(3000 * 6500.5),
  );
  assert.notEqual(
    customLines.find((l) => l.memo === "GRAVADAS_10")?.debit,
    Math.round(3000 * 6267.43),
  );
  await prisma.fiscalVoucher.delete({
    where: { id: usdWithDollarLines.data.purchase.id },
  });
  await prisma.fiscalVoucher.delete({
    where: { id: usdPurchase.data.purchase.id },
  });

  const electronicOk = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-15",
      partyId: supplier!.id,
      stampType: "ELECTRONICO",
      documentType: "FACTURA",
      timbrado: "19253888",
      number: "001-009-0000099",
      cdc: CDC44,
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: true,
      base10: 11000,
      exempt: 0,
    },
  });
  assert.equal(electronicOk.res.status, 200, JSON.stringify(electronicOk.data));
  assert.equal(electronicOk.data.purchase.cdc, CDC44);
  assert.equal(electronicOk.data.purchase.vat10, 1000);
  assert.equal(electronicOk.data.purchase.journalId, null);
  await prisma.fiscalVoucher.delete({
    where: { id: electronicOk.data.purchase.id },
  });

  const voidDraft = await jsonFetch(`/api/purchases/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "void" },
  });
  assert.equal(voidDraft.res.status, 400);
  assert.match(String(voidDraft.data.error), /aprobado|Contabilizalo/i);

  const unpostDraft = await jsonFetch(`/api/purchases/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "unpost" },
  });
  assert.equal(unpostDraft.res.status, 400);

  const posted = await jsonFetch(`/api/purchases/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "post" },
  });
  assert.equal(posted.res.status, 200, JSON.stringify(posted.data));
  assert.equal(posted.data.purchase.status, "POSTED");
  assert.ok(posted.data.purchase.journalId);
  assert.ok(posted.data.purchase.journalNumber);
  const postedVoucher = await prisma.fiscalVoucher.findUnique({
    where: { id },
    include: { journals: true },
  });
  assert.equal(postedVoucher!.journals.length, 1);
  assert.equal(postedVoucher!.journals[0]?.status, "POSTED");
  assert.equal(postedVoucher!.proposedJournal, null);

  const patchPosted = await jsonFetch(`/api/purchases/${id}`, {
    method: "PATCH",
    cookie: jar.header(),
    body: { base10: 200000 },
  });
  assert.equal(patchPosted.res.status, 400);

  const unposted = await jsonFetch(`/api/purchases/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "unpost" },
  });
  assert.equal(unposted.res.status, 200, JSON.stringify(unposted.data));
  assert.equal(unposted.data.purchase.status, "DRAFT");
  assert.equal(unposted.data.purchase.journalId, null);
  assert.ok(unposted.data.purchase.lines.length >= 2);
  const unpostedVoucher = await prisma.fiscalVoucher.findUnique({
    where: { id },
    include: { journals: true },
  });
  assert.equal(unpostedVoucher!.journals.length, 0);
  assert.ok(Array.isArray(unpostedVoucher!.proposedJournal));

  const reposted = await jsonFetch(`/api/purchases/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "post" },
  });
  assert.equal(reposted.res.status, 200, JSON.stringify(reposted.data));
  assert.equal(reposted.data.purchase.status, "POSTED");
  assert.ok(reposted.data.purchase.journalId);

  const voided = await jsonFetch(`/api/purchases/${id}`, {
    method: "POST",
    cookie: jar.header(),
    body: { action: "void" },
  });
  assert.equal(voided.res.status, 200, JSON.stringify(voided.data));
  assert.equal(voided.data.purchase.status, "VOID");

  const deleteVoid = await jsonFetch(`/api/purchases/${id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(deleteVoid.res.status, 400);

  const creditMissingDue = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: supplier!.id,
      stampType: "VIRTUAL",
      documentType: "FACTURA",
      timbrado: "19253888",
      number: "001-009-0000017",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: false,
      base10: 11000,
      exempt: 0,
    },
  });
  assert.equal(creditMissingDue.res.status, 400);

  const draft2 = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: supplier!.id,
      stampType: "VIRTUAL",
      documentType: "FACTURA",
      timbrado: "19253888",
      number: "001-009-0000016",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: false,
      dueDate: "2026-04-16",
      installments: 1,
      base10: 55000,
      base5: 21000,
      exempt: 0,
    },
  });
  assert.equal(draft2.res.status, 200, JSON.stringify(draft2.data));
  assert.equal(draft2.data.purchase.vat10, 5000);
  assert.equal(draft2.data.purchase.base10, 50000);
  assert.equal(draft2.data.purchase.vat5, 1000);
  assert.equal(draft2.data.purchase.base5, 20000);
  assert.equal(draft2.data.purchase.total, 76000);
  assert.equal(draft2.data.purchase.cash, false);
  assert.equal(draft2.data.purchase.dueDate, "2026-04-16");
  assert.equal(draft2.data.purchase.installments, 1);

  const del = await jsonFetch(`/api/purchases/${draft2.data.purchase.id}`, {
    method: "DELETE",
    cookie: jar.header(),
  });
  assert.equal(del.res.status, 200);

  const badNumber = await jsonFetch("/api/purchases", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      date: "2026-03-16",
      partyId: supplier!.id,
      stampType: "MANUAL",
      documentType: "FACTURA",
      timbrado: "19253888",
      number: "sin-formato",
      form120: "DIRECTO",
      form145: "ORIGINAL",
      cash: true,
      base10: 1000,
    },
  });
  assert.equal(badNumber.res.status, 400);

  console.log("OK HTTP: encabezado ampliado, borrador, contabilizar, anular");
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
