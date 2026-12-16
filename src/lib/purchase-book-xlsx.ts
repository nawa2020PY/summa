import { formatBookDate, type PurchaseBookRow } from "@/lib/purchase-vat-book";
import type { ReportHeader } from "@/lib/report-pdf";
import { buildVatBookXlsx, formatBookCurrency, formatBookStamp, type VatBookExcelDetails } from "@/lib/vat-book-xlsx";

const widths = [
  10, 15, 15, 10, 40, 10, 10, 40, 10, 5, 15, 15, 15, 15, 15, 15, 15, 20,
  5, 10, 10, 12, 10, 40, 40, 20, 35, 35, 35, 20, 30,
];

export function buildPurchaseBookXlsx(
  header: ReportHeader,
  rows: (PurchaseBookRow & VatBookExcelDetails)[],
  fiscalCurrency: boolean,
) {
  return buildVatBookXlsx({
    header,
    title: "LIBRO COMPRAS",
    widths,
    amountEnd: 17,
    installmentsColumn: 20,
    firstHeader: [
      "FECHA", "TIPO TIMBRADO", "DOCUMENTO", "SERIE", "CDC DOCUMENTO", "TIMB.", "VENC.",
      "PROVEEDOR", "", "", "VALORES DE COMPRAS", "", "", "", "", "", "", "",
      "MON.", "CONDICIÓN", "CUOTAS", "VENC. CUOTA", "TIPO", "OBSERVACIÓN", "CUENTAS CONTABLES",
      "FORMULARIO 145", "MOTIVOS INCLUSIÓN", "DETALLES INCLUSIÓN", "MOTIVO ANULADO",
      "Nº CASILLA 120", "SUCURSAL",
    ],
    secondHeader: ["", "", "", "", "", "", "", "RAZÓN SOCIAL", "RUC", "DV", "GRAV. 10%", "GRAV. 5%",
      "IVA 10%", "IVA 5%", "EXENTAS", "BASE IMP.", "REDONDEO", "TOTAL"],
    currencies: rows.map((row) => fiscalCurrency ? "PYG" : row.currency),
    rows: rows.map((row) => {
      return [
        formatBookDate(row.date), formatBookStamp(row.stampType),
        row.document, row.series || "", row.cdc || "", row.timbrado, "",
        row.supplierName, row.supplierRuc, row.supplierDv, row.taxed10, row.taxed5,
        row.vat10, row.vat5, row.exempt, row.taxableBase, row.rounding, row.total,
        formatBookCurrency(fiscalCurrency ? "PYG" : row.currency),
        row.condition, row.installments ?? "", formatBookDate(row.dueDate?.toISOString() || ""),
        row.form120 || "", row.observation || "", row.accountCodes.join(", "), row.form145 || "",
        "", "", "", "", row.branch,
      ];
    }),
  });
}
