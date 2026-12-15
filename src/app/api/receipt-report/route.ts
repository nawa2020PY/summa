import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { withCompanyAccess } from "@/lib/company-route-access";
import { prisma } from "@/lib/db";
import { openInvoicesPdf, openInvoicesXlsx } from "@/lib/open-invoice-exports";
import type { OpenInvoiceRow } from "@/lib/open-invoices";
import { formatBookDate } from "@/lib/purchase-vat-book";
import { pageModeFrom, reportPdfResponse } from "@/lib/report-pdf";

const filtersSchema = z.object({
  from: z.iso.date(), to: z.iso.date(), party: z.string().optional(), branch: z.string().optional(),
  activity: z.string().optional(), currency: z.string().optional(),
  order: z.enum(["fecha", "recibo", "nombre"]).default("fecha"),
  mode: z.enum(["resumido", "detallado"]).default("resumido"),
  other: z.enum(["0", "1"]).default("0"),
});
const dateLabel = (date: Date) => formatBookDate(date.toISOString());
const collate = new Intl.Collator("es-PY", { numeric: true }).compare;

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  const query = request.nextUrl.searchParams;
  const companyId = query.get("companyId");
  const kind = query.get("tipo");
  const format = query.get("format");
  if (!companyId || (kind !== "cobros" && kind !== "pagos")) {
    return NextResponse.json({ error: "Elegí una empresa y un informe." }, { status: 400 });
  }
  const sale = kind === "cobros";
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: {
      legalName: true, ruc: true, activity: true, representativeName: true, accountantName: true, accountantDocument: true,
      establishments: { orderBy: { number: "asc" }, select: { number: true, description: true, activity: true } },
    },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });
  const baseWhere = {
    companyId, kind: sale ? "SALE_RECEIPT" as const : "PURCHASE_PAYMENT" as const,
    journals: { some: { status: "POSTED" as const, companyId } },
  };
  if (format === "opciones") {
    const [parties, currencies] = await Promise.all([
      prisma.party.findMany({
        where: { companyId, kind: { in: [sale ? "CUSTOMER" : "SUPPLIER", "BOTH"] } },
        orderBy: { name: "asc" }, select: { id: true, name: true, document: true },
      }),
      prisma.fiscalVoucher.findMany({ where: baseWhere, distinct: ["currency"],
        select: { currency: true }, orderBy: { currency: "asc" } }),
    ]);
    return NextResponse.json({ parties, currencies: currencies.map(({ currency }) => currency),
      branches: company.establishments, activity: company.activity,
      activities: [...new Set([company.activity, ...company.establishments.map(({ activity }) => activity)].filter(Boolean))] });
  }

  const parsed = filtersSchema.safeParse(Object.fromEntries(query));
  if (!parsed.success || parsed.data.from > parsed.data.to || (format !== "pdf" && format !== "xlsx")) {
    return NextResponse.json({ error: "Revisá las fechas y los filtros del informe." }, { status: 400 });
  }
  const filters = parsed.data;
  const vouchers = await prisma.fiscalVoucher.findMany({
    where: {
      ...baseWhere, date: { gte: new Date(filters.from), lte: new Date(filters.to) },
      partyId: filters.party || undefined, currency: filters.currency || undefined,
      otherInvoicesAmount: filters.other === "1" ? { gt: 0 } : undefined,
    },
    select: {
      date: true, number: true, currency: true, exchangeRate: true, total: true, otherInvoicesAmount: true,
      party: { select: { name: true, document: true, companyId: true } },
      receiptBook: { select: { establishment: true, companyId: true } },
      receiptApplications: {
        where: { invoice: { companyId, kind: sale ? "SALE" : "PURCHASE" } },
        select: { amount: true, invoice: { select: { number: true, date: true, currency: true } } },
        orderBy: [{ invoice: { date: "asc" } }, { invoice: { number: "asc" } }],
      },
    },
    orderBy: [{ date: "asc" }, { number: "asc" }, { id: "asc" }],
  });
  const branches = new Map(company.establishments.map((item) => [item.number, item]));
  const selected = vouchers.flatMap((voucher) => {
    const establishment = voucher.receiptBook?.companyId === companyId ? voucher.receiptBook.establishment
      : voucher.number?.match(/^(\d{3})-/)?.[1] ?? "";
    const branch = branches.get(establishment);
    const activity = branch?.activity || company.activity;
    if ((filters.branch && filters.branch !== establishment) || (filters.activity && filters.activity !== activity)) return [];
    const party = voucher.party?.companyId === companyId ? voucher.party : null;
    return [{ ...voucher, name: party?.name ?? "", ruc: party?.document ?? "", branch: branch?.description ?? establishment,
      pyg: voucher.total.times(voucher.currency === "PYG" ? 1 : voucher.exchangeRate).toDecimalPlaces(0) }];
  });
  if (filters.order === "recibo") selected.sort((a, b) => collate(a.number ?? "", b.number ?? ""));
  if (filters.order === "nombre") selected.sort((a, b) => collate(a.name, b.name));

  const detailed = filters.mode === "detallado";
  const headings = [detailed ? "DOCUMENTO" : "RECIBO", "FECHA", "RUC", sale ? "CLIENTE" : "PROVEEDOR",
    "SUCURSAL", "MONEDA", "IMPORTE RECIBO", detailed ? "IMPORTE APLICADO" : "OTRAS FACTURAS", "IMPORTE GS."];
  const weights = [80, 58, 65, 147, 75, 46, 65, 78, 66];
  const rows: OpenInvoiceRow[] = [];
  let grand = new Prisma.Decimal(0);
  const totals = new Map<string, Prisma.Decimal[]>();
  for (const receipt of selected) {
    const hasDetail = detailed && (receipt.receiptApplications.length > 0 || receipt.otherInvoicesAmount.gt(0));
    rows.push({ currency: receipt.currency, band: detailed, keepWithNext: hasDetail, cells: [
      receipt.number ?? "", dateLabel(receipt.date), receipt.ruc, receipt.name, receipt.branch, receipt.currency,
      receipt.total.toNumber(), detailed ? "" : receipt.otherInvoicesAmount.toNumber(), receipt.pyg.toNumber(),
    ] });
    if (detailed) {
      for (const { invoice, amount } of receipt.receiptApplications) {
        rows.push({ currency: invoice.currency, cells: [invoice.number ?? "", dateLabel(invoice.date), "",
          "Factura aplicada", "", invoice.currency, "", amount.toNumber(), ""] });
      }
      if (receipt.otherInvoicesAmount.gt(0)) {
        rows.push({ currency: receipt.currency, cells: ["", "", "", "Otras facturas", "", receipt.currency,
          "", receipt.otherInvoicesAmount.toNumber(), ""] });
      }
    }
    const amounts = totals.get(receipt.currency) ?? [new Prisma.Decimal(0), new Prisma.Decimal(0), new Prisma.Decimal(0)];
    totals.set(receipt.currency, [amounts[0].plus(receipt.total), amounts[1].plus(receipt.otherInvoicesAmount), amounts[2].plus(receipt.pyg)]);
    grand = grand.plus(receipt.pyg);
  }
  for (const [currency, [total, other, pyg]] of totals) {
    rows.push({ currency, span: 6, band: true, cells: [
      `TOTAL ${currency}`, total.toNumber(), detailed ? "" : other.toNumber(), pyg.toNumber(),
    ] });
  }
  const report = { headings, weights, rows, total: grand.toNumber() };
  const header = {
    ...company, activity: company.activity ?? undefined, representativeName: company.representativeName ?? "", accountantName: company.accountantName ?? "",
    accountantDocument: company.accountantDocument ?? "", desde: filters.from, hasta: filters.to,
  };
  const title = sale ? "RECIBOS DE COBROS" : "RECIBOS DE PAGOS";
  const subtitle = `ACTIVIDAD: ${filters.activity || "TODAS"} · ${filters.mode.toUpperCase()}`;
  const filename = `recibos-${kind}`;
  if (format === "pdf") return reportPdfResponse(openInvoicesPdf(title, subtitle, header, report, pageModeFrom(query.get("paginas"))), `${filename}.pdf`);
  return new NextResponse(new Uint8Array(openInvoicesXlsx(title, subtitle, header, report)), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}.xlsx"` },
  });
}

export const GET = withCompanyAccess(handleGet);
