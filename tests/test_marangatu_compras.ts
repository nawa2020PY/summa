/**
 * Importar Documentos Marangatu · compras electrónicas.
 * Uso: npx tsx --env-file=.env tests/test_marangatu_compras.ts
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import XLSX from "../src/lib/xlsx-vendor";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  MARANGATU_DOC_TYPES,
  MARANGATU_LOAD_TYPES,
  formatSupplierRuc,
  isDateInPeriod,
  journalFamilyLabel,
  matchesLoadType,
  normalizeHeader,
  parseMarangatuDate,
  parseMarangatuJournalFamily,
  parseMarangatuOrigin,
  parseMarangatuPurchaseSheet,
  parseMoneyPy,
  previewMarangatuPurchases,
  purchaseDuplicateKey,
  stampTypeFromMarangatuOrigin,
} from "../src/lib/marangatu-compras";
import { parseMoneyInput } from "../src/lib/money";
import { PURCHASE_STAMP_TYPES } from "../src/lib/purchases";
import { rowsFromWorkbookBuffer } from "../src/lib/marangatu-sheet";
import {
  PURCHASE_SERVICE_TEMPLATES,
  inferPurchaseFamilyFromAccountCode,
} from "../src/lib/party-presets";
import { rucCheckDigit } from "../src/lib/ruc";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const prisma = new PrismaClient();
const root = process.cwd();

const NEW_SUPPLIER_BASE = "80987654";
const NEW_SUPPLIER_RUC = `${NEW_SUPPLIER_BASE}-${rucCheckDigit(NEW_SUPPLIER_BASE)}`;
const CDC44 = "01800123456013001001000012320260310123456789";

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
  assert.equal(
    normalizeHeader("Número de Identificación del Proveedor/Vendedor"),
    "NUMERO DE IDENTIFICACION DEL PROVEEDOR VENDEDOR",
  );
  assert.equal(parseMarangatuDate("15/03/2026"), "2026-03-15");
  assert.equal(parseMarangatuDate("2026-03-15"), "2026-03-15");
  assert.equal(parseMarangatuDate(46096), "2026-03-15"); // Excel serial

  // RUC sin DV → se calcula dígito verificador
  assert.equal(formatSupplierRuc("3492063").formatted, "3492063-3");
  assert.equal(formatSupplierRuc("6112196").formatted, "6112196-7");
  assert.equal(formatSupplierRuc("80074853").formatted, "80074853-0");

  assert.equal(MARANGATU_DOC_TYPES.length, 2);
  assert.equal(MARANGATU_DOC_TYPES[0].code, "FACTURA_COMPRA");
  assert.equal(MARANGATU_DOC_TYPES[0].label, "Facturas de Compra");
  assert.equal(MARANGATU_DOC_TYPES[1].code, "RETENCION_RECIBIDA");
  assert.equal(MARANGATU_DOC_TYPES[1].label, "Retenciones Recibidas");
  assert.ok(
    !MARANGATU_DOC_TYPES.some((t) => t.code === "NC_COMPRA_ELECTRONICA"),
  );
  const enabled = MARANGATU_DOC_TYPES.filter((t) => t.enabled);
  assert.equal(enabled.length, 1);
  assert.equal(enabled[0].code, "FACTURA_COMPRA");

  const rows = parseMarangatuPurchaseSheet([
    {
      "Número de Identificación del Proveedor/Vendedor": NEW_SUPPLIER_RUC,
      "Nombre o Razón Social del Proveedor/Vendedor": "PROVEEDOR MARANGATU SA",
      "Fecha de Emisión del Comprobante": "15/03/2026",
      "Número de Timbrado": "12345678",
      "Número del Comprobante": "1-1-55",
      CDC: CDC44,
      "Monto Gravado al 10% (IVA Incluido)": "1.100.000",
      "Monto Gravado al 5% (IVA Incluido)": "0",
      "Monto no Gravado o Exento": "50.000",
      "Monto Total del Comprobante": "1.150.000",
      "Condición de Compra": "Crédito",
    },
    {
      "RUC Proveedor": "123",
      "Nombre Proveedor": "MALO",
      Fecha: "10/03/2026",
      Timbrado: "12",
      "Número Factura": "xx",
      Total: "0",
    },
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].number, "001-001-0000055");
  assert.equal(rows[0].cash, false);
  assert.equal(rows[0].base10Inclusive, 1100000);
  assert.equal(rows[0].exempt, 50000);
  assert.equal(rows[0].cdc, CDC44);
  assert.equal(rows[0].journalFamily, "MERCADERIA");
  assert.equal(rows[0].journalFamilyRaw, "");
  assert.equal(rows[0].journalFamilyError, null);

  // Decimales PY/Excel: no multiplicar ×100; al importar Marangatu se redondea a entero.
  assert.equal(parseMoneyInput("72397,75"), 72397.75);
  assert.equal(parseMoneyInput("72.397,75"), 72397.75);
  assert.equal(parseMoneyInput("72397.75"), 72397.75);
  assert.equal(parseMoneyInput("98.850"), 98850);
  assert.equal(parseMoneyPy(72397.75), 72398);
  assert.equal(parseMoneyPy("72397,75"), 72398);
  assert.equal(parseMoneyPy("72397.75"), 72398);
  const retailDecimal = parseMarangatuPurchaseSheet([
    {
      "Número de Identificación del Proveedor/Vendedor": "80016096-7",
      "Nombre o Razón Social del Proveedor/Vendedor": "RETAIL S.A.",
      "Fecha de Emisión del Comprobante": "14/01/2026",
      "Número de Timbrado": "12345678",
      "Número del Comprobante": "044-009-0477154",
      "Monto Gravado 10%": 98850,
      "Monto Gravado 5%": 72397.75,
      "Monto No Gravado / Exento ": 10000,
      "Total Comprobante": 181247.75,
      "Condición de Compra": "Contado",
    },
    {
      "Número de Identificación del Proveedor/Vendedor": "80016096-7",
      "Nombre o Razón Social del Proveedor/Vendedor": "RETAIL S.A.",
      "Fecha de Emisión del Comprobante": "14/01/2026",
      "Número de Timbrado": "12345678",
      "Número del Comprobante": "044-009-0477155",
      "Monto Gravado 10%": "98.850",
      "Monto Gravado 5%": "72397,75",
      "Monto No Gravado / Exento ": "10.000",
      "Total Comprobante": "181.247,75",
      "Condición de Compra": "Contado",
    },
  ]);
  assert.equal(retailDecimal[0].base5Inclusive, 72398);
  assert.notEqual(retailDecimal[0].base5Inclusive, 7239775);
  assert.equal(retailDecimal[1].base5Inclusive, 72398);
  assert.equal(retailDecimal[1].base10Inclusive, 98850);
  // Total = suma de gravadas redondeadas + exentas (no el total crudo de Excel).
  assert.equal(retailDecimal[0].total, 98850 + 72398 + 10000);
  assert.equal(retailDecimal[1].total, 98850 + 72398 + 10000);

  assert.equal(parseMarangatuJournalFamily("").family, "MERCADERIA");
  assert.equal(parseMarangatuJournalFamily(null).ok, true);
  assert.equal(parseMarangatuJournalFamily("S").family, "GASTO");
  assert.equal(parseMarangatuJournalFamily("S").ok, true);
  assert.equal(parseMarangatuJournalFamily("s").ok, false);
  assert.equal(parseMarangatuJournalFamily("X").ok, false);
  assert.equal(journalFamilyLabel("GASTO"), "Servicio");
  assert.equal(journalFamilyLabel("MERCADERIA"), "Mercadería");
  assert.equal(inferPurchaseFamilyFromAccountCode("11.04"), "GASTO");
  assert.equal(inferPurchaseFamilyFromAccountCode("01.01.04.01.01"), "MERCADERIA");
  assert.ok(PURCHASE_SERVICE_TEMPLATES.some((t) => t.family === "GASTO"));

  assert.equal(PURCHASE_STAMP_TYPES.length, 4);
  assert.deepEqual(
    PURCHASE_STAMP_TYPES.map((t) => t.code),
    ["ELECTRONICO", "MANUAL", "VIRTUAL", "ELECTRONICO_NO_VERIFICADO"],
  );
  assert.equal(
    stampTypeFromMarangatuOrigin("MANUAL", null),
    "MANUAL",
  );
  assert.equal(
    stampTypeFromMarangatuOrigin("ELECTRONICO", CDC44),
    "ELECTRONICO",
  );
  assert.equal(
    stampTypeFromMarangatuOrigin("ELECTRONICO", null),
    "ELECTRONICO_NO_VERIFICADO",
  );

  const serviceRow = parseMarangatuPurchaseSheet([
    {
      "Número de Identificación del Proveedor/Vendedor": NEW_SUPPLIER_RUC,
      "Nombre o Razón Social del Proveedor/Vendedor": "SERVICIO SA",
      "Fecha de Emisión del Comprobante": "15/03/2026",
      "Número de Timbrado": "12345678",
      "Número del Comprobante": "1-1-56",
      "Monto Gravado al 10% (IVA Incluido)": "11000",
      "Monto Gravado al 5% (IVA Incluido)": "0",
      "Monto no Gravado o Exento": "0",
      "Monto Total del Comprobante": "11000",
      "Condición de Compra": "Contado",
      __COL_AC: "S",
    },
  ]);
  assert.equal(serviceRow[0].journalFamily, "GASTO");
  assert.equal(serviceRow[0].journalFamilyRaw, "S");

  const badAc = parseMarangatuPurchaseSheet([
    {
      "Número de Identificación del Proveedor/Vendedor": NEW_SUPPLIER_RUC,
      "Nombre o Razón Social del Proveedor/Vendedor": "X",
      "Fecha de Emisión del Comprobante": "15/03/2026",
      "Número de Timbrado": "12345678",
      "Número del Comprobante": "1-1-57",
      "Monto Gravado al 10% (IVA Incluido)": "11000",
      "Monto Gravado al 5% (IVA Incluido)": "0",
      "Monto no Gravado o Exento": "0",
      "Monto Total del Comprobante": "11000",
      "Condición de Compra": "Contado",
      __COL_AC: "Z",
    },
  ]);
  const badPreview = previewMarangatuPurchases(badAc, {
    from: "2026-03-01",
    to: "2026-03-31",
  });
  assert.equal(badPreview[0].status, "error");
  assert.match(String(badPreview[0].message), /Columna AC/i);

  const preview = previewMarangatuPurchases(rows, {
    from: "2026-03-01",
    to: "2026-03-31",
  });
  assert.equal(preview[0].status, "ok");
  assert.equal(preview[1].status, "error");
  assert.match(String(preview[0].message), /mercader/i);

  assert.equal(isDateInPeriod("2026-01-15", { from: "2026-01-01", to: "2026-01-31" }), true);
  assert.equal(isDateInPeriod("2026-02-01", { from: "2026-01-01", to: "2026-01-31" }), false);

  const outside = previewMarangatuPurchases([rows[0]], {
    from: "2026-04-01",
    to: "2026-04-30",
  });
  assert.equal(outside[0].status, "skip");
  assert.equal(outside[0].outsidePeriod, true);
  assert.match(String(outside[0].message), /fuera del periodo/i);

  const withKnown = previewMarangatuPurchases(
    [rows[0]],
    { from: "2026-03-01", to: "2026-03-31" },
    { knownDocuments: new Set() },
  );
  assert.match(String(withKnown[0].message), /creará el proveedor.*mercader/i);

  // Duplicados: clave timbrado|RUC|número
  const dupKey = purchaseDuplicateKey({
    supplierDocument: NEW_SUPPLIER_RUC,
    timbrado: "12345678",
    number: "001-001-0000055",
  });
  assert.equal(dupKey, `12345678|${NEW_SUPPLIER_RUC}|001-001-0000055`);
  assert.equal(
    purchaseDuplicateKey({
      supplierDocument: NEW_SUPPLIER_BASE, // sin DV
      timbrado: "12345678",
      number: "1-1-55",
    }),
    dupKey,
  );

  const sheetDup = parseMarangatuPurchaseSheet([
    {
      "Número de Identificación del Proveedor/Vendedor": NEW_SUPPLIER_RUC,
      "Nombre o Razón Social del Proveedor/Vendedor": "A",
      "Fecha de Emisión del Comprobante": "15/03/2026",
      "Número de Timbrado": "12345678",
      "Número del Comprobante": "001-001-0000055",
      "Monto Gravado al 10% (IVA Incluido)": "11000",
      "Monto Gravado al 5% (IVA Incluido)": "0",
      "Monto no Gravado o Exento": "0",
      "Monto Total del Comprobante": "11000",
      "Condición de Compra": "Contado",
    },
    {
      "Número de Identificación del Proveedor/Vendedor": NEW_SUPPLIER_RUC,
      "Nombre o Razón Social del Proveedor/Vendedor": "A",
      "Fecha de Emisión del Comprobante": "16/03/2026",
      "Número de Timbrado": "12345678",
      "Número del Comprobante": "001-001-0000055",
      "Monto Gravado al 10% (IVA Incluido)": "11000",
      "Monto Gravado al 5% (IVA Incluido)": "0",
      "Monto no Gravado o Exento": "0",
      "Monto Total del Comprobante": "11000",
      "Condición de Compra": "Contado",
    },
  ]);
  const previewSheetDup = previewMarangatuPurchases(sheetDup, {
    from: "2026-03-01",
    to: "2026-03-31",
  });
  assert.equal(previewSheetDup[0].status, "ok");
  assert.equal(previewSheetDup[1].status, "duplicate");
  assert.match(String(previewSheetDup[1].message), /planilla/i);

  const previewExisting = previewMarangatuPurchases(
    [sheetDup[0]],
    { from: "2026-03-01", to: "2026-03-31" },
    { existingPurchaseKeys: new Set([dupKey!]) },
  );
  assert.equal(previewExisting[0].status, "duplicate");
  assert.match(String(previewExisting[0].message), /ya existe/i);

  // Columna AC por índice (vacío / S) vía lector de planilla
  {
    const wb = XLSX.utils.book_new();
    const header = Array.from({ length: 29 }, (_, i) =>
      i === 2
        ? "RUC / Nº de Identificacion del Informado"
        : i === 4
          ? "Nombre o Razón Social del Informado"
          : i === 7
            ? "Fecha de Emisión"
            : i === 11
              ? "Timbrado del Comprobante"
              : i === 12
                ? "Numero de Comprobante"
                : i === 14
                  ? "Monto Gravado 10%"
                  : i === 18
                    ? "Monto No Gravado / Exento"
                    : i === 19
                      ? "Total Comprobante"
                      : i === 27
                        ? "Origen de la Información"
                        : i === 28
                          ? "Tipo de Asiento"
                          : `Col${i}`,
    );
    const data = Array.from({ length: 29 }, () => "");
    data[2] = NEW_SUPPLIER_BASE;
    data[4] = "AC TEST";
    data[7] = "15/03/2026";
    data[11] = "12345678";
    data[12] = "001-001-0000090";
    data[14] = 11000;
    data[18] = 0;
    data[19] = 11000;
    data[27] = "ELECTRONICO";
    data[28] = "S";
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([header, data]),
      "Hoja1",
    );
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const objs = rowsFromWorkbookBuffer(buf);
    assert.equal(objs[0].__COL_AC, "S");
    const parsedAc = parseMarangatuPurchaseSheet(objs);
    assert.equal(parsedAc[0].journalFamily, "GASTO");
  }

  // Planilla con columna AC (S = servicio); encabezado AC puede ir vacío
  const sampleWithAc =
    "/home/ubuntu/.cursor/projects/agent-repos-tmp-1efabb5eb108ecbe/uploads/Compras012026_d778.xlsx";
  if (existsSync(sampleWithAc)) {
    const buf = readFileSync(sampleWithAc);
    const objs = rowsFromWorkbookBuffer(buf);
    assert.ok(objs.length >= 20);
    assert.equal(objs[0].__COL_AC, "S");
    const parsedAcFile = parseMarangatuPurchaseSheet(objs);
    assert.ok(parsedAcFile.length >= 20);
    assert.ok(parsedAcFile.every((r) => !r.journalFamilyError));
    assert.ok(
      parsedAcFile.filter((r) => r.journalFamily === "GASTO").length >= 19,
    );
    const prevAc = previewMarangatuPurchases(parsedAcFile, {
      from: "2026-01-01",
      to: "2026-01-31",
    });
    assert.equal(prevAc.filter((r) => r.status === "ok").length, parsedAcFile.length);
    console.log("OK unit: planilla Compras012026 con AC=S (servicio)");
  }

  // Planilla real Marangatu (Informado sin DV)
  const samplePath =
    "/home/ubuntu/.cursor/projects/agent-repos-tmp-1efabb5eb108ecbe/uploads/Compras012026_893e.xlsx";
  if (existsSync(samplePath)) {
    const buf = readFileSync(samplePath);
    const objs = rowsFromWorkbookBuffer(buf);
    const parsed = parseMarangatuPurchaseSheet(objs);
    assert.ok(parsed.length >= 20);
    const first = parsed[0];
    assert.equal(first.supplierDocument, "3492063-3");
    assert.equal(first.supplierName, "ANA LAURA TORRES HERMOSA");
    assert.equal(first.journalFamily, "MERCADERIA");
    assert.equal(first.journalFamilyRaw, "");
    assert.notEqual(first.supplierDocument.startsWith("80133589"), true);
    const second = parsed[1];
    assert.equal(second.supplierDocument, "6112196-7");
    assert.match(second.supplierDocument, /^\d+-\d$/);

    const inJan = previewMarangatuPurchases(parsed, {
      from: "2026-01-01",
      to: "2026-01-31",
    });
    assert.equal(inJan.filter((r) => r.status === "ok").length, parsed.length);
    const inFeb = previewMarangatuPurchases(parsed, {
      from: "2026-02-01",
      to: "2026-02-28",
    });
    assert.equal(inFeb.filter((r) => r.status === "skip").length, parsed.length);
    assert.ok(inFeb.every((r) => r.outsidePeriod));

    assert.equal(parseMarangatuOrigin("ELECTRONICO", null), "ELECTRONICO");
    assert.equal(parseMarangatuOrigin("MANUAL", null), "MANUAL");
    assert.equal(matchesLoadType("ELECTRONICO", "ELECTRONICOS"), true);
    assert.equal(matchesLoadType("MANUAL", "ELECTRONICOS"), false);
    assert.equal(MARANGATU_LOAD_TYPES.length, 3);

    const electronicos = previewMarangatuPurchases(
      parsed,
      { from: "2026-01-01", to: "2026-01-31" },
      { loadType: "ELECTRONICOS" },
    );
    const manuales = previewMarangatuPurchases(
      parsed,
      { from: "2026-01-01", to: "2026-01-31" },
      { loadType: "MANUAL" },
    );
    const okElec = electronicos.filter((r) => r.status === "ok");
    const okMan = manuales.filter((r) => r.status === "ok");
    assert.ok(okElec.length > 0);
    assert.ok(okMan.length > 0);
    assert.ok(okElec.every((r) => r.origin === "ELECTRONICO"));
    assert.ok(okMan.every((r) => r.origin === "MANUAL"));
    assert.equal(
      okElec.length + okMan.length,
      parsed.filter((r) => r.origin === "ELECTRONICO" || r.origin === "MANUAL")
        .length,
    );
    console.log("OK unit: planilla Compras012026 RUC+DV + periodo + carga");
  }

  console.log("OK unit: parser / preview Marangatu compras");
}

function assertUiWiring() {
  const page = readFileSync(
    join(root, "src/app/app/rutinas/importar-documentos-marangatu/page.tsx"),
    "utf8",
  );
  assert.ok(page.includes("Seleccionar planilla"));
  assert.ok(page.includes("Procesar"));
  assert.ok(page.includes("Filtros"), "barra de filtros");
  assert.ok(page.includes("Tipo de Documento"), "filtro Tipo de Documento");
  assert.ok(page.includes("Tipo de carga"), "filtro Tipo de carga");
  assert.ok(page.includes("MARANGATU_LOAD_TYPES"));
  assert.ok(page.includes('type="date"'), "filtros de periodo");
  assert.ok(!page.includes("NC_COMPRA_ELECTRONICA"));
  assert.ok(!page.includes("Tipo de Registros"));
  assert.ok(page.includes("MARANGATU_DOC_TYPES"));
  assert.ok(page.includes("/api/rutinas/marangatu/compras/process"));
  assert.ok(page.includes("periodFrom"));
  assert.ok(page.includes("periodTo"));
  assert.ok(page.includes("/api/rutinas/marangatu/parse"));
  assert.ok(page.includes("parseMarangatuPurchaseSheet"));
  assert.ok(!page.includes('import("xlsx")'), "sin xlsx en el cliente");
  assert.ok(!page.includes('from "xlsx"'), "sin import estático de xlsx");

  const shell = readFileSync(
    join(root, "src/components/summa/app-shell.tsx"),
    "utf8",
  );
  assert.ok(shell.includes("Importar Documentos Marangatu"));
  assert.ok(!shell.includes("Importar Compras desde Marangatu"));

  const api = readFileSync(
    join(root, "src/app/api/rutinas/marangatu/compras/process/route.ts"),
    "utf8",
  );
  assert.ok(api.includes("ensureSupplier"));
  assert.ok(api.includes("proposedJournal"));
  assert.ok(api.includes("roundPyg"));
  assert.ok(api.includes('processAs: z.enum(["DRAFT", "POSTED"])'));
  assert.ok(api.includes("postNow"));
  assert.ok(api.includes('status: "POSTED"'));
  assert.ok(api.includes("stampTypeFromMarangatuOrigin"));
  assert.ok(api.includes("origin"));
  assert.ok(api.includes("isDateInPeriod"));
  assert.ok(api.includes("partyPurchasePresetsFromCompanyLines"));
  assert.ok(api.includes("companyPresetLine.findMany"));
  assert.ok(api.includes("sortOrder: l.sortOrder"));
  const stampLib = readFileSync(join(root, "src/lib/marangatu-compras.ts"), "utf8");
  assert.ok(stampLib.includes("ELECTRONICO_NO_VERIFICADO"));
  assert.ok(stampLib.includes('origin === "MANUAL"'));
  const purchasesLib = readFileSync(join(root, "src/lib/purchases.ts"), "utf8");
  assert.ok(purchasesLib.includes('code: "MANUAL"'));
  assert.ok(!purchasesLib.includes("PREIMPRESO"));
  assert.ok(!purchasesLib.includes("AUTOIMPRESO"));
  assert.ok(purchasesLib.includes("defaultOrder"));
  assert.ok(purchasesLib.includes('role: "GRAVADAS_10"'));
  assert.ok(
    purchasesLib.indexOf('role: "GRAVADAS_10"') <
      purchasesLib.indexOf('role: "IVA_10"'),
    "en asiento, gravada antes que IVA",
  );
  assert.ok(api.includes("periodFrom"));
  assert.ok(api.includes("purchaseDuplicateKey"));
  assert.ok(api.includes("party: { document: ruc.formatted }"));
  assert.ok(api.includes("seenInBatch"));
  assert.ok(api.includes("journalFamily"));
  assert.ok(api.includes("PURCHASE_SERVICE_TEMPLATES"));
  assert.ok(page.includes("existingPurchaseKeys"));
  assert.ok(page.includes("purchaseDuplicateKey"));
  assert.ok(page.includes("Duplicados"));
  assert.ok(page.includes("journalFamily"));
  assert.ok(page.includes("origin: r.origin"));
  assert.ok(page.includes("Asiento"));
  assert.ok(page.includes("journalFamilyLabel"));
  assert.ok(page.includes("Procesar como"));
  assert.ok(page.includes('useState<"DRAFT" | "POSTED">("DRAFT")'));
  assert.ok(page.includes("processAs"));
  assert.ok(page.includes("Contabilizado"));

  const partiesApi = readFileSync(
    join(root, "src/app/api/parties/route.ts"),
    "utf8",
  );
  assert.ok(partiesApi.includes("partyPurchasePresetsFromCompanyLines"));

  const parseApi = readFileSync(
    join(root, "src/app/api/rutinas/marangatu/parse/route.ts"),
    "utf8",
  );
  assert.ok(parseApi.includes("rowsFromWorkbookBuffer"));
  const sheetLib = readFileSync(join(root, "src/lib/marangatu-sheet.ts"), "utf8");
  assert.ok(sheetLib.includes("createRequire"));
  assert.ok(sheetLib.includes("vendor/xlsx/xlsx.full.min.js"));
  assert.ok(sheetLib.includes("process.cwd()"));
  assert.ok(!sheetLib.includes('require("xlsx")'), "no depende de node_modules/xlsx");
  assert.ok(!sheetLib.includes('from "xlsx"'), "xlsx no se importa estático");
  assert.ok(sheetLib.includes("MARANGATU_COL_AC_INDEX"));
  assert.ok(sheetLib.includes("__COL_AC"));
  const vendorJs = join(root, "vendor/xlsx/xlsx.full.min.js");
  assert.ok(existsSync(vendorJs), "SheetJS debe estar vendored en vendor/xlsx");
  assert.ok(existsSync(join(root, "vendor/xlsx/LICENSE")));
  const cfg = readFileSync(join(root, "next.config.ts"), "utf8");
  assert.ok(!cfg.includes('serverExternalPackages: ["xlsx"]'));
  const layout = readFileSync(join(root, "src/app/app/layout.tsx"), "utf8");
  assert.ok(layout.includes("export const instant = false"));

  console.log("OK wiring: UI + menú + API process");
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

  // Parse API (xlsx solo en servidor)
  {
    const wb = XLSX.utils.book_new();
    const aoa = [
      [
        "Número de Identificación del Proveedor/Vendedor",
        "Nombre o Razón Social del Proveedor/Vendedor",
        "Fecha de Emisión del Comprobante",
        "Número de Timbrado",
        "Número del Comprobante",
        "Monto Gravado al 10% (IVA Incluido)",
        "Monto Gravado al 5% (IVA Incluido)",
        "Monto no Gravado o Exento",
        "Monto Total del Comprobante",
        "Condición de Compra",
      ],
      [
        NEW_SUPPLIER_RUC,
        "PARSE API TEST",
        "20/03/2026",
        "19253888",
        "001-088-0000100",
        11000,
        0,
        0,
        11000,
        "Contado",
      ],
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Hoja1");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const form = new FormData();
    form.append(
      "file",
      new Blob([buf], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
      "marangatu-test.xlsx",
    );
    const parseRes = await fetch(`${BASE}/api/rutinas/marangatu/parse`, {
      method: "POST",
      headers: {
        "sec-fetch-site": "same-origin",
        cookie: jar.header(),
      },
      body: form,
    });
    const parseData = await parseRes.json().catch(() => ({}));
    assert.equal(parseRes.status, 200, JSON.stringify(parseData));
    assert.equal(parseData.rowCount, 1);
    assert.ok(Array.isArray(parseData.rows));
    const parsed = parseMarangatuPurchaseSheet(parseData.rows);
    assert.equal(parsed[0]?.number, "001-088-0000100");
  }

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

  const OTHER_BASE = "80987655";
  const OTHER_RUC = `${OTHER_BASE}-${rucCheckDigit(OTHER_BASE)}`;
  const SVC_BASE = "80987656";
  const SVC_RUC = `${SVC_BASE}-${rucCheckDigit(SVC_BASE)}`;

  // Limpieza de corridas anteriores
  const oldParties = await prisma.party.findMany({
    where: {
      companyId: company.id,
      document: { in: [NEW_SUPPLIER_RUC, OTHER_RUC, SVC_RUC] },
    },
  });
  for (const p of oldParties) {
    const vouchers = await prisma.fiscalVoucher.findMany({
      where: { companyId: company.id, partyId: p.id },
      include: { journals: true },
    });
    for (const v of vouchers) {
      for (const j of v.journals) {
        await prisma.journalLine.deleteMany({ where: { journalId: j.id } });
        await prisma.journalEntry.delete({ where: { id: j.id } });
      }
      await prisma.fiscalVoucher.delete({ where: { id: v.id } });
    }
    await prisma.partyPresetLine.deleteMany({ where: { partyId: p.id } });
    await prisma.party.delete({ where: { id: p.id } });
  }

  const oldNums = [
    "001-088-0000001",
    "001-088-0000002",
    "001-088-0000077",
    "001-088-0000078",
    "001-088-0000091",
    "001-088-0000099",
  ];
  const oldV = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: company.id,
      kind: "PURCHASE",
      number: { in: oldNums },
    },
    include: { journals: true },
  });
  for (const v of oldV) {
    for (const j of v.journals) {
      await prisma.journalLine.deleteMany({ where: { journalId: j.id } });
      await prisma.journalEntry.delete({ where: { id: j.id } });
    }
    await prisma.fiscalVoucher.delete({ where: { id: v.id } });
  }

  const sheet = parseMarangatuPurchaseSheet([
    {
      "Número de Identificación del Proveedor/Vendedor": NEW_SUPPLIER_RUC,
      "Nombre o Razón Social del Proveedor/Vendedor": "PROVEEDOR AUTO MARANGATU",
      "Fecha de Emisión del Comprobante": "2026-03-20",
      "Número de Timbrado": "19253888",
      "Número del Comprobante": "001-088-0000001",
      CDC: CDC44,
      "Monto Gravado al 10% (IVA Incluido)": 110000,
      "Monto Gravado al 5% (IVA Incluido)": 0,
      "Monto no Gravado o Exento": 0,
      "Monto Total del Comprobante": 110000,
      "Condición de Compra": "Contado",
    },
  ]);
  const preview = previewMarangatuPurchases(sheet, {
    from: "2026-03-01",
    to: "2026-03-31",
  });
  assert.equal(preview[0].status, "ok");

  const created = await jsonFetch("/api/rutinas/marangatu/compras/process", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      periodFrom: "2026-03-01",
      periodTo: "2026-03-31",
      rows: [
        {
          rowNumber: preview[0].rowNumber,
          supplierDocument: preview[0].supplierDocument,
          supplierName: preview[0].supplierName,
          date: preview[0].date,
          timbrado: preview[0].timbrado,
          number: preview[0].number,
          cdc: preview[0].cdc,
          base10Inclusive: preview[0].base10Inclusive,
          base5Inclusive: preview[0].base5Inclusive,
          exempt: preview[0].exempt,
          cash: preview[0].cash,
        },
      ],
    },
  });
  assert.equal(created.res.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.summary.created, 1);
  assert.equal(created.data.results[0].status, "created");
  assert.equal(created.data.results[0].partyCreated, true);

  const party = await prisma.party.findFirst({
    where: { companyId: company.id, document: NEW_SUPPLIER_RUC, active: true },
    include: { presetLines: true },
  });
  assert.ok(party);
  assert.equal(party!.kind, "SUPPLIER");
  assert.equal(party!.name, "PROVEEDOR AUTO MARANGATU");
  // Asientos predeterminados (Personas): contado + crédito
  assert.ok(
    party!.presetLines.length >= 2,
    `esperaba asientos predeterminados, got ${party!.presetLines.length}`,
  );
  const modes = new Set(party!.presetLines.map((l) => l.mode));
  assert.ok(modes.has("PURCHASE_CASH"), "preset contado");
  assert.ok(modes.has("PURCHASE_CREDIT"), "preset crédito");
  assert.match(
    String(created.data.results[0].message),
    /asientos predeterminados/i,
  );
  assert.match(String(created.data.results[0].message), /mercader/i);

  const voucher = await prisma.fiscalVoucher.findUnique({
    where: { id: created.data.results[0].purchaseId },
    include: { journals: { include: { lines: true } } },
  });
  assert.ok(voucher);
  assert.equal(voucher!.kind, "PURCHASE");
  assert.equal(voucher!.number, "001-088-0000001");
  assert.equal(voucher!.stampType, "ELECTRONICO");
  assert.equal(voucher!.cdc, CDC44);
  assert.equal(Number(voucher!.base10), 100000);
  assert.equal(Number(voucher!.vat10), 10000);
  assert.equal(Number(voucher!.total), 110000);
  assert.equal(voucher!.journals.length, 0);
  assert.ok(Array.isArray(voucher!.proposedJournal));
  assert.ok((voucher!.proposedJournal as unknown[]).length >= 2);
  assert.match(String(voucher!.observation || ""), /mercader/i);
  assert.match(String(created.data.results[0].message), /borrador/i);
  assert.equal(created.data.results[0].posted, false);

  const merchPreset = await prisma.partyPresetLine.findFirst({
    where: { partyId: party!.id, mode: "PURCHASE_CASH", role: "GRAVADAS_10" },
    include: { account: true },
  });
  assert.ok(merchPreset?.account?.code.startsWith("01."));

  // Columna AC = S → asiento de servicio (gasto) en Persona y factura
  const svcCreated = await jsonFetch("/api/rutinas/marangatu/compras/process", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      periodFrom: "2026-03-01",
      periodTo: "2026-03-31",
      rows: [
        {
          rowNumber: 88,
          supplierDocument: SVC_RUC,
          supplierName: "PROVEEDOR SERVICIO MARANGATU",
          date: "2026-03-21",
          timbrado: "19253888",
          number: "001-088-0000099",
          cdc: null,
          base10Inclusive: 110000,
          base5Inclusive: 0,
          exempt: 0,
          cash: true,
          journalFamily: "GASTO",
        },
      ],
    },
  });
  assert.equal(svcCreated.res.status, 200, JSON.stringify(svcCreated.data));
  assert.equal(svcCreated.data.summary.created, 1);
  assert.equal(svcCreated.data.results[0].partyCreated, true);
  assert.match(String(svcCreated.data.results[0].message), /servicio/i);

  const svcParty = await prisma.party.findFirst({
    where: { companyId: company.id, document: SVC_RUC, active: true },
    include: {
      presetLines: { include: { account: true } },
    },
  });
  assert.ok(svcParty);
  const svcGrav = svcParty!.presetLines.find(
    (l) => l.mode === "PURCHASE_CASH" && l.role === "GRAVADAS_10",
  );
  const svcIva = svcParty!.presetLines.find(
    (l) => l.mode === "PURCHASE_CASH" && l.role === "IVA_10",
  );
  assert.ok(svcGrav?.account?.code.startsWith("11."));
  assert.equal(inferPurchaseFamilyFromAccountCode(svcGrav?.account?.code), "GASTO");
  assert.ok(svcIva, "IVA 10 debajo de gravada");
  assert.ok(
    (svcGrav!.sortOrder ?? 0) < (svcIva!.sortOrder ?? 0),
    "orden empresa: gravada antes que IVA",
  );

  const companyGasto = await prisma.companyPresetLine.findFirst({
    where: {
      companyId: company.id,
      mode: "PURCHASE_CASH",
      role: "GRAVADAS_10",
      family: "GASTO",
    },
  });
  if (companyGasto) {
    assert.equal(
      svcGrav!.accountId,
      companyGasto.accountId,
      "proveedor hereda cuenta de gasto de la empresa",
    );
    assert.equal(svcGrav!.sortOrder, companyGasto.sortOrder);
  }

  const svcVoucher = await prisma.fiscalVoucher.findUnique({
    where: { id: svcCreated.data.results[0].purchaseId },
    include: {
      journals: { include: { lines: { include: { account: true } } } },
    },
  });
  assert.ok(svcVoucher);
  assert.match(String(svcVoucher!.observation || ""), /servicio/i);
  assert.equal(svcVoucher!.journals.length, 0);
  assert.ok(Array.isArray(svcVoucher!.proposedJournal));
  const proposedLines = svcVoucher!.proposedJournal as Array<{
    debit: number;
    memo?: string | null;
    account?: { code?: string } | null;
  }>;
  const debitCodes = proposedLines
    .filter((l) => Number(l.debit) > 0)
    .map((l) => String(l.account?.code || ""));
  assert.ok(
    debitCodes.some((c) => c.startsWith("11.")),
    `esperaba cuenta de gasto en debe, got ${debitCodes.join(",")}`,
  );
  const debitMemos = proposedLines
    .filter((l) => Number(l.debit) > 0)
    .map((l) => String(l.memo || ""));
  const iGrav = debitMemos.indexOf("GRAVADAS_10");
  const iIva = debitMemos.indexOf("IVA_10");
  assert.ok(iGrav >= 0 && iIva >= 0, `memos debe: ${debitMemos.join(",")}`);
  assert.ok(iGrav < iIva, "en asiento propuesto, gravada antes que IVA");

  // Duplicado: mismo timbrado + RUC + número (aunque cambie la fecha)
  const dup = await jsonFetch("/api/rutinas/marangatu/compras/process", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      periodFrom: "2026-03-01",
      periodTo: "2026-03-31",
      rows: [
        {
          rowNumber: 99,
          supplierDocument: NEW_SUPPLIER_RUC,
          supplierName: "PROVEEDOR AUTO MARANGATU",
          date: "2026-03-25",
          timbrado: "19253888",
          number: "001-088-0000001",
          cdc: CDC44,
          base10Inclusive: 110000,
          base5Inclusive: 0,
          exempt: 0,
          cash: true,
        },
      ],
    },
  });
  assert.equal(dup.res.status, 200, JSON.stringify(dup.data));
  assert.equal(dup.data.summary.duplicates, 1);
  assert.equal(dup.data.results[0].status, "duplicate");
  assert.match(
    String(dup.data.results[0].message),
    /timbrado.*RUC.*n[uú]mero/i,
  );

  // Duplicado en el mismo lote (dos filas idénticas en clave)
  const batchDup = await jsonFetch("/api/rutinas/marangatu/compras/process", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      periodFrom: "2026-03-01",
      periodTo: "2026-03-31",
      rows: [
        {
          rowNumber: 10,
          supplierDocument: OTHER_RUC,
          supplierName: "OTRO PROVEEDOR BATCH",
          date: "2026-03-18",
          timbrado: "19253888",
          number: "001-088-0000091",
          cdc: null,
          base10Inclusive: 11000,
          base5Inclusive: 0,
          exempt: 0,
          cash: true,
        },
        {
          rowNumber: 11,
          supplierDocument: OTHER_RUC,
          supplierName: "OTRO PROVEEDOR BATCH",
          date: "2026-03-19",
          timbrado: "19253888",
          number: "001-088-0000091",
          cdc: null,
          base10Inclusive: 11000,
          base5Inclusive: 0,
          exempt: 0,
          cash: true,
        },
      ],
    },
  });
  assert.equal(batchDup.res.status, 200, JSON.stringify(batchDup.data));
  assert.equal(batchDup.data.summary.created, 1);
  assert.equal(batchDup.data.summary.duplicates, 1);
  assert.equal(batchDup.data.results[0].status, "created");
  assert.equal(batchDup.data.results[1].status, "duplicate");
  assert.match(String(batchDup.data.results[1].message), /lote/i);

  // Mismo número/timbrado pero otro RUC → no es duplicado
  const otherRucSameNum = await jsonFetch(
    "/api/rutinas/marangatu/compras/process",
    {
      method: "POST",
      cookie: jar.header(),
      body: {
        companyId: company.id,
        periodFrom: "2026-03-01",
        periodTo: "2026-03-31",
        rows: [
          {
            rowNumber: 12,
            supplierDocument: OTHER_RUC,
            supplierName: "OTRO PROVEEDOR BATCH",
            date: "2026-03-20",
            timbrado: "19253888",
            number: "001-088-0000001",
            cdc: null,
            base10Inclusive: 11000,
            base5Inclusive: 0,
            exempt: 0,
            cash: true,
          },
        ],
      },
    },
  );
  assert.equal(
    otherRucSameNum.res.status,
    200,
    JSON.stringify(otherRucSameNum.data),
  );
  assert.equal(otherRucSameNum.data.summary.created, 1);
  assert.equal(otherRucSameNum.data.results[0].status, "created");

  // Origen MANUAL (sin CDC) → timbrado Manual; proveedor ya existe
  const noCdc = await jsonFetch("/api/rutinas/marangatu/compras/process", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      periodFrom: "2026-03-01",
      periodTo: "2026-03-31",
      rows: [
        {
          rowNumber: 3,
          supplierDocument: NEW_SUPPLIER_RUC,
          supplierName: "PROVEEDOR AUTO MARANGATU",
          date: "2026-03-21",
          timbrado: "19253888",
          number: "001-088-0000002",
          cdc: null,
          base10Inclusive: 55000,
          base5Inclusive: 0,
          exempt: 0,
          cash: false,
          origin: "MANUAL",
          journalFamily: "MERCADERIA",
        },
      ],
    },
  });
  assert.equal(noCdc.res.status, 200, JSON.stringify(noCdc.data));
  assert.equal(noCdc.data.summary.created, 1);
  assert.equal(noCdc.data.results[0].partyCreated, false);
  const v2 = await prisma.fiscalVoucher.findUnique({
    where: { id: noCdc.data.results[0].purchaseId },
  });
  assert.equal(v2!.stampType, "MANUAL");
  assert.equal(v2!.cash, false);
  assert.equal(v2!.installments, 1);

  // processAs POSTED → crea asiento contabilizado (sin proposedJournal)
  const postedImport = await jsonFetch(
    "/api/rutinas/marangatu/compras/process",
    {
      method: "POST",
      cookie: jar.header(),
      body: {
        companyId: company.id,
        periodFrom: "2026-03-01",
        periodTo: "2026-03-31",
        processAs: "POSTED",
        rows: [
          {
            rowNumber: 77,
            supplierDocument: NEW_SUPPLIER_RUC,
            supplierName: "PROVEEDOR AUTO MARANGATU",
            date: "2026-03-22",
            timbrado: "19253888",
            number: "001-088-0000077",
            cdc: null,
            base10Inclusive: 22000,
            base5Inclusive: 0,
            exempt: 0,
            cash: true,
            origin: "MANUAL",
            journalFamily: "MERCADERIA",
          },
        ],
      },
    },
  );
  assert.equal(postedImport.res.status, 200, JSON.stringify(postedImport.data));
  assert.equal(postedImport.data.summary.created, 1);
  assert.equal(postedImport.data.results[0].posted, true);
  assert.match(String(postedImport.data.results[0].message), /contabilizada/i);
  const vPosted = await prisma.fiscalVoucher.findUnique({
    where: { id: postedImport.data.results[0].purchaseId },
    include: { journals: { include: { lines: true } } },
  });
  assert.ok(vPosted);
  assert.equal(vPosted!.proposedJournal, null);
  assert.equal(vPosted!.journals.length, 1);
  assert.equal(vPosted!.journals[0].status, "POSTED");
  assert.ok(vPosted!.journals[0].number != null);
  assert.ok(vPosted!.journals[0].lines.length >= 2);
  const debit = vPosted!.journals[0].lines.reduce(
    (s, l) => s + Number(l.debit),
    0,
  );
  const credit = vPosted!.journals[0].lines.reduce(
    (s, l) => s + Number(l.credit),
    0,
  );
  assert.equal(debit, credit);
  assert.equal(debit, 22000);

  // Sin processAs → sigue siendo borrador (default)
  const defaultDraft = await jsonFetch(
    "/api/rutinas/marangatu/compras/process",
    {
      method: "POST",
      cookie: jar.header(),
      body: {
        companyId: company.id,
        periodFrom: "2026-03-01",
        periodTo: "2026-03-31",
        rows: [
          {
            rowNumber: 78,
            supplierDocument: NEW_SUPPLIER_RUC,
            supplierName: "PROVEEDOR AUTO MARANGATU",
            date: "2026-03-23",
            timbrado: "19253888",
            number: "001-088-0000078",
            cdc: null,
            base10Inclusive: 11000,
            base5Inclusive: 0,
            exempt: 0,
            cash: true,
            origin: "MANUAL",
          },
        ],
      },
    },
  );
  assert.equal(defaultDraft.res.status, 200, JSON.stringify(defaultDraft.data));
  assert.equal(defaultDraft.data.results[0].posted, false);
  const vDraft = await prisma.fiscalVoucher.findUnique({
    where: { id: defaultDraft.data.results[0].purchaseId },
    include: { journals: true },
  });
  assert.equal(vDraft!.journals.length, 0);
  assert.ok(Array.isArray(vDraft!.proposedJournal));

  // Fecha fuera del periodo del filtro → error (no crea)
  const outPeriod = await jsonFetch("/api/rutinas/marangatu/compras/process", {
    method: "POST",
    cookie: jar.header(),
    body: {
      companyId: company.id,
      periodFrom: "2026-01-01",
      periodTo: "2026-01-31",
      rows: [
        {
          rowNumber: 50,
          supplierDocument: NEW_SUPPLIER_RUC,
          supplierName: "PROVEEDOR AUTO MARANGATU",
          date: "2026-03-22",
          timbrado: "19253888",
          number: "001-088-0000050",
          cdc: null,
          base10Inclusive: 11000,
          base5Inclusive: 0,
          exempt: 0,
          cash: true,
        },
      ],
    },
  });
  assert.equal(outPeriod.res.status, 200, JSON.stringify(outPeriod.data));
  assert.equal(outPeriod.data.summary.errors, 1);
  assert.equal(outPeriod.data.results[0].status, "error");
  assert.match(String(outPeriod.data.results[0].message), /fuera del periodo/i);

  // Rechazo sin permiso / datos inválidos
  const bad = await jsonFetch("/api/rutinas/marangatu/compras/process", {
    method: "POST",
    cookie: jar.header(),
    body: { companyId: company.id, rows: [] },
  });
  assert.equal(bad.res.status, 400);

  // Excel round-trip de encabezados
  const wb = XLSX.utils.book_new();
  const aoa = [
    [
      "Número de Identificación del Proveedor/Vendedor",
      "Nombre o Razón Social del Proveedor/Vendedor",
      "Fecha de Emisión del Comprobante",
      "Número de Timbrado",
      "Número del Comprobante",
      "Monto Gravado al 10% (IVA Incluido)",
      "Monto Gravado al 5% (IVA Incluido)",
      "Monto no Gravado o Exento",
      "Monto Total del Comprobante",
      "Condición de Compra",
    ],
    [
      NEW_SUPPLIER_RUC,
      "XLSX TEST",
      "22/03/2026",
      "19253888",
      "001-088-0000099",
      11000,
      0,
      0,
      11000,
      "Contado",
    ],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), "Hoja1");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  const parsedWb = XLSX.read(buf, { type: "buffer", cellDates: true });
  const json = XLSX.utils.sheet_to_json(parsedWb.Sheets[parsedWb.SheetNames[0]], {
    defval: "",
    raw: true,
  }) as Record<string, unknown>[];
  const fromXlsx = parseMarangatuPurchaseSheet(json);
  assert.equal(fromXlsx.length, 1);
  assert.equal(fromXlsx[0].number, "001-088-0000099");
  assert.equal(fromXlsx[0].date, "2026-03-22");

  console.log("OK http: process crea borrador + proveedor + duplicado + sin CDC");
}

async function main() {
  assertUnit();
  assertUiWiring();
  await assertHttp();
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
