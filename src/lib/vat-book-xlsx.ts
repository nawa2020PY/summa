import { formatBookDate } from "@/lib/purchase-vat-book";
import { reportCurrencyDecimals } from "@/lib/money";
import { currencyBookXlsxStyles } from "@/lib/purchase-book-xlsx-styles";
import type { ReportHeader } from "@/lib/report-pdf";
import XLSX from "@/lib/xlsx-vendor";

export type VatBookExcelDetails = {
  series: string | null;
  cdc: string | null;
  dueDate: Date | null;
  installments: number | null;
  observation: string | null;
  accountCodes: string[];
  branch: string;
};

const stampLabels: Record<string, string> = {
  ELECTRONICO: "ELECTRÓNICO",
  ELECTRONICO_NO_VERIFICADO: "ELECTRÓNICO (NO VERIFICADO)",
};

export function formatBookStamp(stamp: string | null) {
  return stamp ? stampLabels[stamp] || stamp : "";
}

export function formatBookCurrency(currency: string) {
  return currency === "PYG" ? "G$" : currency === "USD" ? "U$" : currency;
}

export function buildVatBookXlsx({
  header, title, widths, amountEnd, installmentsColumn, firstHeader, secondHeader, rows, currencies = [],
}: {
  header: ReportHeader;
  title: string;
  widths: number[];
  amountEnd: number;
  installmentsColumn: number;
  firstHeader: string[];
  secondHeader: string[];
  rows: (string | number)[][];
  currencies?: string[];
}) {
  const sheet = XLSX.utils.aoa_to_sheet([
    [title],
    [`CONTRIBUYENTE: ${header.legalName} · RUC: ${header.ruc}`],
    [`PERIODO: ${formatBookDate(header.desde)} - ${formatBookDate(header.hasta)}`],
    [],
    firstHeader,
    secondHeader,
    ...rows,
  ]);

  const totalRow = rows.length + 7;
  const hasForeign = currencies.some((code) => reportCurrencyDecimals(code) === 2);
  const footerRow = totalRow + 2;
  const lastColumn = XLSX.utils.encode_col(widths.length - 1);
  const installmentsLetter = XLSX.utils.encode_col(installmentsColumn);
  const lastAmount = XLSX.utils.encode_col(amountEnd);
  const mergedHeaders = [`A1:${lastColumn}1`, `A2:${lastColumn}2`, `A3:${lastColumn}3`,
    "H5:J5", `K5:${lastAmount}5`];
  const vertical = [..."ABCDEFG", ...Array.from({ length: widths.length - amountEnd - 1 }, (_, i) => XLSX.utils.encode_col(i + amountEnd + 1))];
  sheet["!merges"] = [
    ...mergedHeaders,
    ...vertical.map((col) => `${col}5:${col}6`),
    `A${footerRow}:${lastColumn}${footerRow}`,
  ].map(XLSX.utils.decode_range);
  sheet["!cols"] = widths.map((width) => ({ width }));
  sheet["!rows"] = Array.from({ length: footerRow }, (_, index) => ({
    hpt: index === 0 ? 30 : index === 1 || index === 2 || index === 4 || index === 5 ? 20 : 15,
  }));
  sheet["!ref"] = `A1:${lastColumn}${footerRow}`;
  sheet[`A${footerRow}`] = { t: "s", v: "Creado por SUMMA" };

  for (let col = 0; col < widths.length; col++) {
    const letter = XLSX.utils.encode_col(col);
    for (const row of [4, 5, 6, totalRow, totalRow + 1]) {
      const address = `${letter}${row}`;
      sheet[address] ??= { t: "s", v: "" };
    }
    if (col >= 10 && col <= amountEnd) {
      let value = 0;
      for (let row = 7; row < totalRow; row++) value += Number(sheet[`${letter}${row}`].v);
      sheet[`${letter}${totalRow}`] = rows.length
        ? { t: "n", f: `SUM(${letter}7:${letter}${totalRow - 1})`, v: value }
        : { t: "n", v: 0 };
    }
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, title);
  // La escritura comunitaria de SheetJS no serializa estilos de celda personalizados.
  // Se conservan los estilos del modelo en el paquete XLSX que genera SheetJS.
  const archive = XLSX.CFB.read(XLSX.write(workbook, { type: "buffer" }), { type: "buffer" });
  const sheetEntry = XLSX.CFB.find(archive, "/xl/worksheets/sheet1.xml");
  const stylesEntry = XLSX.CFB.find(archive, "/xl/styles.xml");
  const xml = Buffer.from(sheetEntry.content).toString("utf8").replace(
    /<c r="([A-Z]+)(\d+)"/g,
    (tag, col: string, index: string) => {
      const row = Number(index);
      const amountColumn = XLSX.utils.decode_col(col);
      const isAmount = amountColumn >= 10 && amountColumn <= amountEnd;
      const foreign = isAmount && reportCurrencyDecimals(currencies[row - 7]) === 2;
      const style = row === 1 ? 2
        : row <= 3 ? 3
        : row === 4 ? 1
        : row <= 6 ? 4
        : row < totalRow ? (foreign ? 13 : isAmount || col === installmentsLetter ? 7 : 6)
        : row === totalRow ? (isAmount ? (hasForeign ? 14 : 9) : col === installmentsLetter ? 10 : 8)
        : row < footerRow ? 11 : 12;
      return `${tag} s="${style}"`;
    },
  );
  // Actualizar las partes existentes evita rutas duplicadas en el ZIP.
  sheetEntry.content = Buffer.from(xml);
  sheetEntry.size = sheetEntry.content.length;
  stylesEntry.content = Buffer.from(currencyBookXlsxStyles);
  stylesEntry.size = stylesEntry.content.length;
  return XLSX.CFB.write(archive, { type: "buffer", fileType: "zip", compression: true }) as Buffer;
}
