import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { formatBookDate } from "@/lib/purchase-vat-book";

export type OpenInvoiceKind = "cobrar" | "pagar";
export type OpenInvoiceFilters = {
  cutoff: string; from?: string; to?: string; party?: string; account?: string;
  currency?: string; branch?: string; activity?: string; order: "fecha" | "vencimiento" | "documento" | "nombre";
  mode: "resumido" | "detallado"; grouped: boolean;
};
export const OPEN_INVOICE_TITLES = { cobrar: "DOCUMENTOS A COBRAR", pagar: "DOCUMENTOS A PAGAR" } as const;

export async function loadOpenInvoices(
  companyId: string, kind: OpenInvoiceKind, filters: OpenInvoiceFilters,
  company: { activity: string | null; establishments: { number: string; description: string; activity: string | null }[] },
) {
  const cutoff = new Date(filters.cutoff);
  const payable = kind === "pagar";
  const posted = { some: { status: "POSTED" as const, companyId, date: { lte: cutoff } } };
  const source = { companyId, date: { lte: cutoff }, journals: posted };
  const invoices = await prisma.fiscalVoucher.findMany({
    where: {
      ...source, kind: payable ? "PURCHASE" : "SALE", cash: false,
      ...(payable && { OR: [{ documentType: "FACTURA" }, { documentType: null }] }),
      date: { lte: new Date(filters.to && filters.to < filters.cutoff ? filters.to : filters.cutoff),
        gte: filters.from ? new Date(filters.from) : undefined },
      partyId: filters.party || undefined, currency: filters.currency || undefined,
    },
    select: {
      id: true, number: true, date: true, dueDate: true, total: true, currency: true, exchangeRate: true, partyId: true,
      party: { select: { name: true, document: true, companyId: true } },
      journals: {
        where: posted.some,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }], take: 1,
        select: { lines: { select: { memo: true, accountId: true, debit: true, credit: true } } },
      },
      appliedReceipts: { where: { receipt: { ...source, kind: payable ? "PURCHASE_PAYMENT" : "SALE_RECEIPT" } }, select: { amount: true } },
      appliedWithholdings: { where: { withholding: { ...source, kind: payable ? "ISSUED_WITHHOLDING" : "RECEIVED_WITHHOLDING" } }, select: { amount: true } },
      creditNotes: { where: { ...source, kind: payable ? "PURCHASE_CREDIT_NOTE" : "SALE_CREDIT_NOTE" }, select: { total: true } },
      currencyRevaluationLines: {
        where: { revaluation: { companyId, date: { lte: cutoff }, journal: { status: "POSTED", date: { lte: cutoff } } } },
        orderBy: { revaluation: { date: "desc" } }, take: 1, select: { rate: true },
      },
    },
    orderBy: [{ date: "asc" }, { number: "asc" }, { id: "asc" }],
  });

  const branches = new Map(company.establishments.map((branch) => [branch.number, branch]));
  return invoices.flatMap((invoice) => {
    const number = invoice.number ?? "";
    const branchNumber = number.match(/^(\d{3})-/)?.[1] ?? "";
    const branch = branches.get(branchNumber);
    if (filters.branch && filters.branch !== branchNumber) return [];
    if (filters.activity && filters.activity !== (branch?.activity || company.activity)) return [];
    if (filters.account) {
      const lines = (invoice.journals[0]?.lines ?? []).filter((line) => (payable ? line.credit : line.debit).gt(0));
      const marked = lines.filter((line) => line.memo?.trim().toUpperCase() === "CONTRAPARTIDA");
      const counterparts = marked.length ? marked : lines.length === 1 ? lines : [];
      if (!counterparts.some((line) => line.accountId === filters.account)) return [];
    }
    const applied = [
      ...invoice.appliedReceipts.map(({ amount }) => amount),
      ...invoice.appliedWithholdings.map(({ amount }) => amount),
      ...invoice.creditNotes.map(({ total }) => total),
    ].reduce((sum, amount) => sum.plus(amount), new Prisma.Decimal(0));
    const balance = invoice.total.minus(applied);
    if (!balance.gt(0)) return [];
    const party = invoice.party?.companyId === companyId ? invoice.party : null;
    const rate = invoice.currency === "PYG" ? 1 : invoice.currencyRevaluationLines[0]?.rate ?? invoice.exchangeRate;
    return [{
      number, date: invoice.date.toISOString().slice(0, 10), due: invoice.dueDate?.toISOString().slice(0, 10) ?? "",
      partyId: party ? invoice.partyId ?? "" : "", name: party?.name || "Sin identificar", ruc: party?.document ?? "",
      branch: branch?.description ?? branchNumber, currency: invoice.currency, total: invoice.total, balance,
      pyg: balance.times(rate).toDecimalPlaces(0),
    }];
  });
}

