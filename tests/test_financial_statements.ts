import assert from "node:assert/strict";
import { buildFinancialStatements, fiscalPeriods } from "../src/lib/financial-statements";
import { buildFinancialStatementPdf } from "../src/lib/financial-statements-pdf";
import { buildFinancialStatementsXlsx } from "../src/lib/financial-statements-xlsx";
import XLSX from "../src/lib/xlsx-vendor";

const periods = fiscalPeriods("2026-01-01", "2026-12-31");
assert.ok(periods);
assert.deepEqual(periods.previous, { from: "2025-01-01", to: "2025-12-31" });
assert.equal(fiscalPeriods("2026-01-01", "2027-01-01"), null);
assert.equal(fiscalPeriods("2026-02-29", "2026-12-31"), null);
assert.equal(fiscalPeriods("2024-02-29", "2024-06-30")?.previous.from, "2023-02-28");

const report = buildFinancialStatements({
  closed: false,
  rows: [
    { code: "01.01.01.02.01", name: "Caja", opening: 100, debit: 250, credit: 80 },
    { code: "03.01.01.01", name: "Capital", opening: -100, debit: 0, credit: 0 },
    { code: "04.01.01.01", name: "Ventas gravadas", opening: 0, debit: 0, credit: 250 },
    { code: "19", name: "Impuesto a la renta", opening: 0, debit: 80, credit: 0 },
  ],
}, {
  closed: true,
  rows: [
    { code: "01.01.01.02.01", name: "Caja", opening: 100, debit: 50, credit: 0 },
    { code: "03.01.01.01", name: "Capital", opening: -100, debit: 0, credit: 0 },
    { code: "04.01.01.01", name: "Ventas gravadas", opening: 0, debit: 0, credit: 50 },
  ],
});
assert.deepEqual(report.checks.current, { closed: false, difference: 0, unmapped: [] });
assert.deepEqual(report.checks.previous, { closed: true, difference: 0, unmapped: [] });
assert.equal(report.trial[0].closing, 270);
assert.equal(report.results.find(({ code }) => code === "20")?.current, 170);
assert.equal(report.balance.find(({ code }) => code === "03.03.02")?.previous, 50);
assert.deepEqual(buildFinancialStatements({
  closed: false, rows: [{ code: "99.01", name: "Cuenta sin asignación", opening: 0, debit: 10, credit: 0 }],
}, { closed: false, rows: [] }).checks.current.unmapped, ["99.01"]);

const bytes = buildFinancialStatementsXlsx({
  legalName: "CONTRIBUYENTE FICTICIO",
  ruc: "",
  representativeName: null,
  accountantName: null,
  accountantDocument: null,
  auditorName: null,
  auditorDocument: null,
}, periods, report, { policies: "Inventarios medidos al costo.", inventory: "Auxiliar de existencias al 31/12/2026." });
const workbook = XLSX.read(bytes, { type: "buffer" });
assert.deepEqual(workbook.SheetNames, ["B. GRAL", "E. RESUL.", "H.A. FLUJO", "F. EFECTIVO", "P. NETO", "NOTAS", "CONCILIACIÓN", "LIBRO INVENTARIO", "B. COMPROB."]);
const balance = workbook.Sheets["B. GRAL"];
const inventory = workbook.Sheets["LIBRO INVENTARIO"];
assert.equal(inventory.G15.v, 100);
assert.equal(inventory.H15.v, 270);
assert.ok(Object.values(inventory).some((cell) => cell?.v === "Auxiliar de existencias al 31/12/2026."));
const resultRow = 264;
assert.equal(balance[`G${resultRow}`].v, 170);
assert.match(balance[`G${resultRow}`].f ?? "", /^'E\. RESUL\.'!G\d+$/);
assert.equal(balance.G14.v, 270);
assert.equal(workbook.Sheets["B. COMPROB."].J14.v, 270);
const archive = XLSX.CFB.read(bytes, { type: "buffer" });
for (const [index, color] of [[1, "FF14A129"], [2, "FF80CA2E"]] as const) {
  const path = `/xl/worksheets/sheet${index}.xml`;
  assert.equal(archive.FullPaths.filter((name: string) => name.endsWith(path)).length, 1);
  const xml = Buffer.from(XLSX.CFB.find(archive, path).content).toString("utf8");
  assert.ok(xml.includes(`<tabColor rgb="${color}"/>`));
  assert.ok(xml.includes('r="A3" s="3"'));
  assert.ok(xml.includes('r="G19" s="8"'));
}
assert.ok(Buffer.from(XLSX.CFB.find(archive, "/xl/styles.xml").content).toString("utf8").includes("[Red]-#,##0"));


