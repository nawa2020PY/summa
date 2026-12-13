import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import XLSX from "@/lib/xlsx-vendor";
import {
  filterPurchaseBookRows,
  formatBookAmount,
  formatBookDate,
  mapPurchaseBookRow,
  sumPurchaseBookRows,
  type PurchaseBookFilters,
} from "@/lib/purchase-vat-book";
import { reportPdfResponse } from "@/lib/report-pdf";
import { buildPurchaseBookPdf } from "@/lib/vat-book-pdf";

function filtersFrom(params: URLSearchParams): PurchaseBookFilters {
  return {
    desde: params.get("desde") || undefined,
    hasta: params.get("hasta") || undefined,
    partyId: params.get("partyId") || undefined,
    proveedor: params.get("proveedor") || undefined,
    sucursal: params.get("sucursal") || undefined,
    tipoDoc: params.get("tipoDoc") || undefined,
    actividad: params.get("actividad") || undefined,
    tipoOperacion: params.get("tipoOperacion") || undefined,
    declaracion: params.get("declaracion") || undefined,
    tipoComprobante: params.get("tipoComprobante") || undefined,
    condicion: params.get("condicion") || undefined,
    orden: params.get("orden") || undefined,
    moneda: params.get("moneda") || undefined,
    origen: params.get("origen") || undefined,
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
        select: { number: true, description: true },
      },
    },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const filters = filtersFrom(params);
  const vouchers = await prisma.fiscalVoucher.findMany({
    where: {
      companyId,
      kind: { in: ["PURCHASE", "PURCHASE_CREDIT_NOTE"] },
      journals: { some: { status: "POSTED" } },
    },
    include: { party: true },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
  });

  const fiscalCurrency = (filters.moneda || "FISCAL") !== "ORIGEN";
  const rows = filterPurchaseBookRows(
    vouchers.map((voucher) => mapPurchaseBookRow(voucher, fiscalCurrency)),
    filters,
    company.activity,
  );
  const totals = sumPurchaseBookRows(rows);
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
    const pdf = buildPurchaseBookPdf({
      header,
      rows,
      totals,
      encabezado: params.get("encabezado") || "MOSTRAR_TODO",
      pageMode: params.get("paginas") || "hide",
    });
    return reportPdfResponse(pdf, "libro-compras.pdf");
  }

  if (params.get("format") === "xlsx") {
    const sheetRows = [
      ["LIBRO COMPRAS"],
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
        "BASE IMP.",
        "TOTAL",
      ],
      ...rows.map((row) => [
        row.dayMonth,
        row.document,
        row.timbrado,
        row.supplierName,
        row.supplierRuc,
        row.supplierDv,
        row.condition,
        row.taxed10,
        row.taxed5,
        row.vat10,
        row.vat5,
        row.exempt,
        row.taxableBase,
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
        totals.taxableBase,
        totals.total,
      ],
    ];
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet(sheetRows);
    XLSX.utils.book_append_sheet(workbook, sheet, "Libro compras");
    const buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "content-type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": 'attachment; filename="libro-compras.xlsx"',
      },
    });
  }

  return NextResponse.json({
    header,
    rows,
    totals,
    establishments: company.establishments,
    formattedTotals: {
      taxed10: formatBookAmount(totals.taxed10),
      total: formatBookAmount(totals.total),
    },
  });
}
