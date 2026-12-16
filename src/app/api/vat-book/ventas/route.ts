import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { postedVoucherAccounts } from "@/lib/vat-book-accounts";
import { buildSaleBookXlsx } from "@/lib/sale-book-xlsx";
import {
  filterSaleBookRows,
  mapSaleBookRow,
  sumSaleBookRows,
  type SaleBookFilters,
} from "@/lib/sale-vat-book";
import { reportPdfResponse } from "@/lib/report-pdf";
import { buildSaleBookPdf } from "@/lib/vat-book-pdf";

function filtersFrom(params: URLSearchParams): SaleBookFilters {
  return {
    desde: params.get("desde") || undefined,
    hasta: params.get("hasta") || undefined,
    partyId: params.get("partyId") || undefined,
    cliente: params.get("cliente") || undefined,
    sucursal: params.get("sucursal") || undefined,
    tipoDoc: params.get("tipoDoc") || undefined,
    puntoEmision: params.get("puntoEmision") || undefined,
    actividad: params.get("actividad") || undefined,
    tipoOperacion: params.get("tipoOperacion") || undefined,
    declaracion: params.get("declaracion") || undefined,
    tipoComprobante: params.get("tipoComprobante") || undefined,
    condicion: params.get("condicion") || undefined,
    orden: params.get("orden") || undefined,
    moneda: params.get("moneda") || undefined,
  };
}

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de libros IVA" }, { status: 403 });
  }

  const params = request.nextUrl.searchParams;
  const companyId = params.get("companyId");
  if (!companyId) {
    return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  }

  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId },
    include: {
      establishments: {
        where: { active: true },
        orderBy: { number: "asc" },
        select: {
          number: true,
          description: true,
          points: {
            where: { active: true },
            orderBy: { code: "asc" },
            select: { code: true, name: true },
          },
        },
      },
    },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const filters = filtersFrom(params);
  const vouchers = await prisma.fiscalVoucher.findMany({
    where: {
      companyId,
      kind: { in: ["SALE", "PURCHASE_CREDIT_NOTE"] },
      journals: { some: { status: "POSTED" } },
    },
    include: { party: true },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });

  const fiscalCurrency = (filters.moneda || "FISCAL") !== "ORIGEN";
  const rows = filterSaleBookRows(
    vouchers.map((voucher) => mapSaleBookRow(voucher, fiscalCurrency)),
    filters,
    company.activity,
  );
  const totals = sumSaleBookRows(rows);
  const header = {
    legalName: company.legalName,
    ruc: company.ruc,
    representativeName: company.representativeName || "",
    accountantName: company.accountantName || "",
    accountantDocument: company.accountantDocument || "",
    activity: company.activity || "",
    desde: filters.desde || "",
    hasta: filters.hasta || "",
  };

  if (params.get("format") === "pdf") {
    const pdf = buildSaleBookPdf({
      header,
      rows,
      totals,
      fiscalCurrency,
      encabezado: params.get("encabezado") || "MOSTRAR_TODO",
      pageMode: params.get("paginas") || "pages",
    });
    return reportPdfResponse(pdf, "libro-ventas.pdf");
  }

  if (params.get("format") === "xlsx") {
    const vouchersById = new Map(vouchers.map((voucher) => [voucher.id, voucher]));
    const branches = new Map(company.establishments.map((branch) => [
      branch.number.padStart(3, "0"),
      branch.description,
    ]));
    const saleStampNumbers = [...new Set(rows.filter((row) => row.kind === "SALE" && row.timbrado)
      .map((row) => row.timbrado))];
    const [accountsByVoucher, stamps] = await Promise.all([
      postedVoucherAccounts(companyId, rows.map((row) => row.id)),
      saleStampNumbers.length ? prisma.stamp.findMany({
        where: { companyId, number: { in: saleStampNumbers }, validTo: { not: null } },
        select: {
          number: true, establishmentNumber: true, expeditionPointCode: true,
          validFrom: true, validTo: true,
        },
      }) : [],
    ]);
    const exportRows = rows.map((row) => {
      const voucher = vouchersById.get(row.id)!;
      const expirations = row.kind === "SALE" ? new Set(stamps
        .filter((stamp) =>
          stamp.number === row.timbrado &&
          stamp.establishmentNumber === row.establishment &&
          stamp.expeditionPointCode === row.expeditionPoint &&
          stamp.validTo && stamp.validFrom <= voucher.date && voucher.date <= stamp.validTo)
        .map((stamp) => stamp.validTo!.toISOString())) : new Set<string>();
      return {
        ...row,
        series: voucher.series,
        cdc: voucher.cdc,
        dueDate: voucher.dueDate,
        installments: voucher.installments,
        observation: voucher.observation,
        form120: voucher.form120,
        stampExpiry: expirations.size === 1 ? [...expirations][0] : "",
        accountCodes: [...(accountsByVoucher.get(row.id) ?? [])].sort(),
        branch: branches.get(row.establishment) || row.establishment,
      };
    });
    const buffer = buildSaleBookXlsx(header, exportRows, fiscalCurrency);
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "content-type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": 'attachment; filename="libro-ventas.xlsx"',
      },
    });
  }

  return NextResponse.json({
    header,
    rows,
    totals,
    establishments: company.establishments,
  });
}

export const GET = withCompanyAccess(handleGet);
