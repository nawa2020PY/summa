import { formatCurrencyReportAmount, reportCurrencyDecimals } from "@/lib/money";
import {
  buildReportPdf,
  pageModeFrom,
  type ReportHeader,
  type ReportPageMode,
} from "@/lib/report-pdf";
import type { PurchaseBookRow } from "@/lib/purchase-vat-book";
import type { SaleBookRow } from "@/lib/sale-vat-book";

type PurchaseTotals = {
  taxed10: number;
  taxed5: number;
  vat10: number;
  vat5: number;
  exempt: number;
  taxableBase: number;
  total: number;
};

type SaleTotals = {
  taxed10: number;
  taxed5: number;
  vat10: number;
  vat5: number;
  exempt: number;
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

export function buildSaleBookPdf(args: {
  header: ReportHeader;
  rows: SaleBookRow[];
  totals: SaleTotals;
  fiscalCurrency?: boolean;
  encabezado?: string;
  pageMode?: ReportPageMode | string | null;
}) {
  const totalCurrency = args.fiscalCurrency === false
    ? args.rows.find((row) => reportCurrencyDecimals(row.currency) === 2)?.currency : undefined;
  return buildReportPdf({
    title: "LIBRO VENTAS",
    subtitle: args.header.activity ? `ACTIVIDAD: ${args.header.activity}` : undefined,
    header: args.header,
    encabezado: args.encabezado || "MOSTRAR_TODO",
    pageMode: pageModeFrom(typeof args.pageMode === "string" ? args.pageMode : args.pageMode || "pages"),
    groups: [
      { label: "DIA-MES", span: 1 },
      { label: "DOCUMENTO", span: 1 },
      { label: "TIMB.", span: 1 },
      { label: "CLIENTE", span: 3 },
      { label: "COND.", span: 1 },
      { label: "VALORES DE VENTAS", span: 6 },
    ],
    columns: [
      { label: "DIA-MES", weight: 38, align: "center" },
      { label: "DOCUMENTO", weight: 88, align: "center" },
      { label: "TIMB.", weight: 54, align: "center" },
      { label: "RAZÓN SOCIAL", weight: 158, align: "left" },
      { label: "RUC", weight: 50, align: "center" },
      { label: "DV", weight: 20, align: "center" },
      { label: "COND.", weight: 30, align: "center" },
      amountColumns.taxed10,
      amountColumns.taxed5,
      amountColumns.vat10,
      amountColumns.vat5,
      amountColumns.exempt,
      amountColumns.total,
    ],
    rows: args.rows.map((row) => [
      row.dayMonth,
      row.document,
      row.timbrado,
      row.customerName,
      row.customerRuc,
      row.customerDv,
      row.condition,
      formatCurrencyReportAmount(row.taxed10, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.taxed5, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.vat10, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.vat5, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.exempt, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.total, args.fiscalCurrency === false ? row.currency : "PYG"),
    ]),
    totalSpan: 7,
    totalValues: [
      formatCurrencyReportAmount(args.totals.taxed10, totalCurrency),
      formatCurrencyReportAmount(args.totals.taxed5, totalCurrency),
      formatCurrencyReportAmount(args.totals.vat10, totalCurrency),
      formatCurrencyReportAmount(args.totals.vat5, totalCurrency),
      formatCurrencyReportAmount(args.totals.exempt, totalCurrency),
      formatCurrencyReportAmount(args.totals.total, totalCurrency),
    ],
  });
}

export function buildPurchaseBookPdf(args: {
  header: ReportHeader;
  rows: PurchaseBookRow[];
  totals: PurchaseTotals;
  fiscalCurrency?: boolean;
  encabezado?: string;
  pageMode?: ReportPageMode | string | null;
}) {
  const totalCurrency = args.fiscalCurrency === false
    ? args.rows.find((row) => reportCurrencyDecimals(row.currency) === 2)?.currency : undefined;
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
      formatCurrencyReportAmount(row.taxed10, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.taxed5, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.vat10, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.vat5, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.exempt, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.taxableBase, args.fiscalCurrency === false ? row.currency : "PYG"),
      formatCurrencyReportAmount(row.total, args.fiscalCurrency === false ? row.currency : "PYG"),
    ]),
    totalSpan: 7,
    totalValues: [
      formatCurrencyReportAmount(args.totals.taxed10, totalCurrency),
      formatCurrencyReportAmount(args.totals.taxed5, totalCurrency),
      formatCurrencyReportAmount(args.totals.vat10, totalCurrency),
      formatCurrencyReportAmount(args.totals.vat5, totalCurrency),
      formatCurrencyReportAmount(args.totals.exempt, totalCurrency),
      formatCurrencyReportAmount(args.totals.taxableBase, totalCurrency),
      formatCurrencyReportAmount(args.totals.total, totalCurrency),
    ],
  });
}
