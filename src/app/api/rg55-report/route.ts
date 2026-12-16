import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { withCompanyAccess } from "@/lib/company-route-access";
import { prisma } from "@/lib/db";
import { PURCHASE_DOCUMENT_TYPES, purchaseAmountsInGuaranies } from "@/lib/purchases";
import { money, roundPyg } from "@/lib/money";
import { establishmentOf } from "@/lib/purchase-vat-book";
import { buildRg55Workbook } from "@/lib/rg55-workbook";

const filters = z.object({
  from: z.iso.date(), to: z.iso.date(), branch: z.string().optional(), activity: z.string().optional(),
});

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  const query = request.nextUrl.searchParams;
  const companyId = query.get("companyId");
  if (!companyId) return NextResponse.json({ error: "Elegí una empresa." }, { status: 400 });
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: { ruc: true, legalName: true, activity: true,
      establishments: { orderBy: { number: "asc" }, select: { number: true, description: true, activity: true } } },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });

  if (query.get("format") === "options") {
    const activities = [...new Set([company.activity, ...company.establishments.map(({ activity }) => activity)].filter(Boolean))];
    return NextResponse.json({ branches: company.establishments, activities });
  }

  const parsed = filters.safeParse(Object.fromEntries(query));
  if (!parsed.success || parsed.data.from > parsed.data.to || parsed.data.from.slice(0, 4) !== parsed.data.to.slice(0, 4)) {
    return NextResponse.json({ error: "Elegí un rango válido dentro de un mismo ejercicio fiscal." }, { status: 400 });
  }
  const { from, to, activity, branch } = parsed.data;
  const vouchers = await prisma.fiscalVoucher.findMany({
    where: {
      companyId, date: { gte: new Date(from), lte: new Date(to) },
      kind: { in: ["SALE", "PURCHASE", "SALE_CREDIT_NOTE", "PURCHASE_CREDIT_NOTE"] },
      journals: { some: { companyId, status: "POSTED" } },
    },
    orderBy: [{ date: "asc" }, { number: "asc" }, { id: "asc" }],
    select: {
      kind: true, documentType: true, number: true, timbrado: true, cash: true, date: true, total: true,
      base10: true, vat10: true, base5: true, vat5: true, exempt: true,
      currency: true, exchangeRate: true,
      party: { select: { companyId: true, docType: true, document: true, name: true } },
      relatedVoucher: { select: { companyId: true, number: true } },
    },
  });
  const branches = new Map(company.establishments.map((item) => [item.number.padStart(3, "0"), item.activity]));
  const sales: (string | number)[][] = [];
  const purchases: (string | number)[][] = [];
  for (const voucher of vouchers) {
    const sale = voucher.kind === "SALE" || voucher.kind === "PURCHASE_CREDIT_NOTE";
    const credit = voucher.kind === "SALE_CREDIT_NOTE" || voucher.kind === "PURCHASE_CREDIT_NOTE";
    const reference = credit && voucher.relatedVoucher?.companyId === companyId ? voucher.relatedVoucher.number : voucher.number;
    const establishment = establishmentOf(reference);
    if ((branch && branch !== establishment) || (activity && activity !== (branches.get(establishment) || company.activity))) continue;
    const party = voucher.party?.companyId === companyId ? voucher.party : null;
    const tax = purchaseAmountsInGuaranies({
      base10: money(voucher.base10), vat10: money(voucher.vat10),
      base5: money(voucher.base5), vat5: money(voucher.vat5), exempt: money(voucher.exempt),
    }, voucher.currency, money(voucher.exchangeRate));
    const total = roundPyg(money(voucher.total) * (voucher.currency === "PYG" ? 1 : money(voucher.exchangeRate)));
    const id = [party?.docType || "", party?.document || "", party?.name || ""];
    const type = credit ? "NOTA DE CRÉDITO" : (PURCHASE_DOCUMENT_TYPES.find(({ code }) => code === voucher.documentType)?.label || voucher.documentType || "Factura").toUpperCase();
    const document = [type, voucher.timbrado && /^\d{8}$/.test(voucher.timbrado) ? Number(voucher.timbrado) : voucher.timbrado ?? "", voucher.number || ""];
    const date = Math.floor(voucher.date.getTime() / 86_400_000) + 25569;
    const amounts = [total, tax.exempt, tax.base5 + tax.vat5, tax.vat5, tax.base10 + tax.vat10, tax.vat10];
    if (sale) sales.push([...id, "", ...document, date, ...amounts, total - tax.vat5 - tax.vat10, "", "", ""]);
    else purchases.push([...id, ...document, credit ? "" : voucher.cash ? "CONTADO" : "CRÉDITO", date, ...amounts, "", ""]);
  }

  const year = Number(from.slice(0, 4));
  const workbook = await buildRg55Workbook({ ruc: company.ruc, legalName: company.legalName, year }, sales, purchases);
  return new NextResponse(new Uint8Array(workbook), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="VENTAS_COMPRAS RG 55_20 - ${year}.xlsx"` },
  });
}
export const GET = withCompanyAccess(handleGet);
