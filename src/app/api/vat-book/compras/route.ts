import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { buildPurchaseBookXlsx } from "@/lib/purchase-book-xlsx";
import {
  filterPurchaseBookRows,
  formatBookAmount,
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
  const exportingXlsx = params.get("format") === "xlsx";
  const vouchers = await prisma.fiscalVoucher.findMany({
    where: {
      companyId,
      kind: { in: ["PURCHASE", "SALE_CREDIT_NOTE"] },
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

  if (exportingXlsx) {
    const vouchersById = new Map(vouchers.map((voucher) => [voucher.id, voucher]));
    const branches = new Map(company.establishments.map((branch) => [
      branch.number.padStart(3, "0"),
      branch.description,
    ]));
    const accountsByVoucher = new Map<string, Set<string>>();
    if (rows.length) {
      const lines = await prisma.journalLine.findMany({
        where: {
          journal: {
            companyId,
            status: "POSTED",
            voucherId: { in: rows.map((row) => row.id) },
          },
        },
        select: { journal: { select: { voucherId: true } }, account: { select: { code: true } } },
      });
      for (const line of lines) {
        const id = line.journal.voucherId;
        if (!id) continue;
        const codes = accountsByVoucher.get(id) ?? new Set<string>();
        codes.add(line.account.code);
        accountsByVoucher.set(id, codes);
      }
    }
    const exportRows = rows.map((row) => {
      const voucher = vouchersById.get(row.id)!;
      return {
        ...row,
        series: voucher.series,
        cdc: voucher.cdc,
        dueDate: voucher.dueDate,
        installments: voucher.installments,
        observation: voucher.observation,
        accountCodes: [...(accountsByVoucher.get(row.id) ?? [])].sort(),
        branch: branches.get(row.establishment) || row.establishment,
      };
    });
    const buffer = buildPurchaseBookXlsx(header, exportRows, fiscalCurrency);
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
