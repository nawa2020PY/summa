import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { withCompanyAccess } from "@/lib/company-route-access";
import { companyPermissions, permittedCompanyIds } from "@/lib/operator-access";
import { prisma } from "@/lib/db";
import { formatBookDate } from "@/lib/purchase-vat-book";
import { buildReportPdf, pageModeFrom, reportPdfResponse, type ReportColumn } from "@/lib/report-pdf";
import { stampDocument, stampSeries } from "@/lib/stamp-report-series";
import XLSX from "@/lib/xlsx-vendor";

const title = "VENCIMIENTOS DE TIMBRADOS";
const headings = ["RUC", "RAZÓN SOCIAL", "SUCURSAL", "SUC", "P.E.", "TIPO DE DOCUMENTO", "TIMB.", "VENC.", "INICIO", "FIN", "CANTIDAD", "ÚLTIMO"];
const widths = [63, 154, 102, 37, 37, 110, 59, 65, 55, 55, 59, 57];
const filters = z.object({
  from: z.iso.date(), to: z.iso.date(),
  order: z.enum(["vencimiento", "timbrado", "sucursal", "documento"]).default("vencimiento"),
});
const compare = new Intl.Collator("es-PY", { numeric: true }).compare;

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  const query = request.nextUrl.searchParams;
  const companyId = query.get("companyId");
  if (!companyId) return NextResponse.json({ error: "Elegí un contribuyente." }, { status: 400 });
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: { legalName: true, ruc: true, representativeName: true, accountantName: true,
      accountantDocument: true, establishments: { select: { number: true, description: true } } },
  });
  if (!company) return NextResponse.json({ error: "Contribuyente no encontrado." }, { status: 404 });

  const format = query.get("format");
  if (format === "options") {
    const assigned = permittedCompanyIds(user);
    const companies = await prisma.company.findMany({
      where: { subscriptionId: user.subscriptionId, active: true, id: assigned && { in: assigned } },
      orderBy: { legalName: "asc" }, select: { id: true, ruc: true, legalName: true },
    });
    return NextResponse.json({ companies: companies.filter(({ id }) =>
      companyPermissions(user, id).includes("informe_vencimientos_timbrados")) });
  }
  const parsed = filters.safeParse(Object.fromEntries(query));
  if (!parsed.success || parsed.data.from > parsed.data.to || (format !== "pdf" && format !== "xlsx")) {
    return NextResponse.json({ error: "Revisá las fechas y los filtros del informe." }, { status: 400 });
  }

  const { from, to, order } = parsed.data;
  const stamps = await prisma.stamp.findMany({
    where: { companyId, validTo: { gte: new Date(from), lte: new Date(to) } },
    orderBy: [{ validTo: "asc" }, { number: "asc" }, { establishmentNumber: "asc" }, { expeditionPointCode: "asc" }, { documentTypeCode: "asc" }],
  });
  const vouchers = stamps.length ? await prisma.fiscalVoucher.findMany({
    where: {
      companyId, timbrado: { in: [...new Set(stamps.map(({ number }) => number))] },
      journals: { some: { companyId, status: { in: ["POSTED", "VOID"] } } },
      kind: { in: ["SALE", "SALE_CREDIT_NOTE", "ISSUED_WITHHOLDING", "PURCHASE"] },
    },
    select: { timbrado: true, number: true, kind: true, documentType: true },
  }) : [];
  const byStamp = new Map<string | null, typeof vouchers>();
  for (const voucher of vouchers) {
    const list = byStamp.get(voucher.timbrado) ?? [];
    list.push(voucher);
    byStamp.set(voucher.timbrado, list);
  }

  if (order === "timbrado") stamps.sort((a, b) => compare(a.number, b.number));
  if (order === "sucursal") stamps.sort((a, b) => compare(a.establishmentNumber, b.establishmentNumber));
  if (order === "documento") stamps.sort((a, b) => compare(a.documentTypeLabel, b.documentTypeLabel));

  const branches = new Map(company.establishments.map(({ number, description }) => [number.padStart(3, "0"), description]));
  const rows = stamps.map((stamp) => {
    const series = stampSeries(stamp.establishmentNumber, stamp.expeditionPointCode);
    const doc = stampDocument(stamp.documentTypeCode);
    let last = 0;
    if (doc) {
      for (const voucher of byStamp.get(stamp.number) ?? []) {
        if (voucher.kind !== doc.kind || (doc.documentType && voucher.documentType !== doc.documentType) ||
            !voucher.number?.startsWith(`${series}-`)) continue;
        const suffix = voucher.number.slice(series.length + 1);
        if (!/^\d{7}$/.test(suffix)) continue;
        const number = Number(suffix);
        if (number >= stamp.initialNumber && (stamp.finalNumber === null || number <= stamp.finalNumber)) last = Math.max(last, number);
      }
    }
    return [
      company.ruc, company.legalName, branches.get(series.slice(0, 3)) ?? "", series.slice(0, 3), series.slice(4),
      stamp.documentTypeLabel, stamp.number, stamp.validTo ? formatBookDate(stamp.validTo.toISOString()) : "",
      stamp.initialNumber, stamp.finalNumber ?? "", stamp.finalNumber === null ? "" : stamp.finalNumber - stamp.initialNumber + 1,
      doc ? last : "—",
    ];
  });
  const header = { legalName: company.legalName, ruc: company.ruc, representativeName: company.representativeName ?? "",
    accountantName: company.accountantName ?? "", accountantDocument: company.accountantDocument ?? "", desde: "", hasta: "" };

  if (format === "pdf") {
    const columns: ReportColumn[] = headings.map((label, index) => ({
      label, weight: widths[index], align: index >= 8 ? "right" : index === 3 || index === 4 ? "center" : "left",
    }));
    const pdf = buildReportPdf({ title, header, columns, groups: headings.map((label) => ({ label, span: 1 })),
      omitFiscalPeriod: true, alternateRows: true, bodyGrid: false, pageMode: pageModeFrom(query.get("paginas")),
      rows: rows.map((row) => row.map(String)), showTotal: false, totalSpan: headings.length, totalValues: [],
    });
    return reportPdfResponse(pdf, "vencimientos-timbrados.pdf");
  }

  const sheet = XLSX.utils.aoa_to_sheet([
    [title],
    ["1. Identificador del Contribuyente", header.legalName, header.ruc],
    ["2. Representante Legal", header.representativeName],
    ["3. Identificador del Contador", header.accountantName, header.accountantDocument],
    headings, ...rows,
  ]);
  sheet["!merges"] = [XLSX.utils.decode_range("A1:L1")];
  sheet["!cols"] = widths.map((width) => ({ wch: Math.max(9, Math.round(width / 4)) }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Vencimientos de timbrados");
  return new NextResponse(new Uint8Array(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" })), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="vencimientos-timbrados.xlsx"' },
  });
}

export const GET = withCompanyAccess(handleGet);
