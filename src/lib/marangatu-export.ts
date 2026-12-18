import { Prisma } from "@prisma/client";

export type MarangatuType = "compras" | "ventas";

export const marangatuStamps = {
  compras: [
    { kind: "PURCHASE", stampType: { in: ["MANUAL", "AUTOIMPRESO"] } },
    { kind: "SALE_CREDIT_NOTE", stampType: { in: ["AUTOIMPRESO", "PREIMPRESO"] } },
  ],
  ventas: [
    { kind: "SALE", stampType: { in: ["AUTOIMPRESO", "PREIMPRESO"] } },
    { kind: "PURCHASE_CREDIT_NOTE", stampType: "MANUAL" },
  ],
} satisfies Record<MarangatuType, Prisma.FiscalVoucherWhereInput[]>;

export const marangatuSelect = {
  id: true, companyId: true, kind: true, date: true, stampType: true,
  documentType: true, timbrado: true, number: true, currency: true, exchangeRate: true, cash: true,
  base10: true, vat10: true, base5: true, vat5: true, exempt: true, total: true,
  party: { select: { companyId: true, name: true, document: true, docType: true } },
  journals: { select: { companyId: true, status: true } },
  relatedVoucher: {
    select: { companyId: true, kind: true, number: true, timbrado: true, partyId: true },
  },
  partyId: true,
} satisfies Prisma.FiscalVoucherSelect;

type Voucher = Prisma.FiscalVoucherGetPayload<{ select: typeof marangatuSelect }>;
export type TaxFlags = [string, string, string];

export function rucWithoutDv(value: string) {
  return /^([0-9]{1,19})(?:-[0-9])?$/.exec(value.trim())?.[1];
}

const stampPattern = /^[0-9]{8}$/;
const numberPattern = /^[0-9]{3}-[0-9]{3}-[0-9]{7,8}$/;

export function prepareMarangatuRow(voucher: Voucher, type: MarangatuType, taxes: TaxFlags) {
  const purchases = type === "compras";
  const credit = voucher.kind === "SALE_CREDIT_NOTE" || voucher.kind === "PURCHASE_CREDIT_NOTE";
  const party = voucher.party?.companyId === voucher.companyId ? voucher.party : null;
  const [year, month, day] = voucher.date.toISOString().slice(0, 10).split("-");
  const date = [day, month, year].join("/");
  const voided = voucher.kind === "SALE" && !voucher.journals.some((j) =>
    j.companyId === voucher.companyId && j.status === "POSTED");
  const stamp = voucher.timbrado?.trim() ?? "";
  const number = voucher.number?.trim() ?? "";
  const currency = voucher.currency.trim().toUpperCase();
  const foreign = currency !== "PYG";
  const exchangeRate = foreign ? voucher.exchangeRate : null;
  const validRate = !exchangeRate || (exchangeRate.isFinite() && exchangeRate.gt(0));
  const docType = voucher.documentType ?? "FACTURA";
  const taxable10 = voucher.base10.plus(voucher.vat10);
  const taxable5 = voucher.base5.plus(voucher.vat5);
  const sourceAmounts = [taxable10, taxable5, voucher.exempt, voucher.total];
  const amounts = voided ? [0, 0, 0, 0] : sourceAmounts.map((amount) =>
    exchangeRate && validRate ? amount.times(exchangeRate).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toNumber() : amount.toNumber(),
  );
  const preview = {
    id: voucher.id, date, number, stamp, currency, amounts, voided,
    exchangeRate: exchangeRate?.toString() ?? null, amountsInPyg: validRate || voided,
    stampType: voucher.stampType,
    party: party?.name ?? "", document: party?.document ?? "",
    label: voucher.kind === "SALE_CREDIT_NOTE" ? "NC de venta"
      : voucher.kind === "PURCHASE_CREDIT_NOTE" ? "NC de compra"
      : docType === "FACTURA" ? "Factura" : docType === "BOLETA" ? "Boleta de venta" : docType,
    originalNumber: "", originalStamp: "", error: "",
  };
  function invalid(error: string) {
    return { preview: { ...preview, error }, columns: null };
  }

  if (voided) return { preview, columns: null };
  const code = credit ? 110 : docType === "FACTURA" ? 109 : docType === "BOLETA" ? 103 : null;
  if (!code) return invalid("Tipo de comprobante pendiente de homologación.");
  if (!stampPattern.test(stamp) || !numberPattern.test(number)) {
    return invalid("Revisá el número legal y el timbrado.");
  }
  if (!validRate) return invalid("Revisá la tasa de cambio del comprobante.");
  if (sourceAmounts.some((amount) => amount.lt(0))
      || !taxable10.plus(taxable5).plus(voucher.exempt).eq(voucher.total)) {
    return invalid("El total debe ser igual a la suma de gravadas y exentas.");
  }
  if (foreign && amounts.every(Number.isSafeInteger)) {
    // Absorbe la diferencia del redondeo al guaraní en el mayor rubro.
    const largest = amounts.slice(0, 3).reduce((index, amount, current) =>
      amount > amounts[index] ? current : index, 0);
    amounts[largest] += amounts[3] - amounts[0] - amounts[1] - amounts[2];
  }
  if (amounts.some((amount) => !Number.isSafeInteger(amount) || amount < 0)
      || amounts[3] === 0 || amounts[0] + amounts[1] + amounts[2] !== amounts[3]) {
    return invalid("El total debe ser positivo e igual a la suma de gravadas y exentas.");
  }

  const ruc = party?.docType === "RUC" ? rucWithoutDv(party.document) : undefined;
  const ci = !purchases && party?.docType === "CI" && /^[0-9]{1,20}$/.test(party.document)
    ? party.document : undefined;
  const unnamed = !purchases && voucher.kind === "SALE" && !voucher.partyId;
  const idType = ruc ? 11 : ci ? 12 : unnamed ? 15 : null;
  if (!idType) return invalid("Revisá la identificación del tercero.");

  if (credit) {
    const original = voucher.relatedVoucher;
    const expectedKind = purchases ? "SALE" : "PURCHASE";
    if (!original || original.companyId !== voucher.companyId || original.kind !== expectedKind
        || original.partyId !== voucher.partyId || !numberPattern.test(original.number ?? "")
        || !stampPattern.test(original.timbrado ?? "")) {
      return invalid("Revisá el número y timbrado de la factura asociada.");
    }
    preview.originalNumber = original.number!;
    preview.originalStamp = original.timbrado!;
  }

  return {
    preview,
    columns: [
      purchases ? 2 : 1, idType, ruc ?? ci ?? (unnamed ? "0" : ""), "", code,
      date, stamp, number, ...amounts, credit ? "" : voucher.cash ? 1 : 2, foreign ? "S" : "N", ...taxes,
      ...(purchases ? ["N"] : []), preview.originalNumber, preview.originalStamp,
    ],
  };
}

export type MarangatuPreviewRow = ReturnType<typeof prepareMarangatuRow>["preview"];
