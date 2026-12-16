import type { buildOpenInvoices } from "@/lib/open-invoices";
import { buildReportPdf, type ReportHeader, type ReportPageMode } from "@/lib/report-pdf";
import { formatBookDate } from "@/lib/purchase-vat-book";
import { formatCurrencyReportAmount, reportCurrencyDecimals } from "@/lib/money";
import { currencyBookXlsxStyles } from "@/lib/purchase-book-xlsx-styles";
import XLSX from "@/lib/xlsx-vendor";

type Report = ReturnType<typeof buildOpenInvoices>;

export function openInvoicesPdf(
  title: string, subtitle: string, header: ReportHeader, report: Report, pageMode: ReportPageMode,
  layout?: { wide?: boolean; amountStart?: number },
) {
  return buildReportPdf({
    title, subtitle, header, pageMode, bodyGrid: false, orientation: layout?.wide ? "landscape-a3" : undefined,
    columns: report.headings.map((label, index) => ({
      label, weight: report.weights[index], align: index >= (layout?.amountStart ?? report.headings.length - 3) ? "right" : "left",
    })),
    groups: report.headings.map((label) => ({ label, span: 1 })),
    rows: report.rows.map(({ cells, span, band, currency, keepWithNext }) => ({
      cells: cells.map((cell, index) => typeof cell === "number"
        ? formatCurrencyReportAmount(cell, index === cells.length - 1 ? "PYG" : currency) : cell),
      span, grid: band, keepWithNext, separator: span === report.headings.length,
    })),
    totalLabel: "TOTAL GENERAL", totalSpan: report.headings.length - 1, totalValues: [formatCurrencyReportAmount(report.total)],
  });
}

export function openInvoicesXlsx(title: string, subtitle: string, header: ReportHeader, report: Report) {
  const count = report.headings.length;
  const lastColumn = XLSX.utils.encode_col(count - 1);
  const totalsRow = report.rows.length + 8;
  const merges = [1, 2, 3, 4, 5, 6].map((row) => `A${row}:${lastColumn}${row}`);
  const bands = new Set([totalsRow]);
  const rows = report.rows.map(({ cells, span, band }, index) => {
    const row = index + 8;
    if (span && span > 1) merges.push(`A${row}:${XLSX.utils.encode_col(span - 1)}${row}`);
    if (band) bands.add(row);
    return span ? [cells[0], ...Array<string>(span - 1).fill(""), ...cells.slice(1)] : cells;
  });
  merges.push(`A${totalsRow}:${XLSX.utils.encode_col(count - 2)}${totalsRow}`);
  const sheet = XLSX.utils.aoa_to_sheet([
    [title], [subtitle],
    [`1. Identificador del Contribuyente · ${header.legalName} · RUC ${header.ruc}`],
    [`2. Período Fiscal · Desde ${formatBookDate(header.desde)} · Hasta ${formatBookDate(header.hasta)}`],
    [`3. Representante Legal · ${header.representativeName}`],
    [`4. Identificador del Contador · ${header.accountantName} · RUC ${header.accountantDocument}`],
    report.headings, ...rows,
    ["TOTAL GENERAL", ...Array<string>(count - 2).fill(""), report.total],
  ]);
  sheet["!cols"] = report.weights.map((weight) => ({ width: Math.max(12, Math.round(weight / 5)) }));
  sheet["!merges"] = merges.map(XLSX.utils.decode_range);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, title);
  const zip = XLSX.CFB.read(XLSX.write(book, { type: "buffer" }), { type: "buffer" });
  const entry = XLSX.CFB.find(zip, "/xl/worksheets/sheet1.xml");
  const styles = XLSX.CFB.find(zip, "/xl/styles.xml");
  const xml = Buffer.from(entry.content).toString("utf8").replace(
    /<c r="([A-Z]+)(\d+)"/g, (tag, column: string, index: string) => {
      const row = Number(index);
      const numeric = typeof sheet[`${column}${row}`]?.v === "number";
      const foreign = numeric && column !== lastColumn &&
        reportCurrencyDecimals(report.rows[row - 8]?.currency) === 2;
      const numberStyle = bands.has(row) ? (foreign ? 14 : 9) : (foreign ? 13 : 7);
      const style = row === 1 ? 2 : row === 2 ? 3 : row < 7 ? 6
        : row === 7 ? 4 : numeric ? numberStyle : bands.has(row) ? 8 : 6;
      return `${tag} s="${style}"`;
    },
  );
  entry.content = Buffer.from(xml);
  entry.size = entry.content.length;
  styles.content = Buffer.from(currencyBookXlsxStyles);
  styles.size = styles.content.length;
  return XLSX.CFB.write(zip, { type: "buffer", fileType: "zip", compression: true }) as Buffer;
}
