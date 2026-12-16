import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { getSessionUser } from "@/lib/auth";
import { withCompanyAccess } from "@/lib/company-route-access";
import { prisma } from "@/lib/db";
import { formatCurrencyReportAmount, reportCurrencyDecimals } from "@/lib/money";
import { formatBookDate } from "@/lib/purchase-vat-book";
import { buildReportPdf, pageModeFrom, reportPdfResponse, type ReportColumn } from "@/lib/report-pdf";
import { isSaleCreditNoteStamp, isSaleInvoiceStamp } from "@/lib/stamps";
import XLSX from "@/lib/xlsx-vendor";

const title = "DOCUMENTOS UTILIZADOS";
const headings = ["DOCUMENTO", "FECHA", "RUC", "RAZÓN SOCIAL", "SUCURSAL", "TOTAL", "MON."];
const widths = [85, 53, 60, 190, 128, 86, 40];
const maxNumber = 9_999_999;
const range = z.object({
  from: z.coerce.number().int().min(1).max(maxNumber),
  to: z.coerce.number().int().min(1).max(maxNumber),
});

function stampDocument(code: string): Prisma.FiscalVoucherWhereInput | undefined {
  if (isSaleInvoiceStamp(code)) return { kind: "SALE" };
  if (isSaleCreditNoteStamp(code)) return { kind: "SALE_CREDIT_NOTE" };
  if (["8", "16"].includes(code)) return { kind: "ISSUED_WITHHOLDING" };
  if (["12", "21", "15020"].includes(code)) return { kind: "PURCHASE", documentType: "AUTOFACTURA" };
  return undefined;
}

