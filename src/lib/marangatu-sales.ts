import { normalizeHeader, parseMarangatuDate } from "@/lib/marangatu-compras";
import { parseMoneyInput } from "@/lib/money";
import { normalizeInvoiceNumber } from "@/lib/purchases";

export function validImportDate(date: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date;
}

export function parseMarangatuSales(rows: Record<string, unknown>[], from: string, to: string) {
  return rows.flatMap((raw, index) => {
    const cells = new Map(Object.entries(raw).map(([key, value]) => [normalizeHeader(key), value]));
    const cell = (key: string) => cells.get(key);
    const text = (key: string) => String(cell(key) ?? "").trim();
    if (!["VENTAS", "VENTA"].includes(normalizeHeader(text("TIPO DE REGISTRO"))) ||
        normalizeHeader(text("TIPO DE COMPROBANTE")) !== "FACTURA") return [];
    const date = parseMarangatuDate(cell("FECHA DE EMISION")) ?? "";
    if (validImportDate(date) && (date < from || date > to)) return [];

    const rawNumber = text("NUMERO DE COMPROBANTE");
    const number = normalizeInvoiceNumber(rawNumber) ?? rawNumber;
    const timbrado = text("TIMBRADO DEL COMPROBANTE");
    const readAmount = (key: string, optional = true) => {
      if (optional && !text(key)) return 0;
      return parseMoneyInput(text(key)) ?? NaN;
    };
    const gross10 = readAmount("MONTO GRAVADO 10");
    const gross5 = readAmount("MONTO GRAVADO 5");
    const vat10 = readAmount("IVA 10");
    const vat5 = readAmount("IVA 5");
    const exempt = readAmount("MONTO NO GRAVADO EXENTO");
    const total = readAmount("TOTAL COMPROBANTE", false);
    const condition = normalizeHeader(text("CONDICION DE LA OPERACION"));
    const cash = ["CONTADO", "1"].includes(condition);
    const foreignFlag = normalizeHeader(text("OPERACION EN MONEDA EXTRANJERA"));
    const foreign = ["SI", "S"].includes(foreignFlag);
    const foreignKnown = foreign || ["NO", "N"].includes(foreignFlag);
    const issue = !validImportDate(date) ? "Fecha de emisión inválida."
      : !normalizeInvoiceNumber(rawNumber) ? "Número de factura inválido."
      : !/^\d{8}$/.test(timbrado) ? "El timbrado debe tener 8 dígitos."
      : !cash && !["CREDITO", "2"].includes(condition) ? "Condición de venta inválida."
      : ![gross10, gross5, vat10, vat5, exempt, total].every((value) => Number.isSafeInteger(value) && value >= 0)
        || total <= 0 || vat10 > gross10 || vat5 > gross5 || gross10 + gross5 + exempt !== total
        ? "Revisá las gravadas, el IVA y el total en guaraníes."
      : "";

    return [{
      rowNumber: Number(raw.__ROW_NUMBER) || index + 2, date, number, timbrado, cash, foreign, foreignKnown,
      customerName: text("NOMBRE O RAZON SOCIAL DEL INFORMADO"),
      customerDocument: text("RUC N DE IDENTIFICACION DEL INFORMADO"),
      customerType: normalizeHeader(text("TIPO DE IDENTIFICACION DEL INFORMADO")),
      informant: text("RUC DEL INFORMANTE"), cdc: text("CDC"),
      dueDate: parseMarangatuDate(cell("FECHA DE VENCIMIENTO")),
      base10: gross10 - vat10, vat10, base5: gross5 - vat5, vat5, exempt,
      total: Number.isFinite(total) ? total : null, issue,
    }];
  });
}

export type MarangatuSaleRow = ReturnType<typeof parseMarangatuSales>[number];
export type MarangatuSalePreviewRow = Pick<MarangatuSaleRow, "rowNumber" | "date" | "number" | "timbrado" |
  "customerName" | "customerDocument" | "cash" | "foreign" | "total"> & {
    status: "ok" | "error" | "duplicate" | "draft" | "posted";
    message: string;
  };
