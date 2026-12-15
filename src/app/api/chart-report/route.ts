import { NextRequest, NextResponse } from "next/server";
import { withCompanyAccess } from "@/lib/company-route-access";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { DEFAULT_COMPANY_ACTIVITY } from "@/lib/company-activities";
import { buildReportPdf, pageModeFrom, reportPdfResponse } from "@/lib/report-pdf";
import XLSX from "@/lib/xlsx-vendor";

const title = "INFORME DE PLAN DE CUENTAS";
const resolution = "49/14";
const columns = [
  { label: "CÓDIGO", weight: 95, align: "left" as const },
  { label: "DESCRIPCIÓN", weight: 390, align: "left" as const },
  { label: "TIPO", weight: 76, align: "left" as const },
];
const compare = new Intl.Collator("es", { numeric: true }).compare;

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
  const accounts = await prisma.account.findMany({
    where: { companyId, active: true }, select: { code: true, name: true, type: true },
  });
  accounts.sort((left, right) => compare(left.code, right.code));
  const activity = company.activity || DEFAULT_COMPANY_ACTIVITY;
  const format = query.get("format");
  if (format === "options") return NextResponse.json({ accounts, activity, resolution });
  if (format !== "pdf" && format !== "xlsx") {
    return NextResponse.json({ error: "Formato inválido." }, { status: 400 });
  }
  const from = query.get("from") || "";
  const to = query.get("to") || "";
  if ((from && !accounts.some(({ code }) => code === from)) ||
      (to && !accounts.some(({ code }) => code === to)) || (from && to && compare(from, to) > 0)) {
    return NextResponse.json({ error: "Revisá el rango de cuentas." }, { status: 400 });
  }
  const selected = accounts.filter(({ code }) => (!from || compare(code, from) >= 0) && (!to || compare(code, to) <= 0));
  const rows = selected.map(({ code, name, type }) => [code, name, type]);
  const subtitle = `ACTIVIDAD: ${activity} · RESOLUCIÓN: ${resolution}`;
  const header = { ...company, activity, representativeName: company.representativeName ?? "",
    accountantName: company.accountantName ?? "", accountantDocument: company.accountantDocument ?? "", desde: "", hasta: "" };
  if (format === "pdf") {
    const pdf = buildReportPdf({
      title, subtitle, header, columns, orientation: "portrait", omitFiscalPeriod: true, alternateRows: true, bodyGrid: false,
      groups: columns.map(({ label }) => ({ label, span: 1 })), pageMode: pageModeFrom(query.get("paginas")),
      rows: selected.map(({ code, name, type }) => [code, "\u00a0".repeat(3 * (code.split(".").length - 1)) + name, type]),
      showTotal: false, totalSpan: 3, totalValues: [],
    });
    return reportPdfResponse(pdf, "plan-de-cuentas.pdf");
  }
  const sheet = XLSX.utils.aoa_to_sheet([
    [title], [subtitle],
    ["1. Identificador del Contribuyente", company.legalName, company.ruc],
    ["2. Representante Legal", header.representativeName],
    ["3. Identificador del Contador", header.accountantName, header.accountantDocument],
    columns.map(({ label }) => label), ...rows,
  ]);
  sheet["!merges"] = ["A1:C1", "A2:C2"].map(XLSX.utils.decode_range);
  sheet["!cols"] = [{ wch: 32 }, { wch: 75 }, { wch: 21 }];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Plan de cuentas");
  return new NextResponse(new Uint8Array(XLSX.write(book, { type: "buffer", bookType: "xlsx" })), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="plan-de-cuentas.xlsx"' },
  });
}

export const GET = withCompanyAccess(handleGet);