type Invoice = Awaited<ReturnType<typeof loadOpenInvoices>>[number];
type Cell = string | number;
export type OpenInvoiceRow = { cells: Cell[]; span?: number; band?: boolean; currency?: string; keepWithNext?: boolean };

export function buildOpenInvoices(rows: Invoice[], kind: OpenInvoiceKind, filters: OpenInvoiceFilters) {
  const detailed = filters.mode === "detallado";
  const partyLabel = kind === "cobrar" ? "CLIENTE" : "PROVEEDOR";
  const headings = detailed
    ? ["DOCUMENTO", "FECHA", "VENC.", "RUC", "RAZÓN SOCIAL", "SUCURSAL", "MON.", "TOTAL", "SALDO", "SALDO GS."]
    : ["RUC", partyLabel, "MON.", "TOTAL", "SALDO", "SALDO GS."];
  const weights = detailed ? [78, 63, 63, 60, 140, 76, 42, 66, 66, 66] : [80, 240, 70, 105, 105, 105];
  const monetary = (items: Invoice[]) => (["total", "balance", "pyg"] as const).map((key) =>
    items.reduce((sum, row) => sum.plus(row[key]), new Prisma.Decimal(0)).toNumber(),
  );
  const compare = new Intl.Collator("es-PY", { numeric: true }).compare;
  const key = { fecha: "date", vencimiento: "due", documento: "number", nombre: "name" }[filters.order] as "date" | "due" | "number" | "name";
  const sorted = [...rows].sort((a, b) => compare(a[key] || "\uffff", b[key] || "\uffff") || compare(a.date, b.date) || compare(a.number, b.number));
  function groupBy(items: Invoice[], key: "partyId" | "currency") {
    const groups = new Map<string, Invoice[]>();
    for (const item of items) {
      const group = groups.get(item[key]);
      if (group) group.push(item);
      else groups.set(item[key], [item]);
    }
    return groups;
  }

  const output: OpenInvoiceRow[] = [];
  for (const [currency, items] of groupBy(sorted, "currency")) {
    const parties = groupBy(items, "partyId");
    const detail = (row: Invoice): OpenInvoiceRow => ({
      cells: [row.number, formatBookDate(row.date), formatBookDate(row.due), row.ruc, row.name,
        row.branch, currency, row.total.toNumber(), row.balance.toNumber(), row.pyg.toNumber()],
      currency,
    });
    if (!detailed) {
      for (const group of parties.values()) {
        output.push({ cells: [group[0].ruc, group[0].name, currency, ...monetary(group)], currency });
      }
    } else if (filters.grouped) {
      for (const group of parties.values()) {
        output.push({ cells: [`${group[0].name} ${group[0].ruc}`.trim()], span: headings.length });
        output.push(...group.map(detail));
        output.push({ cells: [`SUBTOTAL ${partyLabel}`, ...monetary(group)], span: headings.length - 3, band: true, currency });
      }
    } else {
      output.push(...items.map(detail));
    }
    output.push({ cells: [`TOTAL ${currency}`, ...monetary(items)], span: headings.length - 3, band: true, currency });
  }
  return { headings, weights, rows: output, total: monetary(rows)[2] };
}
