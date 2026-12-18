import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { POST as createSale } from "@/app/api/sales/route";
import { getSessionUser } from "@/lib/auth";
import { withCompanyAccess } from "@/lib/company-route-access";
import { prisma } from "@/lib/db";
import { type MarangatuSalePreviewRow, parseMarangatuSales, validImportDate } from "@/lib/marangatu-sales";
import { companyPermissions } from "@/lib/operator-access";
import { validateCdc, normalizeCdc } from "@/lib/purchases";
import { saleStampTypeByMedium, stampCoversSaleNumber } from "@/lib/sale-stamps";
import { guardMutation } from "@/lib/security";
import { documentCodesForSaleStampType, isStampActiveOn, padStampPart } from "@/lib/stamps";

const inputSchema = z.object({
  companyId: z.string().min(1),
  from: z.string().refine(validImportDate),
  to: z.string().refine(validImportDate),
  defaultDueDate: z.union([z.literal(""), z.string().refine(validImportDate)]).optional(),
  action: z.enum(["preview", "process"]),
  processAs: z.enum(["DRAFT", "POSTED"]),
  rows: z.array(z.record(z.string(), z.unknown())).max(5000),
});

const documentBase = (value: string) => value.trim().toUpperCase().replace(/-\d$/, "");

export const POST = withCompanyAccess(async (request: NextRequest) => {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || parsed.data.from > parsed.data.to) {
    return NextResponse.json({ error: "Revisá el período y el vencimiento. El máximo es 5.000 filas." }, { status: 400 });
  }
  const { companyId, from, to, rows, defaultDueDate, action, processAs } = parsed.data;
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: { ruc: true },
  });
  const permissions = companyPermissions(user, companyId);
  if (!company || !permissions.includes("ventas") || !permissions.includes("marangatu")) {
    return NextResponse.json({ error: "Necesitás permiso para importación Marangatu y facturas de venta." }, { status: 403 });
  }

  const sales = parseMarangatuSales(rows, from, to);
  if (!sales.length) return NextResponse.json({ rows: [] });
  const [stamps, parties, existing] = await Promise.all([
    prisma.stamp.findMany({ where: { companyId, number: { in: [...new Set(sales.map((row) => row.timbrado))] } } }),
    prisma.party.findMany({
      where: { companyId, active: true, kind: { in: ["CUSTOMER", "BOTH"] } },
      select: { id: true, name: true, document: true, docType: true },
    }),
    prisma.fiscalVoucher.findMany({
      where: { companyId, kind: "SALE", OR: [
        { timbrado: { in: [...new Set(sales.map((row) => row.timbrado))] } },
        { cdc: { in: sales.map((row) => normalizeCdc(row.cdc)).filter(Boolean) } },
      ] },
      select: { timbrado: true, number: true, cdc: true },
    }),
  ]);
  const seen = new Set(existing.map((row) => `${row.timbrado}|${row.number}`));
  const seenCdcs = new Set(existing.flatMap((row) => row.cdc ? [row.cdc] : []));
  const results: MarangatuSalePreviewRow[] = [];

  for (const row of sales) {
    const { rowNumber, date, number, timbrado, customerDocument, cash, foreign, total } = row;
    const [establishment, point, serial] = number.split("-");
    const customers = parties.filter((party) =>
      (!row.customerType || party.docType.toUpperCase() === row.customerType ||
        (row.customerType === "CEDULA DE IDENTIDAD" && party.docType === "CI")) &&
      (party.docType === "RUC" ? documentBase(party.document) === documentBase(customerDocument) : party.document === customerDocument));
    const customer = customers.length === 1 ? customers[0] : null;
    const registered = stamps.filter((stamp) => {
      const type = saleStampTypeByMedium[stamp.generationMedium];
      return stamp.number === timbrado && type && documentCodesForSaleStampType(type).includes(stamp.documentTypeCode);
    });
    const branch = registered.filter((stamp) => padStampPart(stamp.establishmentNumber) === establishment &&
      padStampPart(stamp.expeditionPointCode) === point);
    const valid = branch.filter((stamp) => isStampActiveOn(stamp, date) && stampCoversSaleNumber(stamp, Number(serial)));
    const stamp = valid.length === 1 ? valid[0] : null;
    const cdc = normalizeCdc(row.cdc);
    const dueDate = row.dueDate || defaultDueDate || "";
    const key = `${timbrado}|${number}`;
    const report = (status: MarangatuSalePreviewRow["status"], message: string) => {
      results.push({ rowNumber, date, number, timbrado, customerDocument, cash, foreign, total,
        customerName: customer?.name ?? row.customerName, status, message });
    };

    const issue = row.issue || (documentBase(row.informant) !== documentBase(company.ruc) ? "El RUC informante no coincide con la empresa activa."
      : !registered.length ? "El timbrado no está registrado para facturas de venta de esta empresa."
      : !branch.length ? "El establecimiento o el punto de expedición no coincide con Timbrados."
      : !valid.length ? "Verificá la vigencia y el rango de numeración del timbrado."
      : !stamp ? "Hay más de un timbrado válido para la factura."
      : (stamp.generationMedium === "7" || cdc) && validateCdc(cdc) ? "Indicá un CDC válido para el comprobante."
      : !customer ? "El cliente debe estar registrado y activo en la empresa, con identificación única."
      : !cash && (!validImportDate(dueDate) || dueDate < date) ? "Indicá un vencimiento de crédito igual o posterior a la emisión."
      : "");
    if (issue || !stamp || !customer) {
      report("error", issue);
      continue;
    }
    if (seen.has(key) || (cdc && seenCdcs.has(cdc))) {
      report("duplicate", "La factura ya está registrada o se repite en la planilla.");
      continue;
    }
    seen.add(key);
    if (cdc) seenCdcs.add(cdc);
    const observation = foreign
      ? "Importado de Marangatu en guaraníes. Actualizar la moneda y la tasa de cambio reales."
      : !row.foreignKnown ? "Importado de Marangatu. La planilla no indica si la operación fue en moneda extranjera." : "";
    if (action === "preview") {
      report("ok", observation);
      continue;
    }

    const post = processAs === "POSTED" && !foreign;
    try {
      const headers = new Headers(request.headers);
      headers.delete("content-length");
      const response = await createSale(new NextRequest(new URL("/api/sales", request.url), {
        method: "POST",
        headers,
        body: JSON.stringify({
          companyId, date, number, timbrado, cash, cdc: cdc || null, partyId: customer.id,
          stampId: stamp.id, stampType: saleStampTypeByMedium[stamp.generationMedium],
          base10: row.base10, vat10: row.vat10, base5: row.base5, vat5: row.vat5,
          exempt: row.exempt, currency: "PYG", exchangeRate: 1,
          dueDate: cash ? null : dueDate, observation, post, marangatuImport: true,
        }),
      }));
      const data = await response.json();
      if (!response.ok) {
        report(response.status === 409 && data.error === "La factura ya está registrada." ? "duplicate" : "error",
          data.error || "No se pudo importar la factura.");
      } else {
        report(post ? "posted" : "draft", observation || "Factura importada.");
      }
    } catch {
      report("error", "No se pudo importar la factura.");
    }
  }

  return NextResponse.json({ rows: results });
});
