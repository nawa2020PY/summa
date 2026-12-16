import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { withCompanyAccess } from "@/lib/company-route-access";
import { prisma } from "@/lib/db";
import { pickFiscalRuleForDate } from "@/lib/asset-groups";
import { decreeFiscalDefaults } from "@/lib/asset-revaluation";
import { COMPANY_ACTIVITIES, DEFAULT_COMPANY_ACTIVITY } from "@/lib/company-activities";
import { formatBookDate } from "@/lib/purchase-vat-book";
import { buildReportPdf, pageModeFrom, reportPdfResponse, type ReportColumn } from "@/lib/report-pdf";
import XLSX from "@/lib/xlsx-vendor";

const title = "INFORME DE BIENES DEL ACTIVO FIJO";
const headings = ["CÓDIGO", "DESCRIPCIÓN", "COMPRA", "CANT.", "FISCAL", "CONTABLE", "FIS.", "CONT.", "COMP. DESDE", "GRUPO"];
const widths = [62, 188, 62, 36, 70, 70, 36, 36, 68, 164];
const groups = [
  { label: "CÓDIGO", span: 1 }, { label: "DESCRIPCIÓN", span: 1 }, { label: "COMPRA", span: 1 },
  { label: "CANT.", span: 1 }, { label: "COSTO", span: 2 }, { label: "VIDA ÚTIL", span: 2 },
  { label: "COMP. DESDE", span: 1 }, { label: "GRUPO", span: 1 },
];
const amount = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 0 });
const filters = z.object({
  from: z.iso.date().optional(), to: z.iso.date().optional(), group: z.string().optional(),
  activity: z.enum(COMPANY_ACTIVITIES).optional(),
});

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  const query = request.nextUrl.searchParams;
  const companyId = query.get("companyId");
  if (!companyId) return NextResponse.json({ error: "Elegí una empresa." }, { status: 400 });
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: { legalName: true, ruc: true, activity: true, representativeName: true, accountantName: true, accountantDocument: true },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });

  const format = query.get("format");
  const activity = COMPANY_ACTIVITIES.find((item) => item === company.activity) || DEFAULT_COMPANY_ACTIVITY;
  if (format === "options") {
    const groups = await prisma.assetGroup.findMany({
      where: { companyId }, orderBy: { name: "asc" }, select: { id: true, name: true },
    });
    return NextResponse.json({ activity, groups });
  }
  const parsed = filters.safeParse(Object.fromEntries([...query].filter(([, value]) => value !== "")));
  if (!parsed.success || (parsed.data.from && parsed.data.to && parsed.data.from > parsed.data.to) ||
      (format !== "pdf" && format !== "xlsx")) {
    return NextResponse.json({ error: "Revisá las fechas y los filtros del informe." }, { status: 400 });
  }

  const { from, to, group } = parsed.data;
  const fiscalActivity = parsed.data.activity || activity;
  const assets = await prisma.fixedAsset.findMany({
    where: {
      companyId, decommissioned: false, groupId: group || undefined, group: { companyId },
      invoiceDate: from || to ? { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined } : undefined,
    },
    orderBy: [{ invoiceDate: { sort: "desc", nulls: "last" } }, { code: "asc" }],
    include: { group: { include: { fiscalRules: true } } },
  });

  const rows = assets.map((asset) => {
    const rule = pickFiscalRuleForDate(asset.group.fiscalRules, fiscalActivity, asset.invoiceDate || asset.createdAt);
    const life = rule?.usefulLifeYears && rule.usefulLifeYears > 0
      ? rule.usefulLifeYears : decreeFiscalDefaults(asset.group.code, asset.group.name).usefulLifeYears;
    return [
      asset.code, asset.description, asset.invoiceDate ? formatBookDate(asset.invoiceDate.toISOString()) : "",
      asset.quantity, asset.fiscalCostWithoutVat.toNumber(), asset.accountingCostWithoutVat.toNumber(),
      life, asset.accountingUsefulLifeYears,
      asset.computeFrom === "NEXT_FISCAL_PERIOD" ? "EJ. SIGUIENTE" : "COMPRA", asset.group.name,
    ];
  });
  const header = { legalName: company.legalName, ruc: company.ruc, representativeName: company.representativeName ?? "",
    accountantName: company.accountantName ?? "", accountantDocument: company.accountantDocument ?? "", desde: "", hasta: "" };
  const subtitle = `ACTIVIDAD: ${fiscalActivity}`;
  if (format === "pdf") {
    const columns: ReportColumn[] = headings.map((label, index) => ({
      label, weight: widths[index], align: index >= 3 && index <= 7 ? "right" : "left",
    }));
    const pdf = buildReportPdf({ title, subtitle, header, columns, groups, omitFiscalPeriod: true,
      alternateRows: true, bodyGrid: false, pageMode: pageModeFrom(query.get("paginas")),
      rows: rows.map((row) => row.map((cell) => typeof cell === "number" ? amount.format(cell) : cell)),
      showTotal: false, totalSpan: 10, totalValues: [],
    });
    return reportPdfResponse(pdf, "bienes-de-uso.pdf");
  }

  const sheet = XLSX.utils.aoa_to_sheet([
    [title], [subtitle],
    ["1. Identificador del Contribuyente", header.legalName, header.ruc],
    ["2. Representante Legal", header.representativeName],
    ["3. Identificador del Contador", header.accountantName, header.accountantDocument],
    ["CÓDIGO", "DESCRIPCIÓN", "COMPRA", "CANT.", "COSTO", "", "VIDA ÚTIL", "", "COMP. DESDE", "GRUPO"],
    ["", "", "", "", "FISCAL", "CONTABLE", "FIS.", "CONT."], ...rows,
  ]);
  sheet["!merges"] = ["A1:J1", "A2:J2", "A6:A7", "B6:B7", "C6:C7", "D6:D7", "E6:F6", "G6:H6", "I6:I7", "J6:J7"].map(XLSX.utils.decode_range);
  sheet["!cols"] = widths.map((width) => ({ wch: Math.max(8, Math.round(width / 5)) }));
  for (let index = 0; index < rows.length; index++) {
    for (const column of ["E", "F"]) sheet[`${column}${index + 8}`].z = "#,##0";
  }
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Bienes de uso");
  return new NextResponse(new Uint8Array(XLSX.write(book, { type: "buffer", bookType: "xlsx" })), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="bienes-de-uso.xlsx"' },
  });
}

export const GET = withCompanyAccess(handleGet);
