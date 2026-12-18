import { createHash } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { getSessionUser } from "@/lib/auth";
import { withCompanyAccess } from "@/lib/company-route-access";
import { prisma } from "@/lib/db";
import {
  marangatuSelect, marangatuStamps, prepareMarangatuRow, rucWithoutDv, type TaxFlags,
} from "@/lib/marangatu-export";
import XLSX from "@/lib/xlsx-vendor";

const LIMIT = 5000;
const responseHeaders = { "Cache-Control": "private, no-store" };

export const GET = withCompanyAccess(async function GET(request: NextRequest) {
  const user = await getSessionUser();
  const params = request.nextUrl.searchParams;
  const companyId = params.get("companyId");
  const period = params.get("period") ?? "";
  const type = params.get("type");
  const batch = Number(params.get("batch") ?? "1");
  const identifier = (params.get("identifier") ?? "").trim().toUpperCase();
  const format = params.get("format") ?? "preview";
  const taxes: TaxFlags = [params.get("iva") ?? "", params.get("ire") ?? "", params.get("irp") ?? ""];
  const error = (message: string, status = 400) =>
    NextResponse.json({ error: message }, { status, headers: responseHeaders });

  if (!user || !companyId) return error("Seleccioná una empresa.", 403);
  if ((type !== "compras" && type !== "ventas") || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(period)
      || period < "2021-01" || period > "9998-12" || !Number.isSafeInteger(batch) || batch < 1 || batch > 100000) {
    return error("Revisá el período fiscal, el tipo de registro y el lote.");
  }
  if (!/^[A-Z0-9]{1,5}$/.test(identifier)) return error("Ingresá un identificador de 1 a 5 letras o números.");
  if (taxes.some((flag) => flag !== "S" && flag !== "N") || !taxes.includes("S")) {
    return error("Indicá Sí o No en cada impuesto y seleccioná al menos uno.");
  }
  if (!["preview", "txt", "zip"].includes(format)) return error("Formato de descarga inválido.");

  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: { ruc: true, legalName: true },
  });
  if (!company) return error("Sin acceso a la empresa solicitada.", 403);
  const ruc = rucWithoutDv(company.ruc);
  if (!ruc) return error("Revisá el RUC registrado en la ficha de la empresa.");

  const [year, month] = period.split("-");
  const start = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
  const end = new Date(Date.UTC(Number(year), Number(month), 1));
  const statusFilter: Prisma.FiscalVoucherWhereInput = {
    OR: [
      { journals: { some: { companyId, status: "POSTED" } } },
      ...(type === "ventas" ? [{ kind: "SALE", journals: { some: { companyId, status: "VOID" } } }] as const : []),
    ],
  };
  const base: Prisma.FiscalVoucherWhereInput = {
    companyId, date: { gte: start, lt: end },
    kind: { in: type === "compras" ? ["PURCHASE", "SALE_CREDIT_NOTE"] : ["SALE", "PURCHASE_CREDIT_NOTE"] },
    AND: [statusFilter],
  };
  const where: Prisma.FiscalVoucherWhereInput = {
    ...base,
    AND: [statusFilter, { OR: marangatuStamps[type] }, { OR: [{ cdc: null }, { cdc: "" }] }],
  };
  const [total, eligible, vouchers] = await prisma.$transaction([
    prisma.fiscalVoucher.count({ where: base }),
    prisma.fiscalVoucher.count({ where }),
    prisma.fiscalVoucher.findMany({
      where, select: marangatuSelect, orderBy: [{ date: "asc" }, { number: "asc" }, { id: "asc" }],
      skip: (batch - 1) * LIMIT, take: LIMIT,
    }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  const prepared = vouchers.map((voucher) => prepareMarangatuRow(voucher, type, taxes));
  const rows = prepared.map(({ preview }) => preview);
  const valid = prepared.flatMap(({ columns }) => columns ? [columns] : []);
  const errors = rows.filter((row) => row.error).length;
  const ready = valid.length > 0 && errors === 0;
  const stem = `${ruc}_REG_${month}${year}_${identifier}`;
  const fingerprint = createHash("sha256").update(JSON.stringify([companyId, type, batch, stem, taxes, prepared])).digest("hex");
  if (format === "preview") {
    return NextResponse.json({
      company: company.legalName, rows, eligible, batches: Math.ceil(eligible / LIMIT),
      omitted: total - eligible, ready, errors, exportable: valid.length,
      annulled: rows.filter((row) => row.voided).length, stem, fingerprint,
    }, { headers: responseHeaders });
  }

  if (params.get("fingerprint") !== fingerprint || !ready) {
    return error("Volvé a precargar el lote para revisar los comprobantes antes de descargar.", 409);
  }
  const txt = valid.map((columns) => columns.join("\t")).join("\r\n") + "\r\n";
  const headers = {
    ...responseHeaders,
    "Content-Disposition": `attachment; filename="${stem}.${format}"`,
    "Content-Type": format === "txt" ? "text/plain; charset=utf-8" : "application/zip",
  };
  if (format === "txt") return new Response(txt, { headers });
  const archive = XLSX.CFB.utils.cfb_new();
  XLSX.CFB.utils.cfb_add(archive, `${stem}.txt`, Buffer.from(txt, "utf8"));
  const zip: Buffer = XLSX.CFB.write(archive, { type: "buffer", fileType: "zip", compression: true });
  return new Response(new Uint8Array(zip), { headers });
});