const identity = {
  legalName: "CONTRIBUYENTE FICTICIO",
  ruc: "",
  representativeName: "",
  accountantName: "",
  accountantDocument: "",
  auditor: { name: "AUDITOR FICTICIO", document: "" },
};
const inventoryPdf = buildFinancialStatementPdf("inventory", identity, periods, report, {
  inventory: "Auxiliar de existencias al 31/12/2026.",
}).toString("latin1");
assert.match(inventoryPdf, /LIBRO INVENTARIO/);
assert.match(inventoryPdf, /Auxiliar de existencias al 31\/12\/2026/);
assert.equal(report.inventory.results.find(({ code }) => code === "20")?.current, 170);
for (const [kind, title] of [
  ["trial", "BALANCE DE COMPROBACIÓN"],
  ["balance", "BALANCE GENERAL"],
  ["results", "ESTADO DE RESULTADOS"],
] as const) {
  const pdf = buildFinancialStatementPdf(kind, identity, periods, report);
  const body = pdf.toString("latin1");
  assert.ok(body.startsWith("%PDF-1.4"));
  assert.ok(body.includes(title.replace("Ó", "\\323")));
  assert.ok(body.includes("Identificador del Contribuyente"));
  if (kind !== "trial") {
    assert.ok(body.includes("AUDITOR FICTICIO"));
    assert.ok(body.includes("01/01/2025 al 31/12/2025"));
    assert.ok(body.split("/Type /Page ").length > 2);
  }
}

assert.deepEqual(report.cashChecks, { current: 0, previous: 0 });
assert.equal(report.cashAux.find(({ code }) => code === "13")?.current, 250);
assert.equal(report.cashFlow.find(({ code }) => code === "38")?.current, 270);
assert.equal(report.cashFlow.find(({ code }) => code === "38")?.previous, 150);
assert.equal(workbook.Sheets["F. EFECTIVO"].G14.f, "'H.A. FLUJO'!G13");
assert.equal(workbook.Sheets["F. EFECTIVO"].G42.v, 0);
assert.equal(workbook.Sheets["H.A. FLUJO"].G13.v, 250);
const flowPdf = buildFinancialStatementPdf("cashFlow", identity, periods, report).toString("latin1");
assert.ok(flowPdf.includes("ESTADO DE FLUJO DE EFECTIVO"));
assert.ok(flowPdf.includes("DIFERENCIA DE EFECTIVO CON BALANCE GENERAL"));

const equity = workbook.Sheets["P. NETO"];
assert.equal(equity.H26.v, 0);
assert.equal(equity.H39.v, 0);
assert.equal(equity.H25.v, 150);
assert.equal(equity.H38.v, 270);
assert.equal(equity.B38.f, "ROUND(SUM(B29:B37),2)");
assert.match(equity.H39.f ?? "", /^ROUND\(H38-'B\. GRAL'!G\d+,2\)$/);
const equityPdf = buildFinancialStatementPdf("equity", identity, periods, report).toString("latin1");
assert.ok(equityPdf.includes("ESTADO DE CAMBIOS DEL PATRIMONIO NETO"));
assert.ok(equityPdf.includes("DIFERENCIA CON BALANCE GENERAL"));

const movements = buildFinancialStatements({
  closed: true,
  equityTransfers: { dividends: 20, accumulated: 70 },
  rows: [
    { code: "03.01.01.01", name: "Capital", opening: -100, debit: 0, credit: 25 },
    { code: "03.02.01", name: "Reserva legal", opening: 0, debit: 0, credit: 5 },
    { code: "03.03.01", name: "Acumulados", opening: -30, debit: 25, credit: 70 },
    { code: "03.03.02", name: "Resultado", opening: -70, debit: 70, credit: 0 },
    { code: "19", name: "Impuesto a la renta", opening: 0, debit: 10, credit: 0 },
  ],
}, { closed: false, rows: [] }).equity.current;
assert.deepEqual(movements.find(({ code }) => code === "dividends")?.values, [0, 0, 0, 0, -20, 0, -20]);
assert.deepEqual(movements.find(({ code }) => code === "transfer")?.values, [0, 0, 0, 0, 70, -70, 0]);
assert.deepEqual(movements.find(({ code }) => code === "income")?.values, [0, 0, 0, 0, 0, -10, -10]);
assert.deepEqual(movements.find(({ code }) => code === "closing")?.values, [125, 5, 0, 0, 75, -10, 195]);

const notesSheet = workbook.Sheets.NOTAS;
assert.equal(notesSheet.A1.v, "ANEXO Nº 5");
assert.equal(notesSheet.G14.v, 170);
assert.equal(notesSheet.H14.v, 50);
assert.ok(Object.values(notesSheet).some((cell) => cell?.v === "Inventarios medidos al costo."));
assert.ok(Object.values(notesSheet).some((cell) => cell?.v === "Pendiente de completar"));
const notesPdf = buildFinancialStatementPdf("notes", identity, periods, report, {
  policies: "Inventarios medidos al costo. ".repeat(160),
}).toString("latin1");
assert.ok(notesPdf.includes("NOTAS A LOS ESTADOS FINANCIEROS"));
assert.ok(notesPdf.includes("Inventarios medidos al costo."));
assert.ok(notesPdf.includes("Pendiente de completar"));
assert.ok(notesPdf.split("/Type /Page ").length > 2);

