import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import XLSX from "@/lib/xlsx-vendor";
import { formatBookDate } from "@/lib/purchase-vat-book";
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

export async function GET(request: NextRequest) {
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
      kind: { in: ["SALE", "SALE_CREDIT_NOTE"] },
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
      encabezado: params.get("encabezado") || "MOSTRAR_TODO",
      pageMode: params.get("paginas") || "pages",
    });
    return reportPdfResponse(pdf, "libro-ventas.pdf");
  }

  if (params.get("format") === "xlsx") {
    const sheetRows = [
      ["LIBRO VENTAS"],
      ["Identificador del Contribuyente", header.legalName, header.ruc],
      ["Período Fiscal", formatBookDate(header.desde), formatBookDate(header.hasta)],
      ["Representante Legal", header.representativeName],
      ["Identificador del Contador", header.accountantName, header.accountantDocument],
      [],
      [
        "DIA-MES",
        "DOCUMENTO",
        "TIMB.",
        "RAZÓN SOCIAL",
        "RUC",
        "DV",
        "COND.",
        "GRAV. 10%",
        "GRAV. 5%",
        "IVA 10%",
        "IVA 5%",
        "EXENTAS",
        "TOTAL",
      ],
      ...rows.map((row) => [
        row.dayMonth,
        row.document,
        row.timbrado,
        row.customerName,
        row.customerRuc,
        row.customerDv,
        row.condition,
        row.taxed10,
        row.taxed5,
        row.vat10,
        row.vat5,
        row.exempt,
        row.total,
      ]),
      [
        "TOTAL GENERAL",
        "",
        "",
        "",
        "",
        "",
        "",
        totals.taxed10,
        totals.taxed5,
        totals.vat10,
        totals.vat5,
        totals.exempt,
        totals.total,
      ],
    ];
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(workbook, sheet, "Libro ventas");
    const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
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
