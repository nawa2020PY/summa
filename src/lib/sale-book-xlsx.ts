import { formatBookDate } from "@/lib/purchase-vat-book";
import type { ReportHeader } from "@/lib/report-pdf";
import type { SaleBookRow } from "@/lib/sale-vat-book";
import { buildVatBookXlsx, formatBookCurrency, formatBookStamp, type VatBookExcelDetails } from "@/lib/vat-book-xlsx";

const widths = [
  10, 15, 15, 10, 40, 10, 10, 40, 10, 5, 15, 15, 15, 15, 15, 20,
  5, 10, 10, 12, 40, 40, 20, 35, 35, 16, 20, 30,
];

type ExcelSaleRow = SaleBookRow & VatBookExcelDetails & {
  stampExpiry: string;
  form120: string | null;
};

export function buildSaleBookXlsx(
  header: ReportHeader,
  rows: ExcelSaleRow[],
  fiscalCurrency: boolean,
) {
  return buildVatBookXlsx({
    header,
    title: "LIBRO VENTAS",
    widths,
    amountEnd: 15,
    installmentsColumn: 18,
    firstHeader: [
      "FECHA", "TIPO TIMBRADO", "DOCUMENTO", "SERIE", "CDC DOCUMENTO", "TIMB.", "VENC.",
      "CLIENTE", "", "", "VALORES DE VENTAS", "", "", "", "", "",
      "MON.", "CONDICIÓN", "CUOTAS", "VENC. CUOTA", "OBSERVACIÓN", "CUENTAS CONTABLES",
      "FORMULARIO 145", "MOTIVOS INCLUSIÓN", "DETALLES INCLUSIÓN", "MOTIVO ANULADO",
      "FORMULARIO 120", "SUCURSAL",
    ],
    secondHeader: ["", "", "", "", "", "", "", "RAZÓN SOCIAL", "RUC", "DV", "GRAV. 10%", "GRAV. 5%",
      "IVA 10%", "IVA 5%", "EXENTAS", "TOTAL"],
    currencies: rows.map((row) => fiscalCurrency ? "PYG" : row.currency),
    rows: rows.map((row) => [
      formatBookDate(row.date), formatBookStamp(row.stampType),
      row.document, row.series || "", row.cdc || "", row.timbrado, formatBookDate(row.stampExpiry),
      row.customerName, row.customerRuc, row.customerDv, row.taxed10, row.taxed5,
      row.vat10, row.vat5, row.exempt, row.total,
      formatBookCurrency(fiscalCurrency ? "PYG" : row.currency),
      row.condition, row.installments ?? "", formatBookDate(row.dueDate?.toISOString() || ""),
      row.observation || "", row.accountCodes.join(", "), row.form145 || "",
      "", "", "", row.form120 || "", row.branch,
    ]),
  });
}
