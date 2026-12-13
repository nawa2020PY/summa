import { formatBookDate, type PurchaseBookRow } from "@/lib/purchase-vat-book";
import { purchaseBookXlsxStyles } from "@/lib/purchase-book-xlsx-styles";
import type { ReportHeader } from "@/lib/report-pdf";
import XLSX from "@/lib/xlsx-vendor";

const widths = [
  10, 15, 15, 10, 40, 10, 10, 40, 10, 5, 15, 15, 15, 15, 15, 15, 15, 20,
  5, 10, 10, 12, 10, 40, 40, 20, 35, 35, 35, 20, 30,
];

type ExcelPurchaseRow = PurchaseBookRow & {
  series: string | null;
  cdc: string | null;
  dueDate: Date | null;
  installments: number | null;
  observation: string | null;
  accountCodes: string[];
  rounding: number;
  branch: string;
};

const stampLabels: Record<string, string> = {
  ELECTRONICO: "ELECTRÓNICO",
  ELECTRONICO_NO_VERIFICADO: "ELECTRÓNICO (NO VERIFICADO)",
};

export function buildPurchaseBookXlsx(
  header: ReportHeader,
  rows: ExcelPurchaseRow[],
  fiscalCurrency: boolean,
) {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["LIBRO COMPRAS"],
    [`CONTRIBUYENTE: ${header.legalName} · RUC: ${header.ruc}`],
    [`PERIODO: ${formatBookDate(header.desde)} - ${formatBookDate(header.hasta)}`],
    [],
    [
      "FECHA", "TIPO TIMBRADO", "DOCUMENTO", "SERIE", "CDC DOCUMENTO", "TIMB.", "VENC.",
      "PROVEEDOR", "", "", "VALORES DE COMPRAS", "", "", "", "", "", "", "",
      "MON.", "CONDICIÓN", "CUOTAS", "VENC. CUOTA", "TIPO", "OBSERVACIÓN", "CUENTAS CONTABLES",
      "FORMULARIO 145", "MOTIVOS INCLUSIÓN", "DETALLES INCLUSIÓN", "MOTIVO ANULADO",
      "Nº CASILLA 120", "SUCURSAL",
    ],
    ["", "", "", "", "", "", "", "RAZÓN SOCIAL", "RUC", "DV", "GRAV. 10%", "GRAV. 5%",
      "IVA 10%", "IVA 5%", "EXENTAS", "BASE IMP.", "REDONDEO", "TOTAL"],
    ...rows.map((row) => {
      const currency = fiscalCurrency ? "PYG" : row.currency;
      return [
        formatBookDate(row.date), stampLabels[row.stampType || ""] || row.stampType || "",
        row.document, row.series || "", row.cdc || "", row.timbrado, "",
        row.supplierName, row.supplierRuc, row.supplierDv, row.taxed10, row.taxed5,
        row.vat10, row.vat5, row.exempt, row.taxableBase, row.rounding, row.total,
        currency === "PYG" ? "G$" : currency === "USD" ? "U$" : currency,
        row.condition, row.installments ?? "", formatBookDate(row.dueDate?.toISOString() || ""),
        row.form120 || "", row.observation || "", row.accountCodes.join(", "), row.form145 || "",
        "", "", "", "", row.branch,
      ];
    }),
  ]);

  const totalRow = rows.length + 7;
  const footerRow = totalRow + 2;
  const mergedHeaders = ["A1:AE1", "A2:AE2", "A3:AE3", "H5:J5", "K5:R5"];
  const vertical = [..."ABCDEFG", ...Array.from({ length: 13 }, (_, i) => XLSX.utils.encode_col(i + 18))];
  sheet["!merges"] = [
    ...mergedHeaders,
    ...vertical.map((col) => `${col}5:${col}6`),
    `A${footerRow}:AE${footerRow}`,
  ].map(XLSX.utils.decode_range);
  sheet["!cols"] = widths.map((width) => ({ width }));
  sheet["!rows"] = Array.from({ length: footerRow }, (_, index) => ({
    hpt: index === 0 ? 30 : index === 1 || index === 2 || index === 4 || index === 5 ? 20 : 15,
  }));
  sheet["!ref"] = `A1:AE${footerRow}`;
  sheet[`A${footerRow}`] = { t: "s", v: "Creado por SUMMA" };

  for (let col = 0; col < widths.length; col++) {
    const letter = XLSX.utils.encode_col(col);
    for (const row of [4, 5, 6, totalRow, totalRow + 1]) {
      const address = `${letter}${row}`;
      sheet[address] ??= { t: "s", v: "" };
    }
    if (col >= 10 && col <= 17) {
      let value = 0;
      for (let row = 7; row < totalRow; row++) value += Number(sheet[`${letter}${row}`].v);
      sheet[`${letter}${totalRow}`] = rows.length
        ? { t: "n", f: `SUM(${letter}7:${letter}${totalRow - 1})`, v: value }
        : { t: "n", v: 0 };
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "LIBRO COMPRAS");
  // La escritura comunitaria de SheetJS no serializa estilos de celda personalizados.
  // Se conservan los estilos del modelo en el paquete XLSX que genera SheetJS.
  const archive = XLSX.CFB.read(XLSX.write(workbook, { type: "buffer" }), { type: "buffer" });
  const sheetPath = "xl/worksheets/sheet1.xml";
  const sheetEntry = XLSX.CFB.find(archive, `/${sheetPath}`);
  const xml = Buffer.from(sheetEntry.content).toString("utf8").replace(
    /<c r="([A-Z]+)(\d+)"/g,
    (tag, col: string, index: string) => {
      const row = Number(index);
      const isAmount = col.length === 1 && col >= "K" && col <= "R";
      const style = row === 1 ? 2
        : row <= 3 ? 3
        : row === 4 ? 1
        : row <= 6 ? 4
        : row < totalRow ? (isAmount || col === "U" ? 7 : 6)
        : row === totalRow ? (isAmount ? 9 : col === "U" ? 10 : 8)
        : row < footerRow ? 11 : 12;
      return `${tag} s="${style}"`;
    },
  );
  XLSX.CFB.utils.cfb_add(archive, sheetPath, Buffer.from(xml));
  XLSX.CFB.utils.cfb_add(archive, "xl/styles.xml", Buffer.from(purchaseBookXlsxStyles));
  return XLSX.CFB.write(archive, { type: "buffer", fileType: "zip", compression: true }) as Buffer;
}
