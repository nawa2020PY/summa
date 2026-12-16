import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { withCompanyAccess } from "@/lib/company-route-access";
import { prisma } from "@/lib/db";
import { buildForm120Workbook } from "@/lib/form-120-workbook";
import { collect120 } from "@/lib/form-120";
import { money, roundPyg } from "@/lib/money";
import { purchaseAmountsInGuaranies } from "@/lib/purchases";

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  const { searchParams } = request.nextUrl;
  const period = searchParams.get("period") ?? "";
  const companyId = searchParams.get("companyId");
  if (!companyId || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(period)) {
    return NextResponse.json({ error: "Elegí la empresa y un período fiscal válido." }, { status: 400 });
  }
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: { ruc: true, legalName: true },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });

  const [year, month] = period.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1));
  const history = new Date(Date.UTC(year, month - 6, 1));
  const end = new Date(Date.UTC(year, month, 1));
  const vouchers = await prisma.fiscalVoucher.findMany({
    where: {
      companyId, date: { gte: history, lt: end },
      OR: [
        { kind: { in: ["SALE", "PURCHASE_CREDIT_NOTE"] } },
        { date: { gte: start }, kind: { in: ["PURCHASE", "SALE_CREDIT_NOTE", "RECEIVED_WITHHOLDING"] } },
      ],
      journals: { some: { companyId, status: "POSTED" } },
    },
    orderBy: [{ date: "asc" }, { id: "asc" }],
    select: {
      id: true, date: true, kind: true, number: true, timbrado: true, saleType: true, form120: true,
      base5: true, base10: true, vat5: true, vat10: true, exempt: true,
      currency: true, exchangeRate: true, withheldAmount: true,
    },
  });

  let retentions = 0;
  const pending: string[] = [];
  const documents = vouchers.flatMap((voucher) => {
    const rate = voucher.currency === "PYG" ? 1 : money(voucher.exchangeRate);
    const reference = [voucher.timbrado, voucher.number].filter(Boolean).join(" / ") || voucher.id;
    if (!(rate > 0)) {
      pending.push(`Cotización pendiente en ${reference}.`);
      return [];
    }
    if (voucher.kind === "RECEIVED_WITHHOLDING") {
      retentions += roundPyg(money(voucher.withheldAmount) * rate);
      return [];
    }
    if (voucher.kind === "PURCHASE" && !["DIRECTO", "INDISTINTO", "EXONERADO"].includes(voucher.form120 ?? "")) {
      pending.push(`Revisar la afectación del IVA de la compra ${reference}.`);
    }
    if (voucher.kind === "PURCHASE_CREDIT_NOTE" && money(voucher.base5) > 0) {
      pending.push(`Verificar si el ajuste al 5% de la nota ${reference} corresponde a productos agrícolas.`);
    }
    if (voucher.kind === "SALE" && !voucher.saleType && (money(voucher.base5) > 0 || money(voucher.exempt) > 0)) {
      pending.push(`Verificar el tipo de venta de ${reference}.`);
    }
    const amounts = purchaseAmountsInGuaranies({
      base5: money(voucher.base5), base10: money(voucher.base10), vat5: money(voucher.vat5),
      vat10: money(voucher.vat10), exempt: money(voucher.exempt),
    }, voucher.currency, rate);
    return [{
      kind: voucher.kind, saleType: voucher.saleType, form120: voucher.form120,
      current: voucher.date >= start, date: voucher.date, ...amounts,
    }];
  });
  const boxes = collect120(documents, retentions);
  const previousMonths = Array.from({ length: 5 }, (_, index) => {
    const from = new Date(Date.UTC(year, month - 2 - index, 1));
    const to = new Date(Date.UTC(year, month - 1 - index, 1));
    return collect120(documents.filter(({ date }) => date >= from && date < to), 0);
  });
  if (boxes[162] || boxes[163] || boxes[29]) {
    pending.push("Completá y verificá la afectación de las compras en el Anexo Exportador.");
  }
  for (const [credit, base5, base10] of [[38, 32, 35], [39, 33, 36], [42, 34, 37]]) {
    const calculated = Math.round((boxes[base5] ?? 0) * 0.05 + (boxes[base10] ?? 0) * 0.10);
    if ((boxes[credit] ?? 0) !== calculated) {
      pending.push(`El IVA registrado de la casilla ${credit} difiere del cálculo de la plantilla.`);
    }
  }
  if (!(boxes[160] || boxes[161] || boxes[26])) {
    pending.push("La plantilla puede mostrar una división por cero en el prorrateo si no hay operaciones de mercado interno en los seis meses.");
  }
  if (pending.length && searchParams.get("reviewed") !== "1") {
    return NextResponse.json({ pending }, { status: 422 });
  }
  const workbook = await buildForm120Workbook(company, period, boxes, previousMonths);
  return new NextResponse(new Uint8Array(workbook), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="IVA FORMULARIO 120 - ${period}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = withCompanyAccess(handleGet);
