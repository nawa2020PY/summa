import {
  buildReportPdf,
  formatReportAmount,
  pageModeFrom,
  type ReportHeader,
  type ReportPageMode,
} from "@/lib/report-pdf";
import type { PurchaseBookRow } from "@/lib/purchase-vat-book";

type PurchaseTotals = {
  taxed10: number;
  taxed5: number;
  vat10: number;
  vat5: number;
  exempt: number;
  taxableBase: number;
  total: number;
};

const amountColumns = {
  taxed10: { label: "GRAV. 10%", weight: 52, align: "right" as const },
  taxed5: { label: "GRAV. 5%", weight: 50, align: "right" as const },
  vat10: { label: "IVA 10%", weight: 48, align: "right" as const },
  vat5: { label: "IVA 5%", weight: 46, align: "right" as const },
  exempt: { label: "EXENTAS", weight: 50, align: "right" as const },
  base: { label: "BASE IMP.", weight: 50, align: "right" as const },
  total: { label: "TOTAL", weight: 56, align: "right" as const },
};

export function buildPurchaseBookPdf(args: {
  header: ReportHeader;
  rows: PurchaseBookRow[];
  totals: PurchaseTotals;
  encabezado?: string;
  pageMode?: ReportPageMode | string | null;
}) {
  return buildReportPdf({
    title: "LIBRO COMPRAS",
    header: args.header,
    encabezado: args.encabezado || "MOSTRAR_TODO",
    pageMode: pageModeFrom(typeof args.pageMode === "string" ? args.pageMode : args.pageMode || "hide"),
    groups: [
      { label: "DIA-MES", span: 1 },
      { label: "DOCUMENTO", span: 1 },
      { label: "TIMB.", span: 1 },
      { label: "PROVEEDOR", span: 3 },
      { label: "COND.", span: 1 },
      { label: "VALORES DE COMPRAS", span: 7 },
    ],
    columns: [
      { label: "DIA-MES", weight: 38, align: "center" },
      { label: "DOCUMENTO", weight: 84, align: "center" },
      { label: "TIMB.", weight: 52, align: "center" },
      { label: "RAZÓN SOCIAL", weight: 140, align: "left" },
      { label: "RUC", weight: 48, align: "center" },
      { label: "DV", weight: 18, align: "center" },
      { label: "COND.", weight: 28, align: "center" },
      amountColumns.taxed10,
      amountColumns.taxed5,
      amountColumns.vat10,
      amountColumns.vat5,
      amountColumns.exempt,
      amountColumns.base,
      amountColumns.total,
    ],
    rows: args.rows.map((row) => [
      row.dayMonth,
      row.document,
      row.timbrado,
      row.supplierName,
      row.supplierRuc,
      row.supplierDv,
      row.condition,
      formatReportAmount(row.taxed10),
      formatReportAmount(row.taxed5),
      formatReportAmount(row.vat10),
      formatReportAmount(row.vat5),
      formatReportAmount(row.exempt),
      formatReportAmount(row.taxableBase),
      formatReportAmount(row.total),
    ]),
    totalSpan: 7,
    totalValues: [
      formatReportAmount(args.totals.taxed10),
      formatReportAmount(args.totals.taxed5),
      formatReportAmount(args.totals.vat10),
      formatReportAmount(args.totals.vat5),
      formatReportAmount(args.totals.exempt),
      formatReportAmount(args.totals.taxableBase),
      formatReportAmount(args.totals.total),
    ],
  });
}
