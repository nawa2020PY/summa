import type { AccountingBook } from "@/lib/accounting-book-options";
import type { buildAccountingBook } from "@/lib/accounting-books";
import { buildReportPdf, type ReportHeader, type ReportColumn, type ReportPageMode } from "@/lib/report-pdf";
import { formatBookDate } from "@/lib/purchase-vat-book";
import { purchaseBookXlsxStyles } from "@/lib/purchase-book-xlsx-styles";
import XLSX from "@/lib/xlsx-vendor";

type Report = ReturnType<typeof buildAccountingBook>;
const titleOf = (kind: AccountingBook) => kind === "diario" ? "LIBRO DIARIO" : "LIBRO MAYOR";
const amount = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 2 });

export function accountingBookPdf(
  kind: AccountingBook, header: ReportHeader, report: Report, subtitle: string,
  encabezado: string, pageMode: ReportPageMode,
) {
  const first = kind === "diario" ? 3 : report.headings.length - 3;
  const weights = kind === "diario" ? [58, 225, 78, 77, 77]
    : report.headings.length === 7 ? [55, 73, 56, 151, 60, 60, 60] : [55, 73, 207, 60, 60, 60];
  const columns: ReportColumn[] = report.headings.map((label, i) => ({
    label, weight: weights[i], align: i >= first ? "right" : "left",
  }));
  return buildReportPdf({
    title: titleOf(kind), header, orientation: "portrait", bodyGrid: kind !== "diario", subtitle, encabezado, pageMode,
    columns, groups: report.headings.map((label) => ({ label, span: 1 })),
    rows: report.rows.map((row) => {
      const cells = row.cells.map((cell) => typeof cell === "number" ? amount.format(cell) : cell);
      return row.span ? { cells, span: row.span, separator: row.separator,
        center: kind === "diario" && String(cells[0]).startsWith("Fecha: ") } : cells;
    }),
    showTotal: false, totalSpan: first, totalValues: [],
  });
}

export function accountingBookXlsx(kind: AccountingBook, header: ReportHeader, report: Report, subtitle: string) {
  const firstAmount = kind === "diario" ? 3 : report.headings.length - 3;
  const last = report.headings.length - 1;
  const lastColumn = XLSX.utils.encode_col(last);
  const merges = [1, 2, 3, 4, 5, 6].map((row) => `A${row}:${lastColumn}${row}`);
  const bands = new Set<number>();
  const rows = report.rows.map(({ cells, span, band }, index) => {
    const row = index + 8;
    if (band) bands.add(row);
    if (span) merges.push(`A${row}:${XLSX.utils.encode_col(span - 1)}${row}`);
    return span ? [cells[0], ...Array<string>(span - 1).fill(""), ...cells.slice(1)] : cells;
  });
  const sheet = XLSX.utils.aoa_to_sheet([
    [titleOf(kind)],
    [subtitle],
    [`1. Identificación del Contribuyente: ${header.legalName} · RUC: ${header.ruc}`],
    [`2. Período Fiscal: ${formatBookDate(header.desde)} al ${formatBookDate(header.hasta)}`],
    [`3. Representante Legal: ${header.representativeName}`],
    [`4. Identificador del Contador: ${header.accountantName} ${header.accountantDocument}`.trim()],
    report.headings,
    ...rows,
  ]);
  const debitCol = XLSX.utils.encode_col(firstAmount);
  const creditCol = XLSX.utils.encode_col(firstAmount + 1);
  const balanceCol = XLSX.utils.encode_col(last);
  let openingRow = 0;
  for (const [index, item] of report.rows.entries()) {
    const row = index + 8;
    const label = String(item.cells[0]);
    if (kind === "diario") {
      if (label === "TOTAL GENERAL" && row > 8) {
        for (const col of [debitCol, creditCol]) sheet[`${col}${row}`].f = `SUM(${col}8:${col}${row - 1})`;
      }
      continue;
    }
    if (item.band && label.startsWith("CUENTA:")) {
      openingRow = row;
    } else if (!item.band) {
      sheet[`${balanceCol}${row}`].f = `${balanceCol}${row - 1}+${debitCol}${row}-${creditCol}${row}`;
    } else if (label === "TOTAL ACUMULADO" && row > openingRow + 1) {
      for (const col of [debitCol, creditCol]) sheet[`${col}${row}`].f = `SUM(${col}${openingRow + 1}:${col}${row - 1})`;
      sheet[`${balanceCol}${row}`].f = `${balanceCol}${row - 1}`;
    }
  }
  const widths = kind === "diario" ? [13, 56, 20, 19, 19] : last === 6
    ? [14, 20, 18, 57, 19, 19, 19] : [14, 20, 57, 19, 19, 19];
  sheet["!cols"] = widths.map((width) => ({ width }));
  sheet["!merges"] = merges.map(XLSX.utils.decode_range);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, titleOf(kind));

  const zip = XLSX.CFB.read(XLSX.write(book, { type: "buffer" }), { type: "buffer" });
  const entry = XLSX.CFB.find(zip, "/xl/worksheets/sheet1.xml");
  const styles = XLSX.CFB.find(zip, "/xl/styles.xml");
  const xml = Buffer.from(entry.content).toString("utf8").replace(
    /<c r="([A-Z]+)(\d+)"/g, (tag, column: string, index: string) => {
      const row = Number(index);
      const number = typeof sheet[`${column}${row}`]?.v === "number" && XLSX.utils.decode_col(column) >= firstAmount;
      const style = row === 1 ? 2 : row === 2 ? 3 : row < 7 ? 6
        : row === 7 ? 4 : bands.has(row) ? (number ? 9 : 8) : number ? 7 : 6;
      return `${tag} s="${style}"`;
    },
  );
  entry.content = Buffer.from(xml);
  entry.size = entry.content.length;
  styles.content = Buffer.from(purchaseBookXlsxStyles);
  styles.size = styles.content.length;
  return XLSX.CFB.write(zip, { type: "buffer", fileType: "zip", compression: true }) as Buffer;
}
