import { money, roundPyg } from "@/lib/money";
import { purchaseAmountsInGuaranies } from "@/lib/purchases";

export type PurchaseBookRow = {
  id: string;
  date: string;
  dayMonth: string;
  document: string;
  timbrado: string;
  supplierName: string;
  supplierRuc: string;
  supplierDv: string;
  condition: "CON" | "CRE" | "DEV";
  taxed10: number;
  taxed5: number;
  vat10: number;
  vat5: number;
  exempt: number;
  taxableBase: number;
  rounding: number;
  total: number;
  partyId: string | null;
  documentType: string | null;
  stampType: string | null;
  form120: string | null;
  form145: string | null;
  cash: boolean;
  kind: string;
  establishment: string;
  currency: string;
};

export type PurchaseBookFilters = {
  desde?: string;
  hasta?: string;
  partyId?: string;
  proveedor?: string;
  sucursal?: string;
  tipoDoc?: string;
  actividad?: string;
  tipoOperacion?: string;
  declaracion?: string;
  tipoComprobante?: string;
  condicion?: string;
  orden?: string;
  moneda?: string;
  origen?: string;
};

export function splitSupplierDocument(document: string | null | undefined): {
  ruc: string;
  dv: string;
} {
  const value = (document || "").trim();
  if (!value) return { ruc: "", dv: "" };
  const cut = value.lastIndexOf("-");
  if (cut <= 0) return { ruc: value, dv: "" };
  return { ruc: value.slice(0, cut), dv: value.slice(cut + 1) };
}

export function dayMonth(isoDate: string): string {
  const [, month, day] = isoDate.slice(0, 10).split("-");
  return `${day}-${month}`;
}

export function establishmentOf(number: string | null | undefined): string {
  const value = (number || "").trim();
  const first = value.split("-")[0] || "";
  return first.padStart(3, "0");
}

export function formatBookAmount(value: number): string {
  return Math.round(value).toLocaleString("es-PY", { maximumFractionDigits: 0 });
}

