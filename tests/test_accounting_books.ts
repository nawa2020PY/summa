import assert from "node:assert/strict";
import { buildAccountingBook, documentType, type BookEntry, type BookFilters } from "../src/lib/accounting-books";
import { accountingBookPdf, accountingBookXlsx } from "../src/lib/accounting-book-exports";
import { DOCUMENT_TYPES, LEDGER_MODES } from "../src/lib/accounting-book-options";
import XLSX from "../src/lib/xlsx-vendor";

const filters: BookFilters = {
  from: "2026-12-01", to: "2026-12-31", type: "TODOS", branch: "", party: "", account: "",
  parentCode: "", includeClosing: true, group: "asiento", order: "fecha", initial: 8,
  mode: "detalle", description: "operacion",
};
const entry = (number: number, date: string, debit: number, credit: number, origin = "ASIENTO", kind = "NORMAL"): BookEntry => ({
  number, id: String(number), date, origin, kind, memo: "Movimiento de prueba", voucher: null, partyId: null,
  lines: [
    { accountId: "caja", code: "01.01.01", name: "Caja", debit, credit, memo: null, partyId: null },
    { accountId: "contra", code: "02.01.01", name: "Contrapartida", debit: credit, credit: debit, memo: null, partyId: null },
  ],
});
const entries = [
  entry(1, "2025-12-01", 100, 0),
  entry(2, "2026-12-01", 200, 0, "ASIENTO", "APERTURA"),
  entry(3, "2026-12-02", 100, 0, "VENTAS"),
  entry(4, "2026-12-02", 0, 30, "COMPRAS"),
  entry(5, "2026-12-23", 0, 20, "NC_VENTAS"),
  entry(6, "2026-12-31", 0, 10, "ASIENTO", "CIERRE"),
];

assert.equal(DOCUMENT_TYPES.length, 12);
assert.equal(documentType({ ...entries[2], origin: "NOTA_DEBITO" }), "ND_VENTAS");
const diary = buildAccountingBook("diario", entries, { ...filters, type: "VENTAS" });
assert.deepEqual(diary.rows[1].cells, ["0000008", "Caja", "01.01.01", 100, 0]);
assert.deepEqual(diary.rows.at(-1)?.cells, ["TOTAL GENERAL", 100, 100]);

const head = {
  legalName: "CONTRIBUYENTE FICTICIO", ruc: "", representativeName: "", accountantName: "",
  accountantDocument: "", desde: filters.from, hasta: filters.to,
};
for (const { value: mode } of LEDGER_MODES) {
  const result = buildAccountingBook("mayor", entries, { ...filters, account: "caja", mode, includeClosing: false });
  assert.equal(result.rows[0].cells.at(-1), 200, mode);
  assert.deepEqual(result.rows.at(-1)?.cells, ["TOTAL ACUMULADO", 100, 50, 250], mode);
  assert.equal(result.rows.length, { detalle: 5, general: 2, fecha: 4, mes: 3 }[mode], mode);
  const pdf = accountingBookPdf("mayor", head, result, "", "MOSTRAR_TODO", "pages");
  assert.match(pdf.toString("latin1"), /MediaBox \[0 0 595\.28 841\.89\]/);
  const bytes = accountingBookXlsx("mayor", head, result, "");
  const zip = XLSX.CFB.read(bytes, { type: "buffer" });
  assert.equal(zip.FullPaths.filter((path: string) => path.endsWith("/xl/styles.xml")).length, 1);
  const sheet = XLSX.read(bytes, { type: "buffer" }).Sheets["LIBRO MAYOR"];
  assert.equal(sheet.A1.v, "LIBRO MAYOR");
  assert.equal(sheet[`${mode === "fecha" || mode === "mes" ? "F" : "G"}${result.rows.length + 7}`].v, 250);
}
const xlsx = XLSX.read(accountingBookXlsx("diario", head, diary, ""), { type: "buffer" });
const total = xlsx.Sheets["LIBRO DIARIO"][`E${diary.rows.length + 7}`];
assert.equal(total.v, 100);
assert.match(total.f, /^SUM\(E8:E\d+\)$/);

const journalPdf = accountingBookPdf("diario", head, diary, "", "MOSTRAR_TODO", "pages").toString("latin1");
const emptyJournalPdf = accountingBookPdf("diario", head, { ...diary, rows: [] }, "", "MOSTRAR_TODO", "pages").toString("latin1");
assert.ok(journalPdf.includes("Fecha: 02/12/2026"));
assert.equal(journalPdf.split(" l S").length - emptyJournalPdf.split(" l S").length, 1);
assert.equal(journalPdf.split(" re S").length, emptyJournalPdf.split(" re S").length);

