import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { withCompanyAccess } from "@/lib/company-route-access";
import { prisma } from "@/lib/db";
import { buildOpenInvoices, loadOpenInvoices, OPEN_INVOICE_TITLES } from "@/lib/open-invoices";
import { openInvoicesPdf, openInvoicesXlsx } from "@/lib/open-invoice-exports";
import { formatBookDate } from "@/lib/purchase-vat-book";
import { pageModeFrom, reportPdfResponse } from "@/lib/report-pdf";

const reportFilters = z.object({
  cutoff: z.iso.date(), from: z.iso.date().optional(), to: z.iso.date().optional(),
  party: z.string().optional(), account: z.string().optional(), currency: z.string().optional(),
  branch: z.string().optional(), activity: z.string().optional(),
  order: z.enum(["fecha", "vencimiento", "documento", "nombre"]).default("fecha"),
  mode: z.enum(["resumido", "detallado"]).default("resumido"),
  grouped: z.enum(["1", "0"]).default("0").transform((value) => value === "1"),
});

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  const query = request.nextUrl.searchParams;
  const companyId = query.get("companyId");
  const kind = query.get("tipo");
  const format = query.get("format");
  if (!companyId || (kind !== "cobrar" && kind !== "pagar")) {
    return NextResponse.json({ error: "Seleccioná una empresa y un informe." }, { status: 400 });
  }
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: {
      legalName: true, ruc: true, activity: true, representativeName: true, accountantName: true, accountantDocument: true,
      establishments: { orderBy: { number: "asc" }, select: { number: true, description: true, activity: true } },
    },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });

  if (format === "opciones") {
    const [parties, accounts, currencies] = await Promise.all([
      prisma.party.findMany({
        where: { companyId, kind: { in: [kind === "cobrar" ? "CUSTOMER" : "SUPPLIER", "BOTH"] } },
        orderBy: { name: "asc" }, select: { id: true, name: true, document: true },
      }),
      prisma.account.findMany({ where: { companyId, type: "IMPUTABLE" },
        orderBy: { code: "asc" }, select: { id: true, code: true, name: true } }),
      prisma.fiscalVoucher.findMany({
        where: { companyId, kind: kind === "cobrar" ? "SALE" : "PURCHASE", cash: false },
        distinct: ["currency"], select: { currency: true }, orderBy: { currency: "asc" },
      }),
    ]);
    const activities = [...new Set([company.activity, ...company.establishments.map(({ activity }) => activity)].filter(Boolean))];
    return NextResponse.json({ parties, accounts, currencies: currencies.map(({ currency }) => currency),
      branches: company.establishments, activity: company.activity, activities });
  }

  const parsed = reportFilters.safeParse(Object.fromEntries([...query].filter(([, value]) => value !== "")));
  if (!parsed.success || (format !== "pdf" && format !== "xlsx")) {
    return NextResponse.json({ error: "Revisá la fecha de corte y los filtros del informe." }, { status: 400 });
  }
  const filters = parsed.data;
  if (filters.from && ((filters.to && filters.from > filters.to) || filters.from > filters.cutoff)) {
    return NextResponse.json({ error: "La fecha inicial de facturas debe estar dentro del período consultado." }, { status: 400 });
  }
  const header = {
    legalName: company.legalName, ruc: company.ruc, representativeName: company.representativeName ?? "",
    accountantName: company.accountantName ?? "", accountantDocument: company.accountantDocument ?? "",
    desde: filters.from ?? "", hasta: filters.to ?? "",
  };
  const report = buildOpenInvoices(await loadOpenInvoices(companyId, kind, filters, company), kind, filters);
  const title = OPEN_INVOICE_TITLES[kind];
  const subtitle = `ACTIVIDAD: ${filters.activity || "TODAS"} - A LA FECHA: ${formatBookDate(filters.cutoff)}`;
  const filename = `documentos-a-${kind}`;
  if (format === "pdf") return reportPdfResponse(openInvoicesPdf(title, subtitle, header, report, pageModeFrom(query.get("paginas"))), `${filename}.pdf`);
  return new NextResponse(new Uint8Array(openInvoicesXlsx(title, subtitle, header, report)), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}.xlsx"` },
  });
}

export const GET = withCompanyAccess(handleGet);