export function formatBookDate(isoDate: string): string {
  if (!isoDate) return "";
  const [year, month, day] = isoDate.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

type SourceVoucher = {
  id: string;
  kind: string;
  date: Date;
  partyId: string | null;
  documentType: string | null;
  stampType: string | null;
  form120: string | null;
  form145: string | null;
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

export function mapPurchaseBookRow(
  voucher: SourceVoucher,
  fiscalCurrency: boolean,
): PurchaseBookRow {
  const sign = voucher.kind === "PURCHASE_CREDIT_NOTE" ? -1 : 1;
  const amounts = {
    base10: money(voucher.base10),
    vat10: money(voucher.vat10),
    base5: money(voucher.base5),
    vat5: money(voucher.vat5),
    exempt: money(voucher.exempt),
    rounding: money(voucher.rounding),
  };
  const converted = fiscalCurrency
    ? purchaseAmountsInGuaranies(
        amounts,
        voucher.currency,
        money(voucher.exchangeRate),
      )
    : amounts;
  const total = fiscalCurrency
    ? roundPyg(money(voucher.total) * (voucher.currency === "PYG" ? 1 : money(voucher.exchangeRate) || 1))
    : money(voucher.total);
  const split = splitSupplierDocument(voucher.party?.document);
  const date = ymd(voucher.date);
  return {
    id: voucher.id,
    date,
    dayMonth: dayMonth(date),
    document: voucher.number || "",
    timbrado: voucher.timbrado || "",
    supplierName: voucher.party?.name || "",
    supplierRuc: split.ruc,
    supplierDv: split.dv,
    condition: voucher.kind === "SALE_CREDIT_NOTE" ? "DEV" : voucher.cash ? "CON" : "CRE",
    taxed10: converted.base10 * sign,
    taxed5: converted.base5 * sign,
    vat10: converted.vat10 * sign,
    vat5: converted.vat5 * sign,
    exempt: converted.exempt * sign,
    taxableBase: 0,
    rounding: (converted.rounding ?? 0) * sign,
    total: total * sign,
    partyId: voucher.partyId,
    documentType: voucher.documentType,
    stampType: voucher.stampType,
    form120: voucher.form120,
    form145: voucher.form145,
    cash: voucher.cash,
    kind: voucher.kind,
    establishment: establishmentOf(voucher.number),
    currency: voucher.currency,
  };
}

function matchesText(value: string, query: string): boolean {
  return value.toLowerCase().includes(query.trim().toLowerCase());
}

export function filterPurchaseBookRows(
  rows: PurchaseBookRow[],
  filters: PurchaseBookFilters,
  companyActivity: string | null,
): PurchaseBookRow[] {
  const filtered = rows.filter((row) => {
    if (filters.desde && row.date < filters.desde) return false;
    if (filters.hasta && row.date > filters.hasta) return false;
    if (filters.partyId && row.partyId !== filters.partyId) return false;
    if (filters.proveedor?.trim()) {
      const query = filters.proveedor.trim();
      const haystack = `${row.supplierName} ${row.supplierRuc} ${row.supplierDv}`;
      if (!matchesText(haystack, query) && !matchesText(`${row.supplierRuc}-${row.supplierDv}`, query)) {
        return false;
      }
    }
    if (filters.sucursal && filters.sucursal !== "TODAS") {
      if (row.establishment !== filters.sucursal.padStart(3, "0")) return false;
    }
    if (filters.tipoDoc && filters.tipoDoc !== "todos" && filters.tipoDoc !== "TODAS") {
      const type = row.kind === "SALE_CREDIT_NOTE"
        ? "notas-credito-venta"
        : row.kind === "PURCHASE" && (!row.documentType || row.documentType === "FACTURA")
          ? "facturas-compra"
          : row.kind === "PURCHASE" && row.documentType === "AUTOFACTURA"
            ? "autofacturas"
            : null;
      if (type !== filters.tipoDoc) return false;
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
      if ((row.form120 || "") !== filters.tipoOperacion) return false;
    }
    if (filters.declaracion && filters.declaracion !== "TODAS") {
      if ((row.form145 || "") !== filters.declaracion) return false;
    }
    if (filters.tipoComprobante && filters.tipoComprobante !== "TODOS") {
      if ((row.stampType || "") !== filters.tipoComprobante) return false;
    }
    if (filters.condicion === "CONTADO" && row.condition !== "CON") return false;
    if (filters.condicion === "CREDITO" && row.condition !== "CRE") return false;
    if (filters.origen === "COMPRAS" && row.kind !== "PURCHASE") return false;
    if (filters.condicion === "DEVOLUCION" && row.condition !== "DEV") return false;
    if (filters.origen === "NC_VENTAS" && row.kind !== "SALE_CREDIT_NOTE") return false;
    return true;
  });

  const orden = filters.orden || "FECHA";
  filtered.sort((a, b) => {
    if (orden === "DOCUMENTO") return a.document.localeCompare(b.document, "es", { numeric: true });
    if (orden === "PROVEEDOR") return a.supplierName.localeCompare(b.supplierName, "es");
    if (orden === "TOTAL") return a.total - b.total;
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) return byDate;
    return a.document.localeCompare(b.document, "es", { numeric: true });
  });
  return filtered;
}

export function sumPurchaseBookRows(rows: PurchaseBookRow[]) {
  return rows.reduce(
    (acc, row) => ({
      taxed10: acc.taxed10 + row.taxed10,
      taxed5: acc.taxed5 + row.taxed5,
      vat10: acc.vat10 + row.vat10,
      vat5: acc.vat5 + row.vat5,
      exempt: acc.exempt + row.exempt,
      taxableBase: acc.taxableBase + row.taxableBase,
      total: acc.total + row.total,
    }),
    { taxed10: 0, taxed5: 0, vat10: 0, vat5: 0, exempt: 0, taxableBase: 0, total: 0 },
  );
}
