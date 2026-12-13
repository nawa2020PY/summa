import { money, roundPyg } from "@/lib/money";
import { saleAmountsInGuaranies } from "@/lib/sales";
import {
  dayMonth,
  establishmentOf,
  splitSupplierDocument,
} from "@/lib/purchase-vat-book";

export type SaleBookRow = {
  id: string;
  date: string;
  dayMonth: string;
  document: string;
  timbrado: string;
  customerName: string;
  customerRuc: string;
  customerDv: string;
  condition: "CON" | "CRE" | "DEV" | "DES";
  taxed10: number;
  taxed5: number;
  vat10: number;
  vat5: number;
  exempt: number;
  total: number;
  partyId: string | null;
  documentType: string | null;
  stampType: string | null;
  saleType: string | null;
  form145: string | null;
  cash: boolean;
  kind: string;
  establishment: string;
  expeditionPoint: string;
  currency: string;
};

export type SaleBookFilters = {
  desde?: string;
  hasta?: string;
  partyId?: string;
  cliente?: string;
  sucursal?: string;
  tipoDoc?: string;
  puntoEmision?: string;
  actividad?: string;
  tipoOperacion?: string;
  declaracion?: string;
  tipoComprobante?: string;
  condicion?: string;
  orden?: string;
  moneda?: string;
};

export function expeditionPointOf(number: string | null | undefined): string {
  const parts = (number || "").trim().split("-");
  return (parts[1] || "").padStart(3, "0");
}

export function saleCondition(
  kind: string,
  cash: boolean,
  creditNoteType: string | null | undefined,
): SaleBookRow["condition"] {
  if (kind === "SALE_CREDIT_NOTE") {
    return creditNoteType === "DESCUENTO" ? "DES" : "DEV";
  }
  return cash ? "CON" : "CRE";
}

type SourceVoucher = {
  id: string;
  kind: string;
  date: Date;
  partyId: string | null;
  documentType: string | null;
  stampType: string | null;
  saleType: string | null;
  form145: string | null;
  creditNoteType: string | null;
  timbrado: string | null;
  number: string | null;
  currency: string;
  exchangeRate: number | string | { toString(): string } | null;
  base10: number | string | { toString(): string } | null;
  vat10: number | string | { toString(): string } | null;
  base5: number | string | { toString(): string } | null;
  vat5: number | string | { toString(): string } | null;
  exempt: number | string | { toString(): string } | null;
  rounding: number | string | { toString(): string } | null;
  total: number | string | { toString(): string } | null;
  cash: boolean;
  party: { name: string; document: string } | null;
};

function ymd(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function mapSaleBookRow(
  voucher: SourceVoucher,
  fiscalCurrency: boolean,
): SaleBookRow {
  const amounts = {
    base10: money(voucher.base10),
    vat10: money(voucher.vat10),
    base5: money(voucher.base5),
    vat5: money(voucher.vat5),
    exempt: money(voucher.exempt),
    rounding: money(voucher.rounding),
  };
  const converted = fiscalCurrency
    ? saleAmountsInGuaranies(amounts, voucher.currency, money(voucher.exchangeRate))
    : amounts;
  const total = fiscalCurrency
    ? roundPyg(
        money(voucher.total) *
          (voucher.currency === "PYG" ? 1 : money(voucher.exchangeRate) || 1),
      )
    : money(voucher.total);
  const split = splitSupplierDocument(voucher.party?.document);
  const date = ymd(voucher.date);
  return {
    id: voucher.id,
    date,
    dayMonth: dayMonth(date),
    document: voucher.number || "",
    timbrado: voucher.timbrado || "",
    customerName: voucher.party?.name || "",
    customerRuc: split.ruc,
    customerDv: split.dv,
    condition: saleCondition(voucher.kind, voucher.cash, voucher.creditNoteType),
    taxed10: converted.base10,
    taxed5: converted.base5,
    vat10: converted.vat10,
    vat5: converted.vat5,
    exempt: converted.exempt,
    total,
    partyId: voucher.partyId,
    documentType:
      voucher.documentType ||
      (voucher.kind === "SALE_CREDIT_NOTE" ? "NOTA_CREDITO" : "FACTURA"),
    stampType: voucher.stampType,
    saleType: voucher.saleType,
    form145: voucher.form145,
    cash: voucher.cash,
    kind: voucher.kind,
    establishment: establishmentOf(voucher.number),
    expeditionPoint: expeditionPointOf(voucher.number),
    currency: voucher.currency,
  };
}

function matchesText(value: string, query: string): boolean {
  return value.toLowerCase().includes(query.trim().toLowerCase());
}

export function filterSaleBookRows(
  rows: SaleBookRow[],
  filters: SaleBookFilters,
  companyActivity: string | null,
): SaleBookRow[] {
  const filtered = rows.filter((row) => {
    if (filters.desde && row.date < filters.desde) return false;
    if (filters.hasta && row.date > filters.hasta) return false;
    if (filters.partyId && row.partyId !== filters.partyId) return false;
    if (filters.cliente?.trim()) {
      const query = filters.cliente.trim();
      const haystack = `${row.customerName} ${row.customerRuc} ${row.customerDv}`;
      if (
        !matchesText(haystack, query) &&
        !matchesText(`${row.customerRuc}-${row.customerDv}`, query)
      ) {
        return false;
      }
    }
    if (filters.sucursal && filters.sucursal !== "TODAS") {
      if (row.establishment !== filters.sucursal.padStart(3, "0")) return false;
    }
    if (filters.tipoDoc && filters.tipoDoc !== "TODOS") {
      if ((row.documentType || "") !== filters.tipoDoc) return false;
    }
    if (filters.puntoEmision && filters.puntoEmision !== "TODOS") {
      if (row.expeditionPoint !== filters.puntoEmision.padStart(3, "0")) return false;
    }
    if (
      filters.actividad &&
      filters.actividad !== "TODAS" &&
      companyActivity &&
      filters.actividad !== companyActivity
    ) {
      return false;
    }
    if (filters.tipoOperacion && filters.tipoOperacion !== "TODAS") {
      if ((row.saleType || "") !== filters.tipoOperacion) return false;
    }
    if (filters.declaracion && filters.declaracion !== "TODAS") {
      if ((row.form145 || "") !== filters.declaracion) return false;
    }
    if (filters.tipoComprobante && filters.tipoComprobante !== "TODOS") {
      if ((row.stampType || "") !== filters.tipoComprobante) return false;
    }
    if (filters.condicion === "CONTADO" && row.condition !== "CON") return false;
    if (filters.condicion === "CREDITO" && row.condition !== "CRE") return false;
    return true;
  });

  const orden = filters.orden || "FECHA";
  filtered.sort((a, b) => {
    if (orden === "DOCUMENTO") {
      return a.document.localeCompare(b.document, "es", { numeric: true });
    }
    if (orden === "CLIENTE") return a.customerName.localeCompare(b.customerName, "es");
    if (orden === "TOTAL") return a.total - b.total;
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) return byDate;
    return a.document.localeCompare(b.document, "es", { numeric: true });
  });
  return filtered;
}

export function sumSaleBookRows(rows: SaleBookRow[]) {
  return rows.reduce(
    (acc, row) => ({
      taxed10: acc.taxed10 + row.taxed10,
      taxed5: acc.taxed5 + row.taxed5,
      vat10: acc.vat10 + row.vat10,
      vat5: acc.vat5 + row.vat5,
      exempt: acc.exempt + row.exempt,
      total: acc.total + row.total,
    }),
    { taxed10: 0, taxed5: 0, vat10: 0, vat5: 0, exempt: 0, total: 0 },
  );
}
