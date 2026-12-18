import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { withCompanyAccess } from "@/lib/company-route-access";
import { guardMutation } from "@/lib/security";
import { normalizeRuc } from "@/lib/ruc";
import { money } from "@/lib/money";
import { closedAccountingPeriodMessage } from "@/lib/accounting-period-errors";
import { voucherAccountingStatus } from "@/lib/voucher-journal";
import { postWithholdingTx, prepareReceivedWithholding, withholdingBalanceError } from "@/lib/received-withholding-server";
import { previewMarangatuWithholdings } from "@/lib/marangatu-retenciones";
import { withholdingPercentFromAmount } from "@/lib/received-withholdings";

const schema = z.object({
  companyId: z.string().min(1).max(64),
  periodFrom: z.iso.date(),
  periodTo: z.iso.date(),
  processAs: z.enum(["DRAFT", "POSTED"]),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(5000),
});
type Row = ReturnType<typeof previewMarangatuWithholdings>[number];

async function linkDraft(id: string, companyId: string, partyId: string, row: Row, userId: string, post: boolean) {
  if (!row.invoice) return "La planilla no informa la factura de venta.";
  const candidates = await prisma.fiscalVoucher.findMany({
    where: { companyId, partyId, kind: "SALE", number: row.invoice },
    include: { journals: { select: { status: true } } },
  });
  const invoices = candidates.filter((invoice) => voucherAccountingStatus(invoice.journals) === "POSTED");
  if (invoices.length !== 1) return invoices.length
    ? "Hay más de una factura contabilizada con la misma referencia."
    : `Falta la factura de venta contabilizada ${row.invoice}.`;
  const [invoice] = invoices;
  if (invoice.currency !== "PYG") return "Revisá manualmente la moneda de la factura de venta.";
  const amounts = {
    base10: money(invoice.base10), vat10: money(invoice.vat10),
    base5: money(invoice.base5), vat5: money(invoice.vat5),
    exempt: money(invoice.exempt), total: money(invoice.total),
  };
  const retentionPercent = withholdingPercentFromAmount(amounts, row.withheld);
  if (!retentionPercent) return "El IVA de la factura no permite reproducir el importe retenido.";
  const prepared = await prepareReceivedWithholding({
    companyId, date: row.date, partyId, timbrado: row.timbrado, number: row.number,
    stampType: "VIRTUAL", form145: "ORIGINAL", currency: "PYG", exchangeRate: 1,
    retentionPercent, invoiceIds: [invoice.id], observation: null,
  }, id);
  if ("error" in prepared) return prepared.error;
  if (prepared.totals.withheld !== row.withheld) return "El importe calculado difiere del informado por Marangatu.";

  await prisma.$transaction(async (tx) => {
    const draft = await tx.fiscalVoucher.update({
      where: { id },
      data: {
        ...prepared.amounts, retentionPercent,
        ...(post ? {} : { proposedJournal: prepared.proposed }),
        withholdingApplications: { create: prepared.applications },
      },
    });
    const conflicts = await tx.withholdingApplication.findMany({
      where: { invoiceId: invoice.id, withholdingId: { not: id } },
      include: { withholding: { select: { journals: { select: { status: true } } } } },
    });
    if (conflicts.some((conflict) => voucherAccountingStatus(conflict.withholding.journals) !== "VOID")) {
      throw new Error("La factura ya está vinculada a otra retención.");
    }
    if (!post) return;
    const balanceError = await withholdingBalanceError(id, tx);
    if (balanceError) throw new Error(balanceError);
    const seq = await tx.journalEntry.aggregate({ where: { companyId }, _max: { number: true } });
    await postWithholdingTx(tx, {
      withholding: draft, lines: prepared.proposed, journalNumber: (seq._max.number ?? 0) + 1, userId,
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return null;
}

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || parsed.data.periodFrom > parsed.data.periodTo) {
    return NextResponse.json({ error: "Revisá el período y la planilla (máximo 5000 filas)." }, { status: 400 });
  }

  const { companyId, rows, periodFrom, periodTo, processAs } = parsed.data;
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: { ruc: true },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });
  const companyRuc = normalizeRuc(company.ruc).formatted;
  const results: Array<{ rowNumber: number; status: string; message: string }> = [];
  const summary = { created: 0, posted: 0, drafts: 0, duplicates: 0, errors: 0, total: rows.length };
  for (const row of previewMarangatuWithholdings(rows, { from: periodFrom, to: periodTo })) {
    const record = (status: string, message: string) => results.push({ rowNumber: row.rowNumber, status, message });
    if (row.status !== "ok") {
      if (row.status === "duplicate") summary.duplicates++;
      if (row.status === "error") summary.errors++;
      record(row.status, row.message);
      continue;
    }
    if (row.companyRuc !== companyRuc) {
      summary.errors++;
      record("error", "El RUC informado no corresponde a la empresa activa.");
      continue;
    }
    try {
      const draft = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext(${`marangatu-retenciones:${companyId}`}))) AS locked`;
        const parties = await tx.party.findMany({
          where: { companyId, docType: "RUC", document: { in: [row.customerRuc, row.customerRuc.split("-")[0]] } },
          take: 2,
        });
        if (parties.length > 1 || (parties[0] && !parties[0].active)) {
          throw new Error("Revisá el cliente: hay fichas duplicadas o inactivas para el RUC.");
        }
        let party = parties[0];
        if (!party) {
          party = await tx.party.create({ data: {
            companyId, kind: "CUSTOMER", docType: "RUC", document: row.customerRuc, name: row.customerName,
          } });
        } else if (party.kind === "SUPPLIER") {
          party = await tx.party.update({ where: { id: party.id }, data: { kind: "BOTH" } });
        }
        const duplicates = await tx.fiscalVoucher.findMany({
          where: { companyId, partyId: party.id, kind: "RECEIVED_WITHHOLDING", timbrado: row.timbrado, number: row.number },
          select: { journals: { select: { status: true } } },
        });
        if (duplicates.some((item) => voucherAccountingStatus(item.journals) !== "VOID")) return null;
        return tx.fiscalVoucher.create({
          data: {
            companyId, partyId: party.id, kind: "RECEIVED_WITHHOLDING",
            documentType: "RETENCION", date: new Date(row.date), number: row.number, timbrado: row.timbrado,
            stampType: "VIRTUAL", form145: "ORIGINAL", withheldAmount: row.withheld, cash: false,
            observation: `Importado de Marangatu. Factura de venta: ${row.invoice || "sin referencia"}. IVA retenido informado: PYG ${row.withheld}.`,
          },
          select: { id: true, partyId: true },
        });
      });
      if (!draft) {
        summary.duplicates++;
        record("duplicate", "La retención ya existe.");
        continue;
      }
      summary.created++;
      let pending: string | null;
      try {
        pending = await linkDraft(draft.id, companyId, draft.partyId!, row, user.id, processAs === "POSTED");
      } catch (error) {
        pending = closedAccountingPeriodMessage(error) || (error instanceof Prisma.PrismaClientKnownRequestError
          ? "No se pudo vincular o contabilizar la retención. Revisá el borrador."
          : error instanceof Error ? error.message : "Revisá el borrador.");
      }
      if (!pending && processAs === "POSTED") {
        summary.posted++;
        record("posted", "Retención contabilizada.");
        continue;
      }
      summary.drafts++;
      record("draft", pending ? `Quedó en borrador. ${pending}` : "Guardada en borrador y vinculada a la factura.");

    } catch (error) {
      summary.errors++;
      record("error", error instanceof Error && !(error instanceof Prisma.PrismaClientKnownRequestError)
        ? error.message : "No se pudo guardar la retención.");
    }
  }
  return NextResponse.json({ summary, results });
}

export const POST = withCompanyAccess(handlePost);
