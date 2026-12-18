import { prisma } from "@/lib/db";
import { normalizeInvoiceNumber } from "@/lib/purchases";
import {
  documentCodesForSaleCreditNoteStampType,
  documentCodesForSaleStampType,
  isSaleCreditNoteStamp,
  isSaleInvoiceStamp,
  isCreditNoteStampActiveOn,
  isStampActiveOn,
  padStampPart,
} from "@/lib/stamps";

export { documentCodesForSaleStampType };

export const saleStampTypeByMedium: Readonly<Record<string, string>> = {
  "1": "AUTOIMPRESO", "3": "PREIMPRESO", "6": "VIRTUAL", "7": "ELECTRONICO",
};

export function stampCoversSaleNumber(stamp: { initialNumber: number; finalNumber: number | null }, serial: number) {
  return serial >= stamp.initialNumber && (stamp.finalNumber === null || serial <= stamp.finalNumber);
}

export async function saleStampError(args: {
  companyId: string;
  stampType: string;
  timbrado: string;
  number: string;
  date: string;
  stampId?: string | null;
  requireStampRange?: boolean;
}): Promise<string | null> {
  const number = normalizeInvoiceNumber(args.number);
  if (!number) return null;
  const [est, point, serial] = number.split("-");
  const codes = documentCodesForSaleStampType(args.stampType);
  const stamps = await prisma.stamp.findMany({
    where: {
      companyId: args.companyId,
      number: args.timbrado.trim(),
      documentTypeCode: { in: codes },
      ...(args.stampId ? { id: args.stampId } : {}),
    },
  });
  const match = stamps.find(
    (s) =>
      isSaleInvoiceStamp(s.documentTypeCode) &&
      (!args.requireStampRange || (saleStampTypeByMedium[s.generationMedium] === args.stampType &&
        stampCoversSaleNumber(s, Number(serial)))) &&
      isStampActiveOn(s, args.date) &&
      padStampPart(s.establishmentNumber) === est &&
      padStampPart(s.expeditionPointCode) === point,
  );
  if (!match) {
    return "Seleccioná un timbrado activo. El establecimiento y el punto deben coincidir con la factura.";
  }
  return null;
}

export async function saleCreditNoteStampError(args: {
  companyId: string;
  stampType: string;
  timbrado: string;
  number: string;
  date: string;
  stampId?: string | null;
}): Promise<string | null> {
  const number = normalizeInvoiceNumber(args.number);
  if (!number) return null;
  const [est, point] = number.split("-");
  const codes = documentCodesForSaleCreditNoteStampType(args.stampType);
  const stamps = await prisma.stamp.findMany({
    where: {
      companyId: args.companyId,
      number: args.timbrado.trim(),
      documentTypeCode: { in: codes },
      ...(args.stampId ? { id: args.stampId } : {}),
    },
  });
  const match = stamps.find(
    (s) =>
      isSaleCreditNoteStamp(s.documentTypeCode) &&
      isCreditNoteStampActiveOn(s, args.date) &&
      padStampPart(s.establishmentNumber) === est &&
      padStampPart(s.expeditionPointCode) === point,
  );
  if (!match) {
    return "Seleccioná un timbrado de nota de crédito activo. El establecimiento y el punto deben coincidir con la nota.";
  }
  return null;
}
