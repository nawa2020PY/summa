import assert from "node:assert/strict";
import { buildFiscalDepreciationPdf, buildFiscalDepreciationXlsx, fiscalDepreciationRow } from "../src/lib/fiscal-depreciation";
import XLSX from "../src/lib/xlsx-vendor";

const line = {
  assetId: "asset", groupName: "Equipos", code: "EQ-01", description: "Equipo",
  coefficient: 1, residualPercent: 10, residualFiscal: 100, fiscalLifeYears: 5,
  remainingYears: 3, yearsDepreciated: 2, netInitialFiscal: 820, netInitialAccounting: 775,
  revaluedFiscal: 720, revaluedAccounting: 675, depreciationFiscal: 180, depreciationAccounting: 225,
  netFinalFiscal: 640, netFinalAccounting: 550,
};
const asset = { purchaseDate: "2025-03-20", fiscalCost: 1000, accountingCost: 1000, accountingLife: 4 };
const previous = [{
  from: "2025-01-01", to: "2025-12-31", netInitialFiscal: 1000, netInitialAccounting: 1000,
  depreciationFiscal: 180, depreciationAccounting: 225, netFinalFiscal: 820, netFinalAccounting: 775,
}];
const row = fiscalDepreciationRow(line, "2026-01-01", asset, previous);
assert.equal(row.cells.length, 22);
assert.equal(row.cells[3], null);
assert.equal(row.cells[11], 360);
assert.equal(row.cells[19], 45);
assert.equal(row.cells[20], 450);
assert.equal(row.cells[21], 550);
const incomplete = fiscalDepreciationRow(line, "2026-01-01", asset, []);
assert.equal(incomplete.cells[11], null);
assert.equal(incomplete.cells[20], null);
assert.equal(fiscalDepreciationRow(line, "2026-01-01", asset, [...previous, ...previous]).cells[11], null);
assert.equal(fiscalDepreciationRow({ ...line, coefficient: 1.2 }, "2026-01-01", asset, previous).cells[3], 1.2);
assert.equal(fiscalDepreciationRow({ ...line, depreciationAccounting: 0 }, "2026-01-01", asset, []).cells[19], 0);

const input = {
  header: { legalName: "DEMO", ruc: "123-4", desde: "2026-01-01", hasta: "2026-12-31",
    representativeName: "", accountantName: "", accountantDocument: "" },
  representativeDocument: "", form: "500", order: 10, status: "CONTABILIZADO",
  journalNumber: 25, journalDebit: 225, ledger: { net: 550, accumulated: 450, expense: 225 },
  rows: [row],
};
const bytes = buildFiscalDepreciationXlsx(input);
const sheet = XLSX.read(bytes, { type: "buffer" }).Sheets.Cuadro;
assert.equal(sheet.V11.v, 22);
assert.equal(sheet.L14.v, 360);
assert.equal(sheet.T14.v, 45);
assert.equal(sheet.V15.f, "SUM(V13:V14)");
assert.equal(sheet.A19.v, "Neto contable del cuadro menos Propiedad, Planta y Equipo del Balance General: 0 Gs.");
const unknown = XLSX.read(buildFiscalDepreciationXlsx({ ...input, rows: [incomplete] }), { type: "buffer" }).Sheets.Cuadro;
assert.equal(unknown.L14, undefined);
assert.equal(unknown.L15, undefined);
const pdf = buildFiscalDepreciationPdf(input).toString("latin1");
assert.ok(pdf.startsWith("%PDF-1.4"));
assert.ok(pdf.includes("VALORES CONTABLES"));
assert.ok(pdf.includes("1190.55"));
