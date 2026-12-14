import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { nextJournalNumber } from "@/lib/journals";
import {
  issuedWithholdingBalanceError,
  issuedWithholdingInclude,
  listIssuedWithholdingInvoices,
  postIssuedWithholdingTx,
  prepareIssuedWithholding,
  serializeIssuedWithholding,
} from "@/lib/issued-withholding-server";

const lineSchema = z.object({
  accountId: z.string().min(1),
  partyId: z.string().nullable().optional(),
  debit: z.number().nonnegative(),
  credit: z.number().nonnegative(),
  memo: z.string().optional(),
});

const createSchema = z.object({
  companyId: z.string().min(1),
  date: z.string().min(1),
  partyId: z.string().min(1),
  timbrado: z.string().default(""),
  stampType: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  series: z.string().nullable().optional(),
  form145: z.string().nullable().optional(),
  number: z.string().min(1),
  currency: z.string().default("PYG"),
  exchangeRate: z.number().positive().default(1),
  retentionPercent: z.number().positive().default(30),
  invoiceIds: z.array(z.string().min(1)).default([]),
  observation: z.string().nullable().optional(),
  lines: z.array(lineSchema).min(2).optional(),
  post: z.boolean().optional(),
});

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const invoicesFor = request.nextUrl.searchParams.get("invoicesFor");
  if (invoicesFor !== null) {
    const invoices = await listIssuedWithholdingInvoices({
      companyId,
      partyId: invoicesFor || undefined,
      currency: request.nextUrl.searchParams.get("currency") || undefined,
      excludeId: request.nextUrl.searchParams.get("excludeId") || undefined,
    });
    return NextResponse.json({ invoices });
  }

  const rows = await prisma.fiscalVoucher.findMany({
    where: { companyId, kind: "ISSUED_WITHHOLDING" },
    include: issuedWithholdingInclude,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  });
  return NextResponse.json({ withholdings: rows.map(serializeIssuedWithholding) });
}

async function post(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  }
  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const prepared = await prepareIssuedWithholding({
    ...body.data,
    observation: body.data.observation?.trim() || null,
  });
  if ("error" in prepared) {
    return NextResponse.json(
      { error: prepared.error },
      { status: prepared.status ?? 400 },
    );
  }

  const created = await prisma.fiscalVoucher.create({
    data: {
      companyId: company.id,
      kind: "ISSUED_WITHHOLDING",
      documentType: "RETENCION",
      date: new Date(body.data.date),
      partyId: body.data.partyId,
      timbrado: body.data.timbrado.trim(),
      stampType: body.data.stampType || null,
      dueDate: body.data.dueDate ? new Date(body.data.dueDate) : null,
      series: body.data.series || null,
      form145: body.data.form145 || "ORIGINAL",
      number: prepared.number,
      currency: prepared.currency,
      exchangeRate: prepared.exchangeRate,
      retentionPercent: body.data.retentionPercent,
      withheldAmount: prepared.totals.withheld,
      base10: prepared.amounts.base10,
      vat10: prepared.amounts.vat10,
      base5: prepared.amounts.base5,
      vat5: prepared.amounts.vat5,
      exempt: prepared.amounts.exempt,
      total: prepared.amounts.total,
      cash: false,
      observation: body.data.observation?.trim() || null,
      proposedJournal: prepared.proposed,
      withholdingApplications: {
        create: prepared.applications.map((a) => ({
          invoiceId: a.invoiceId,
          amount: a.amount,
        })),
      },
    },
  });

  if (body.data.post) {
    const balanceError = await issuedWithholdingBalanceError(created.id);
    if (balanceError) {
      await prisma.fiscalVoucher.delete({ where: { id: created.id } });
      return NextResponse.json({ error: balanceError }, { status: 400 });
    }
    const journalNumber = await nextJournalNumber(company.id);
    await prisma.$transaction(async (tx) => {
      await postIssuedWithholdingTx(tx, {
        withholding: created,
        lines: prepared.proposed,
        journalNumber,
        userId: user.id,
      });
    });
  }

  const row = await prisma.fiscalVoucher.findUniqueOrThrow({
    where: { id: created.id },
    include: issuedWithholdingInclude,
  });
  return NextResponse.json({ withholding: serializeIssuedWithholding(row) });
}

export const POST = withCompanyAccess(withAccountingPeriodError(post));

export const GET = withCompanyAccess(handleGet);
