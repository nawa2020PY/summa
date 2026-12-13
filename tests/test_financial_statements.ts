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
}, periods, report);
const workbook = XLSX.read(bytes, { type: "buffer" });
assert.deepEqual(workbook.SheetNames, ["B. GRAL", "E. RESUL.", "B. COMPROB."]);
const balance = workbook.Sheets["B. GRAL"];
const resultRow = 14 + report.balance.findIndex(({ code }) => code === "03.03.02");
assert.equal(balance[`G${resultRow}`].v, 170);
assert.match(balance[`G${resultRow}`].f ?? "", /^'E\. RESUL\.'!G\d+$/);
assert.equal(balance.G14.v, 270);
assert.equal(workbook.Sheets["B. COMPROB."].F4.v, 270);

const identity = {
  legalName: "CONTRIBUYENTE FICTICIO",
  ruc: "",
  representativeName: "",
  accountantName: "",
  accountantDocument: "",
  auditor: { name: "AUDITOR FICTICIO", document: "" },
};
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