const ledger = buildAccountingBook("mayor", entries, { ...filters, account: "caja" });
const generatedAt = new Date("2026-12-13T08:24:00Z");
const largeLedger = { ...ledger, rows: Array.from({ length: 55 }, () => ledger.rows).flat() };
const ledgerPdf = accountingBookPdf("mayor", head, largeLedger, "", "MOSTRAR_TODO", "hide", generatedAt).toString("latin1");
const pages = ledgerPdf.split("/Type /Page ").length - 1;
assert.ok(pages > 1);
assert.equal(ledgerPdf.split("Creado por SUMMA Fecha 13/12/2026 05:24").length - 1, pages);
assert.ok(!ledgerPdf.includes("GINA:"));
assert.match(ledgerPdf, /TOTAL ACUMULADO/);

assert.ok(!journalPdf.includes("(Transporte)"));
const multiPageDiary = {
  ...diary,
  rows: [
    ...Array.from({ length: 137 }, () => ({ cells: ["", "PARTIDA DE PRUEBA", "", 1, 2] })),
    { cells: ["TOTAL GENERAL", 137, 274], span: 3, band: true },
  ],
};
const multiPagePdf = accountingBookPdf("diario", head, multiPageDiary, "", "MOSTRAR_TODO", "pages").toString("latin1");
const statements = [...multiPagePdf.matchAll(/\nstream\r?\n([\s\S]*?)\r?\nendstream/g)].map((match) => match[1]);
assert.ok(statements.length >= 3);
let carriedDebit = 0;
for (const [index, statement] of statements.entries()) {
  const amounts = [...statement.matchAll(/\(Transporte\) Tj[\s\S]*?\((\d+)\) Tj[\s\S]*?\((\d+)\) Tj/g)]
    .map((match) => [Number(match[1]), Number(match[2])]);
  const expected: number[][] = [];
  if (index > 0) {
    expected.push([carriedDebit, carriedDebit * 2]);
    assert.ok(statement.indexOf("(Transporte)") < statement.indexOf("(ASIENTO)"));
  }
  carriedDebit += [...statement.matchAll(/\(PARTIDA DE PRUEBA\) Tj/g)].length;
  if (index < statements.length - 1) expected.push([carriedDebit, carriedDebit * 2]);
  assert.deepEqual(amounts, expected);
  if (index === statements.length - 1) assert.ok(statement.includes("(TOTAL GENERAL)"));
}
assert.equal(carriedDebit, 137);

const sampleVoucher = {
  kind: "PURCHASE", documentType: "FACTURA", number: "001-001-0000001", date: "2026-12-02",
  partyId: "test", creditNoteType: null, establishment: "001", cash: true,
  party: { document: "0000000-0", name: "PROVEEDOR FICTICIO" },
};
const withDocument = buildAccountingBook("diario", [
  { ...entries[3], voucher: sampleVoucher },
  { ...entries[4], voucher: { ...sampleVoucher, kind: "SALE", cash: false,
    party: { document: "", name: "CLIENTE FICTICIO" } } },
  { ...entries[5], voucher: { ...sampleVoucher, kind: "PURCHASE_CREDIT_NOTE", creditNoteType: "DESCUENTO" } },
], filters);
const descriptions = withDocument.rows.filter((row) => row.separator).map((row) => row.cells[0]);
assert.deepEqual(descriptions, [
  "DESCRIPCIÓN: COMPRA SEGÚN FACTURA CON. 001-001-0000001 0000000-0 PROVEEDOR FICTICIO",
  "DESCRIPCIÓN: VENTA SEGÚN FACTURA CRE. 001-001-0000001 CLIENTE FICTICIO",
  "DESCRIPCIÓN: DESCUENTO SEGÚN NOTA DE CRÉDITO 001-001-0000001 0000000-0 PROVEEDOR FICTICIO",
]);
const withDocumentPdf = accountingBookPdf("diario", head, withDocument, "", "MOSTRAR_TODO", "pages").toString("latin1");
assert.ok(withDocumentPdf.includes("0000000-0 PROVEEDOR FICTICIO"));
const withDocumentExcel = XLSX.read(accountingBookXlsx("diario", head, withDocument, ""), { type: "buffer" });
assert.ok(Object.values(withDocumentExcel.Sheets["LIBRO DIARIO"]).some((cell) => cell?.v === descriptions[0]));