assert.equal(workbook.Sheets["CONCILIACIÓN"].G24.v, 170);
assert.equal(workbook.Sheets["CONCILIACIÓN"].H24.v, 50);
assert.equal(workbook.Sheets["CONCILIACIÓN"].G26.v, 0);
assert.match(buildFinancialStatementPdf("reconciliation", identity, periods, report).toString("latin1"), /CUENTAS EXCLUIDAS/);

const excludedReport = buildFinancialStatements({
  closed: true,
  rows: [
    { code: "01.01.01", name: "Rubro imputado directamente", opening: 0, debit: 100, credit: 0 },
    { code: "99.01", name: "Cuenta fuera del modelo", opening: 0, debit: 0, credit: 100 },
  ],
}, { closed: false, rows: [] });
const reconciliation = excludedReport.reconciliation.current;
assert.equal(excludedReport.checks.current.difference, 0);
assert.equal(reconciliation.controls[3].amount, 0);
assert.equal(reconciliation.controls[8].amount, -100);
assert.equal(reconciliation.controls[11].amount, -100);
assert.deepEqual(reconciliation.excluded.map(({ reason, excludedAmount }) => [reason, excludedAmount]), [
  ["Imputación en un rubro calculado", 100],
  ["Cuenta sin rubro en el modelo", -100],
]);

const exchange = buildFinancialStatements({
  closed: true,
  cashExchange: { gain: 10, loss: 5, invalid: 1 },
  rows: [
    { code: "01.01.01.02.01", name: "Caja", opening: 100, debit: 160, credit: 35 },
    { code: "03.01.01.01", name: "Capital", opening: -100, debit: 0, credit: 0 },
    { code: "01.02.04.05", name: "Equipo", opening: 0, debit: 30, credit: 0 },
    { code: "02.01.02.01", name: "Préstamo", opening: 0, debit: 0, credit: 50 },
    { code: "04.01.01.01", name: "Ventas", opening: 0, debit: 0, credit: 100 },
    { code: "08.05", name: "Ganancias por diferencia de cambio", opening: 0, debit: 0, credit: 10 },
    { code: "13.04", name: "Pérdidas por diferencia de cambio", opening: 0, debit: 5, credit: 0 },
  ],
}, {
  closed: true,
  cashExchange: { gain: 0, loss: 3, invalid: 0 },
  rows: [
    { code: "01.01.01.02.01", name: "Caja", opening: 100, debit: 0, credit: 3 },
    { code: "03.01.01.01", name: "Capital", opening: -100, debit: 0, credit: 0 },
    { code: "13.04", name: "Pérdidas por diferencia de cambio", opening: 0, debit: 3, credit: 0 },
  ],
});
for (const [code, expected] of [
  ["20", 100], ["26", -30], ["33", 50], ["35", 5], ["36", 125], ["37", 100], ["38", 225],
] as const) assert.equal(exchange.cashFlow.find((row) => row.code === code)?.current, expected);
assert.equal(exchange.cashFlow.find(({ code }) => code === "35")?.previous, -3);
assert.equal(exchange.cashFlow.find(({ code }) => code === "38")?.previous, 97);
assert.deepEqual(exchange.cashChecks, { current: 0, previous: 0 });

const exchangeBook = XLSX.read(buildFinancialStatementsXlsx({
  legalName: "DEMO", ruc: "", representativeName: null, accountantName: null,
  accountantDocument: null, auditorName: null, auditorDocument: null,
}, periods, exchange), { type: "buffer" });
assert.equal(exchangeBook.Sheets["H.A. FLUJO"].G135.v, 10);
assert.equal(exchangeBook.Sheets["H.A. FLUJO"].G136.v, 5);
assert.equal(exchangeBook.Sheets["F. EFECTIVO"].G35.f, "'H.A. FLUJO'!G135-'H.A. FLUJO'!G136");
assert.equal(exchangeBook.Sheets["F. EFECTIVO"].G36.f, "G20+G26+G33+G35");
assert.equal(exchangeBook.Sheets["F. EFECTIVO"].G44.v, 1);

const banks = buildFinancialStatements({
  closed: false,
  rows: [
    { code: "01.01.01.04", name: "Bancos", opening: 50, debit: 0, credit: 0 },
    { code: "01.01.01.04.01", name: "Banco USD", opening: 150, debit: 0, credit: 0 },
    { code: "01.01.01.04.02", name: "Banco EUR", opening: 200, debit: 0, credit: 0 },
    { code: "03.01.01.01", name: "Capital", opening: -400, debit: 0, credit: 0 },
  ],
}, { closed: false, rows: [] });
assert.equal(banks.balance.find(({ code }) => code === "01.01.01.04")?.current, 400);
assert.equal(banks.cashFlow.find(({ code }) => code === "38")?.current, 400);
assert.deepEqual(banks.checks.current.unmapped, []);
assert.equal(banks.cashChecks.current, 0);
