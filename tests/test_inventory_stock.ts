import assert from "node:assert/strict";
import XLSX from "../src/lib/xlsx-vendor";
import { buildInventoryStockTemplate, readInventoryStock } from "../src/lib/inventory-stock-xlsx";
import { inventoryStockHeaders, reconcileInventoryStock } from "../src/lib/inventory-stock";
import { buildFinancialStatements, fiscalPeriods } from "../src/lib/financial-statements";
import { buildFinancialStatementPdf } from "../src/lib/financial-statements-pdf";
import { buildFinancialStatementsXlsx } from "../src/lib/financial-statements-xlsx";

const template = buildInventoryStockTemplate();
assert.deepEqual(readInventoryStock(template), []);
const book = XLSX.read(template, { type: "buffer" });
const sheet = book.Sheets.Existencias;
assert.deepEqual(XLSX.utils.sheet_to_json(sheet, { header: 1 }), [[...inventoryStockHeaders]]);
XLSX.utils.sheet_add_aoa(sheet, [
  ["001", "Producto de prueba", "UN", 2.5, 250.41],
  ["002", "Otro producto", "UN", 1, 0.005],
], { origin: "A2" });
const bytes = () => XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
const rows = readInventoryStock(bytes());
assert.equal(rows[0].code, "001");
assert.equal(rows[0].amount, 626.03);
assert.equal(rows[1].amount, 0.01);
const stock = { id: "fixture", filename: "existencias.xlsx", rows };
const ledger = [
  { code: "01.01.04.01.01", name: "Mercaderías", opening: 600, debit: 0, credit: 0 },
  { code: "01.01.04.02.01", name: "Mercaderías Turismo", opening: 25, debit: 0, credit: 0 },
  { code: "01.01.04.03.01", name: "Productos terminados", opening: 200, debit: 0, credit: 0 },
  { code: "03.01.01.01", name: "Capital", opening: -825, debit: 0, credit: 0 },
];
const report = buildFinancialStatements({ closed: true, rows: ledger }, { closed: false, rows: [] });
assert.deepEqual(reconcileInventoryStock(stock, report.trial), { reported: 626.04, accounting: 625, difference: 1.04 });

const periods = fiscalPeriods("2026-01-01", "2026-12-31")!;
const company = { legalName: "Prueba", ruc: "123-4", representativeName: "", accountantName: "", accountantDocument: "", auditorName: "", auditorDocument: "" };
const pdf = buildFinancialStatementPdf("inventory", company, periods, report, {}, stock).toString("latin1");
assert.match(pdf, /Producto de prueba/);
assert.match(pdf, /existencias\.xlsx/);
const inventoryBook = XLSX.read(buildFinancialStatementsXlsx(company, periods, report, {}, stock), { type: "buffer" }).Sheets["LIBRO INVENTARIO"];
assert.ok(Object.values(inventoryBook).some((cell) => cell?.v === "Producto de prueba"));
assert.ok(Object.values(inventoryBook).some((cell) => cell?.v === 1.04));
XLSX.utils.sheet_add_aoa(sheet, [["001", "Duplicado", "UN", 1, 100]], { origin: "A4" });
assert.throws(() => readInventoryStock(bytes()), /repetido/);
sheet.D4 = { t: "n", v: 1, f: "1+0" };
assert.throws(() => readInventoryStock(bytes()), /sin fórmulas/);
assert.throws(() => readInventoryStock(Buffer.from("archivo inválido")), /XLSX/);
