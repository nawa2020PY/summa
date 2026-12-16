import type { VoucherKind } from "@prisma/client";
import { isSaleCreditNoteStamp, isSaleInvoiceStamp } from "@/lib/stamps";

export function stampDocument(code: string): { kind: VoucherKind; documentType?: string } | undefined {
  if (isSaleInvoiceStamp(code)) return { kind: "SALE" };
  if (isSaleCreditNoteStamp(code)) return { kind: "SALE_CREDIT_NOTE" };
  if (["8", "16"].includes(code)) return { kind: "ISSUED_WITHHOLDING" };
  if (["12", "21", "15020"].includes(code)) return { kind: "PURCHASE", documentType: "AUTOFACTURA" };
  return undefined;
}

export function stampSeries(establishment: string, point: string) {
  return `${establishment.padStart(3, "0")}-${point.padStart(3, "0")}`;
}
