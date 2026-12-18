import { normalizeHeader, parseMarangatuDate, parseMoneyPy } from "@/lib/marangatu-compras";
import { normalizeInvoiceNumber } from "@/lib/sales";
import { normalizeRuc } from "@/lib/ruc";

export function previewMarangatuWithholdings(
  rows: Record<string, unknown>[],
  period: { from: string; to: string },
) {
  const seen = new Set<string>();
  return rows.map((raw, index) => {
    const fields = Object.fromEntries(Object.entries(raw).map(([key, value]) => [normalizeHeader(key), value]));
    const text = (key: string) => String(fields[key] ?? "").trim();
    const date = parseMarangatuDate(fields["FECHA EMISION"]) ?? "";
    const validDate = !!date && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
    const companyRuc = normalizeRuc(text("RUC INFORMADO")).formatted ?? "";
    const customerRuc = normalizeRuc(text("RUC INFORMANTE")).formatted ?? "";
    const number = normalizeInvoiceNumber(text("COMPROBANTE")) ?? "";
    const sourceInvoice = text("COMPROBANTE VENTA");
    const invoice = normalizeInvoiceNumber(sourceInvoice) ?? "";
    const timbrado = text("TIMBRADO");
    const withheld = parseMoneyPy(fields["RETENIDO IVA"]);
    let status: "ok" | "skip" | "error" | "duplicate" = "ok";
    let message = "";
    if (!("RETENIDO IVA" in fields) || !("RUC INFORMANTE" in fields) || !("RUC INFORMADO" in fields)) {
      status = "error";
      message = "La planilla no tiene los encabezados de Retenciones Recibidas.";
    } else if (normalizeHeader(text("TIPO")) !== "RETENCION" || normalizeHeader(text("ESTADO")) !== "ACEPTADO") {
      status = "skip";
      message = "Solo se importan retenciones aceptadas.";
    } else if (!validDate || !companyRuc || !customerRuc || !text("INFORMANTE") || !number ||
               !/^\d{8}$/.test(timbrado) || withheld <= 0 || (sourceInvoice && !invoice)) {
      status = "error";
      message = "Revisá fecha, RUC, comprobantes, timbrado e IVA retenido.";
    } else if (date < period.from || date > period.to) {
      status = "skip";
      message = "Fuera del período seleccionado.";
    } else {
      const key = JSON.stringify([customerRuc, timbrado, number]);
      if (seen.has(key)) {
        status = "duplicate";
        message = "Retención repetida en la planilla.";
      } else {
        seen.add(key);
      }
    }
    return {
      rowNumber: index + 2, date, companyRuc, customerRuc, customerName: text("INFORMANTE"),
      number, timbrado, invoice, withheld, status, message,
    };
  });
}

