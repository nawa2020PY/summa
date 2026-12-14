import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/permissions";
import { buildAccountingBook, entryEstablishment, type BookEntry } from "@/lib/accounting-books";
import { DOCUMENT_TYPES, LEDGER_MODES } from "@/lib/accounting-book-options";
import { accountingBookPdf, accountingBookXlsx } from "@/lib/accounting-book-exports";
import { pageModeFrom, reportPdfResponse } from "@/lib/report-pdf";

const day = z.iso.date();
const querySchema = z.object({
  from: day, to: day,
  type: z.enum(DOCUMENT_TYPES.map((item) => item.value)).default("TODOS"),
  branch: z.string().default(""),
  party: z.string().default(""),
  account: z.string().default(""),
  parentCode: z.string().default(""),
  includeClosing: z.enum(["si", "no"]).default("si").transform((value) => value === "si"),
  order: z.enum(["fecha", "asiento"]).default("fecha"),
  group: z.enum(["asiento", "fecha"]).default("asiento"),
  initial: z.coerce.number().int().min(1).max(9_999_999).default(1),
  mode: z.enum(LEDGER_MODES.map((item) => item.value)).default("detalle"),
  description: z.enum(["operacion", "asiento"]).default("operacion"),
  activity: z.string().default(""),
});

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (!hasPermission(user, "asientos")) {
    return NextResponse.json({ error: "Sin permiso de asientos." }, { status: 403 });
  }
  const params = request.nextUrl.searchParams;
  const companyId = params.get("companyId");
  const kind = params.get("libro");
  const format = params.get("format");
  if (!companyId || (kind !== "diario" && kind !== "mayor")) {
    return NextResponse.json({ error: "Seleccioná una empresa y un libro." }, { status: 400 });
  }

  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId },
    select: {
      legalName: true, ruc: true, activity: true, representativeName: true,
      accountantName: true, accountantDocument: true,
      establishments: { orderBy: { number: "asc" }, select: { number: true, description: true, activity: true } },
    },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });

  if (format === "opciones") {
    const [parties, accounts] = await Promise.all([
      prisma.party.findMany({
        where: { companyId }, orderBy: { name: "asc" }, select: { id: true, name: true, document: true },
      }),
      kind === "mayor" ? prisma.account.findMany({
        where: { companyId, type: { in: ["IMPUTABLE", "MAYORIZADOR"] } }, orderBy: { code: "asc" },
        select: { id: true, code: true, name: true, type: true },
      }) : [],
    ]);
    return NextResponse.json({ activity: company.activity, parties, accounts, branches: company.establishments });
  }

  const parsed = querySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success || parsed.data.from > parsed.data.to || (format !== "pdf" && format !== "xlsx")) {
    return NextResponse.json({ error: "Revisá las fechas y los filtros del informe." }, { status: 400 });
  }
  const filters = parsed.data;
  const from = new Date(filters.from);
  const partySelect = { companyId: true, name: true, document: true };
  const entries = await prisma.$transaction(async (db) => {
    const opening = kind === "mayor" ? await db.journalEntry.findFirst({
      where: { companyId, status: "POSTED", kind: "APERTURA", date: { lte: from } },
      orderBy: { date: "desc" }, select: { date: true },
    }) : null;
    return db.journalEntry.findMany({
      where: {
        companyId,
        status: "POSTED",
        date: { gte: kind === "diario" ? from : opening?.date, lte: new Date(filters.to) },
      },
      select: {
        id: true, number: true, date: true, kind: true, origin: true, memo: true, partyId: true,
        party: kind === "diario" ? { select: partySelect } : false,
        voucher: {
          select: {
            kind: true, documentType: true, number: true, date: true, partyId: true,
            creditNoteType: true, cash: true, party: kind === "diario" ? { select: partySelect } : false, receiptBook: { select: { establishment: true } },
          },
        },
        lines: {
          orderBy: { id: "asc" },
          select: {
            accountId: true, partyId: true, memo: true, debit: true, credit: true,
            party: kind === "diario" ? { select: partySelect } : false,
            account: { select: { code: true, name: true } },
          },
        },
      },
    });
  }, { isolationLevel: "RepeatableRead" });
  const companyParty = (party: { companyId: string; name: string; document: string } | null | undefined) =>
    party?.companyId === companyId ? { name: party.name, document: party.document } : null;
  const source: BookEntry[] = entries.map(({ date, voucher, lines, ...entry }) => ({
    ...entry,
    party: companyParty(entry.party),
    date: date.toISOString().slice(0, 10),
    voucher: voucher ? {
      ...voucher, party: companyParty(voucher.party), date: voucher.date.toISOString().slice(0, 10),
      establishment: voucher.receiptBook?.establishment ?? null,
    } : null,
    lines: lines.map(({ account, debit, credit, ...line }) => ({
      ...line, party: companyParty(line.party), ...account, debit: Number(debit), credit: Number(credit),
    })),
  }));
  const branchActivity = new Map(company.establishments.map(({ number, activity }) => [number, activity]));
  const report = buildAccountingBook(kind, source, filters, (entry) =>
    !filters.activity || (branchActivity.get(entryEstablishment(entry) ?? "") || company.activity) === filters.activity);
  const header = {
    legalName: company.legalName, ruc: company.ruc, representativeName: company.representativeName ?? "",
    accountantName: company.accountantName ?? "", accountantDocument: company.accountantDocument ?? "",
    desde: filters.from, hasta: filters.to,
  };
  const subtitle = [
    filters.type !== "TODOS" && `TIPO: ${DOCUMENT_TYPES.find((item) => item.value === filters.type)?.label}`,
    (filters.activity || company.activity) && `ACTIVIDAD: ${filters.activity || company.activity}`,
  ].filter(Boolean).join(" · ");
  if (format === "pdf") {
    return reportPdfResponse(accountingBookPdf(kind, header, report, subtitle,
      params.get("encabezado") || "MOSTRAR_TODO", pageModeFrom(params.get("paginas"))), `libro-${kind}.pdf`);
  }
  return new NextResponse(new Uint8Array(accountingBookXlsx(kind, header, report, subtitle)), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="libro-${kind}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}

export const GET = withCompanyAccess(handleGet);
