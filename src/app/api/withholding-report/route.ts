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
  activity: z.string().optional(),
  order: z.enum(["fecha", "documento", "nombre"]).default("fecha"),
  voidOnly: z.enum(["0", "1"]).default("0"),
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
  if (!companyId || (kind !== "recibidas" && kind !== "emitidas")) {
    return NextResponse.json({ error: "Elegí una empresa y un informe." }, { status: 400 });
  }
  const received = kind === "recibidas";
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: {
      legalName: true, ruc: true, activity: true, representativeName: true, accountantName: true, accountantDocument: true,
      establishments: { orderBy: { number: "asc" }, select: { number: true, description: true, activity: true } },
    },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });
  const baseWhere = {
    companyId, kind: received ? "RECEIVED_WITHHOLDING" as const : "ISSUED_WITHHOLDING" as const,
  };
  if (format === "opciones") {
    const parties = await prisma.party.findMany({
      where: { companyId, kind: { in: [received ? "CUSTOMER" : "SUPPLIER", "BOTH"] } },
      orderBy: { name: "asc" }, select: { id: true, name: true, document: true },
    });
    return NextResponse.json({ parties, branches: company.establishments, activity: company.activity,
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
      partyId: filters.party || undefined,
      journals: { some: { status: filters.voidOnly === "1" ? "VOID" : "POSTED", companyId } },
    },
    select: {
      date: true, number: true, timbrado: true, currency: true, exchangeRate: true, withheldAmount: true,
      base10: true, vat10: true, base5: true, vat5: true, exempt: true, retentionPercent: true,
      party: { select: { name: true, document: true, companyId: true } },
      withholdingApplications: {
        where: { invoice: { companyId, kind: received ? "SALE" : "PURCHASE" } },
        select: { invoice: { select: { number: true, date: true, timbrado: true, currency: true } } },
        orderBy: [{ invoice: { date: "asc" } }, { invoice: { number: "asc" } }],
      },
    },
    orderBy: [{ date: "asc" }, { number: "asc" }, { id: "asc" }],
  });
  const branches = new Map(company.establishments.map((item) => [item.number, item]));
  const selected = vouchers.flatMap((voucher) => {
    const branchNumber = (number: string | null) => number?.match(/^(\d{3})-/)?.[1];
    // En las recibidas, el número del certificado pertenece al cliente.
    const numbers = received
      ? voucher.withholdingApplications.map(({ invoice }) => branchNumber(invoice.number))
      : [branchNumber(voucher.number)];
    const locations = [...new Set(numbers.filter((number): number is string => Boolean(number)))];
    if (filters.branch && !locations.includes(filters.branch)) return [];
    const matchingLocations = filters.branch ? [filters.branch] : locations;
    const activities = matchingLocations.length
      ? matchingLocations.map((number) => branches.get(number)?.activity || company.activity)
      : [company.activity];
    if (filters.activity && !activities.includes(filters.activity)) return [];
    const party = voucher.party?.companyId === companyId ? voucher.party : null;
    return [{ ...voucher, name: party?.name ?? "", ruc: party?.document ?? "",
      branch: locations.map((number) => branches.get(number)?.description ?? number).join(", "),
      pyg: voucher.withheldAmount.times(voucher.currency === "PYG" ? 1 : voucher.exchangeRate).toDecimalPlaces(0) }];
  });
  if (filters.order === "documento") selected.sort((a, b) => collate(a.number ?? "", b.number ?? ""));
  if (filters.order === "nombre") selected.sort((a, b) => collate(a.name, b.name));

  const headings = ["RETENCIÓN", "FECHA RET.", "TIMBRADO RET.", "RUC", received ? "CLIENTE" : "PROVEEDOR",
    "SUCURSAL", "FACTURA", "FECHA FACT.", "TIMBRADO FACT.", "MON. FACT.", "GRAVADO 10%", "IVA 10%", "GRAVADO 5%", "IVA 5%",
    "EXENTO", "% RET.", "MON. RET.", "RETENIDO", "RETENIDO GS."];
  const weights = [84, 54, 67, 59, 117, 66, 84, 54, 67, 48, 68, 60, 68, 60, 62, 44, 48, 66, 72];
  const percent = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 4 });
  const rows: OpenInvoiceRow[] = [];
  let grand = new Prisma.Decimal(0);
  const totals = new Map<string, { original: Prisma.Decimal; pyg: Prisma.Decimal }>();
  for (const voucher of selected) {
    const invoices = voucher.withholdingApplications.map(({ invoice }) => invoice);
    rows.push({ currency: voucher.currency, cells: [
      voucher.number ?? "", dateLabel(voucher.date), voucher.timbrado ?? "", voucher.ruc,
      voucher.name, voucher.branch,
      invoices.map((invoice) => invoice.number ?? "—").join(" / "),
      invoices.map((invoice) => dateLabel(invoice.date)).join(" / "),
      invoices.map((invoice) => invoice.timbrado ?? "—").join(" / "),
      [...new Set(invoices.map((invoice) => invoice.currency))].join(" / "),
      voucher.base10.toNumber(), voucher.vat10.toNumber(), voucher.base5.toNumber(),
      voucher.vat5.toNumber(), voucher.exempt.toNumber(),
      `${percent.format(voucher.retentionPercent.toNumber())}%`,
      voucher.currency, voucher.withheldAmount.toNumber(), voucher.pyg.toNumber(),
    ] });
    const previous = totals.get(voucher.currency);
    totals.set(voucher.currency, { original: voucher.withheldAmount.plus(previous?.original ?? 0), pyg: voucher.pyg.plus(previous?.pyg ?? 0) });
    grand = grand.plus(voucher.pyg);
  }
  for (const [currency, total] of totals) {
    rows.push({ currency, span: headings.length - 2, band: true, cells: [
      `TOTAL ${currency}`, total.original.toNumber(), total.pyg.toNumber(),
    ] });
  }
  const report = { headings, weights, rows, total: grand.toNumber() };
  const header = {
    ...company, activity: company.activity ?? undefined, representativeName: company.representativeName ?? "", accountantName: company.accountantName ?? "",
    accountantDocument: company.accountantDocument ?? "", desde: filters.from, hasta: filters.to,
  };
  const title = received ? "RETENCIONES RECIBIDAS" : "RETENCIONES EMITIDAS";
  const subtitle = `ACTIVIDAD: ${filters.activity || "TODAS"}${filters.voidOnly === "1" ? " · SOLO ANULADAS" : ""}`;
  const filename = `retenciones-${kind}`;
  if (format === "pdf") return reportPdfResponse(openInvoicesPdf(title, subtitle, header, report, pageModeFrom(query.get("paginas")), { wide: true, amountStart: 10 }), `${filename}.pdf`);
  return new NextResponse(new Uint8Array(openInvoicesXlsx(title, subtitle, header, report)), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}.xlsx"` },
  });
}

export const GET = withCompanyAccess(handleGet);
