import assert from "node:assert/strict";
import { buildVatBookXlsx } from "../src/lib/vat-book-xlsx";
import XLSX from "../src/lib/xlsx-vendor";

const file = buildVatBookXlsx({
  header: {
    legalName: "CONTRIBUYENTE FICTICIO",
    ruc: "",
    representativeName: "",
    accountantName: "",
    accountantDocument: "",
    desde: "2026-01-01",
    hasta: "2026-12-31",
  },
  title: "LIBRO VENTAS",
  widths: Array.from({ length: 28 }, () => 10),
  amountEnd: 15,
  installmentsColumn: 18,
  firstHeader: ["FECHA"],
  secondHeader: [],
  rows: [Array.from({ length: 28 }, () => 100)],
});

const archive = XLSX.CFB.read(file, { type: "buffer" });
for (const path of ["/xl/styles.xml", "/xl/worksheets/sheet1.xml"]) {
  assert.equal(archive.FullPaths.filter((entry: string) => entry.endsWith(path)).length, 1, path);
}
const sheet = XLSX.read(file, { type: "buffer", cellStyles: true }).Sheets["LIBRO VENTAS"];
assert.equal(sheet.A1.v, "LIBRO VENTAS");
assert.equal(sheet.P8.v, 100);
assert.equal(sheet.P8.f, "SUM(P7:P7)");
assert.ok(sheet["!merges"]?.length);