function prefix(establishment: string, point: string) {
  return `${establishment.padStart(3, "0")}-${point.padStart(3, "0")}`;
}

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  const query = request.nextUrl.searchParams;
  const companyId = query.get("companyId");
  if (!companyId) return NextResponse.json({ error: "Elegí una empresa." }, { status: 400 });
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: { legalName: true, ruc: true, representativeName: true, accountantName: true, accountantDocument: true,
      establishments: { select: { number: true, description: true } } },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });

  const format = query.get("format");
  if (format === "options") {
    const [stamps, books] = await Promise.all([
      prisma.stamp.findMany({ where: { companyId }, orderBy: [{ documentTypeLabel: "asc" }, { number: "asc" }] }),
      prisma.receiptBook.findMany({ where: { companyId }, orderBy: [{ kind: "asc" }, { name: "asc" }] }),
    ]);
    const stampOptions = await Promise.all(stamps.filter((stamp) => stampDocument(stamp.documentTypeCode)).map(async (stamp) => {
      const series = prefix(stamp.establishmentNumber, stamp.expeditionPointCode);
      let end = stamp.finalNumber;
      if (end === null) {
        const last = await prisma.fiscalVoucher.findFirst({
          where: { companyId, ...stampDocument(stamp.documentTypeCode), timbrado: stamp.number,
            number: { startsWith: `${series}-` } },
          orderBy: { number: "desc" }, select: { number: true },
        });
        end = Math.max(stamp.initialNumber, Number(last?.number?.split("-").at(-1)) || 0);
      }
      const dates = stamp.validTo ? ` | ${formatBookDate(stamp.validTo.toISOString())}` : "";
      return { id: `stamp:${stamp.id}`, from: stamp.initialNumber, to: end,
        label: `${stamp.documentTypeLabel} ${stamp.number} · ${series} [${stamp.initialNumber}…${stamp.finalNumber ?? "abierto"}]${dates}` };
    }));
    return NextResponse.json({ options: [...stampOptions, ...books.map((book) => ({
      id: `book:${book.id}`, from: 1, to: Math.max(1, book.nextNumber - 1),
      label: `${book.kind === "PAGOS" ? "Pagos" : "Cobros"} · ${book.name} · ${prefix(book.establishment, book.expeditionPoint)}`,
    }))] });
  }

  const parsed = range.safeParse(Object.fromEntries(query));
  const [source, id] = (query.get("source") ?? "").split(":");
  if (!parsed.success || !id || (source !== "stamp" && source !== "book") || (format !== "pdf" && format !== "xlsx")) {
    return NextResponse.json({ error: "Elegí un timbrado o talonario y un rango válido." }, { status: 400 });
  }
  const { from, to } = parsed.data;
  if (to < from || to - from >= 10_000) {
    return NextResponse.json({ error: "Indicá un rango en orden de hasta 10.000 números." }, { status: 400 });
  }

  let sheetLabel: string;
  let series: string;
  let document: Prisma.FiscalVoucherWhereInput;
  if (source === "stamp") {
    const stamp = await prisma.stamp.findFirst({ where: { id, companyId } });
    const kind = stamp && stampDocument(stamp.documentTypeCode);
    if (!stamp || !kind) return NextResponse.json({ error: "Timbrado no disponible para el informe." }, { status: 404 });
    if (from < stamp.initialNumber || (stamp.finalNumber !== null && to > stamp.finalNumber)) {
      return NextResponse.json({ error: "El rango debe estar dentro de la numeración autorizada del timbrado." }, { status: 400 });
    }
    series = prefix(stamp.establishmentNumber, stamp.expeditionPointCode);
    document = { ...kind, timbrado: stamp.number };
    sheetLabel = `${stamp.documentTypeLabel.toUpperCase()} ${stamp.number}`;
  } else {
    const book = await prisma.receiptBook.findFirst({ where: { id, companyId } });
    if (!book) return NextResponse.json({ error: "Talonario no encontrado." }, { status: 404 });
    series = prefix(book.establishment, book.expeditionPoint);
    document = { receiptBookId: book.id, kind: book.kind === "PAGOS" ? "PURCHASE_PAYMENT" : "SALE_RECEIPT" };
    sheetLabel = book.name.toUpperCase();
  }

  const numberFor = (seq: number) => `${series}-${String(seq).padStart(7, "0")}`;
  const vouchers = await prisma.fiscalVoucher.findMany({
    where: { companyId, ...document, number: { startsWith: `${series}-`, gte: numberFor(from), lte: numberFor(to) } },
    select: {
      number: true, date: true, total: true, withheldAmount: true, currency: true, kind: true,
      party: { select: { companyId: true, document: true, name: true } },
      journals: { where: { companyId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 1, select: { status: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const used = new Map(vouchers.map((voucher) => [voucher.number, voucher]));
  const branch = company.establishments.find(({ number }) => number.padStart(3, "0") === series.split("-")[0])?.description ?? series.split("-")[0];
  const rows = Array.from({ length: to - from + 1 }, (_, index) => {
    const number = numberFor(from + index);
    const voucher = used.get(number);
    if (!voucher) return { currency: "PYG", cells: [number, "", "—", "Sin registrar", "", 0, ""] };
    const party = voucher.party?.companyId === companyId ? voucher.party : null;
    const status = voucher.journals[0]?.status;
    const label = status === "POSTED" ? "" : status === "VOID" ? "ANULADO" : "BORRADOR";
    return { currency: voucher.currency, cells: [number, formatBookDate(voucher.date.toISOString()), party?.document ?? "",
      [party?.name, label].filter(Boolean).join(" · "), branch,
      (voucher.kind === "ISSUED_WITHHOLDING" ? voucher.withheldAmount : voucher.total).toNumber(), voucher.currency] };
  });

  const subtitle = `${sheetLabel}    ${series} [${from}...${to}]`;
  const header = { legalName: company.legalName, ruc: company.ruc, representativeName: company.representativeName ?? "",
    accountantName: company.accountantName ?? "", accountantDocument: company.accountantDocument ?? "", desde: "", hasta: "" };
  if (format === "pdf") {
    const columns: ReportColumn[] = headings.map((label, index) => ({
      label, weight: widths[index], align: index === 5 ? "right" : index === 6 ? "center" : "left",
    }));
    const pdf = buildReportPdf({ title, subtitle, header, columns, orientation: "portrait",
      groups: headings.map((label) => ({ label, span: 1 })), omitFiscalPeriod: true,
      alternateRows: true, bodyGrid: false, pageMode: pageModeFrom(query.get("paginas")),
      rows: rows.map(({ cells, currency }) => cells.map((cell) => typeof cell === "number" ? formatCurrencyReportAmount(cell, currency) : cell)),
      showTotal: false, totalSpan: headings.length, totalValues: [],
    });
    return reportPdfResponse(pdf, "documentos-utilizados.pdf");
  }

  const sheet = XLSX.utils.aoa_to_sheet([
    [title], [subtitle],
    ["1. Identificador del Contribuyente", header.legalName, header.ruc],
    ["2. Representante Legal", header.representativeName],
    ["3. Identificador del Contador", header.accountantName, header.accountantDocument],
    headings, ...rows.map(({ cells }) => cells),
  ]);
  sheet["!merges"] = ["A1:G1", "A2:G2"].map(XLSX.utils.decode_range);
  sheet["!cols"] = widths.map((width) => ({ wch: Math.max(10, Math.round(width / 4)) }));
  rows.forEach(({ currency }, index) => { sheet[`F${index + 7}`].z = reportCurrencyDecimals(currency) ? "#,##0.00" : "#,##0"; });
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "Documentos utilizados");
  return new NextResponse(new Uint8Array(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" })), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="documentos-utilizados.xlsx"' },
  });
}

export const GET = withCompanyAccess(handleGet);
