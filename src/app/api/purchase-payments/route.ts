import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { CurrencyRevaluationError } from "@/lib/currency-revaluation-server";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { nextJournalNumber } from "@/lib/journals";
import { bumpReceiptBook, ensureDefaultReceiptBook } from "@/lib/sale-receipt-server";
import {
  listPurchaseInvoicesWithBalance,
  postPaymentTx,
  receiptInclude,
  serializeReceipt,
} from "@/lib/purchase-payment-server";
import { preparePurchasePayment } from "@/lib/purchase-payment-save";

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
  receiptBookId: z.string().min(1),
  number: z.string().min(1),
  currency: z.string().default("PYG"),
  exchangeRate: z.number().positive().default(1),
  total: z.number().positive(),
  otherInvoicesAmount: z.number().nonnegative().default(0),
  applications: z
    .array(z.object({ invoiceId: z.string().min(1), amount: z.number().positive() }))
    .default([]),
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
    return NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const invoicesFor = request.nextUrl.searchParams.get("invoicesFor");
  if (invoicesFor !== null) {
    const invoices = await listPurchaseInvoicesWithBalance({
      companyId,
      partyId: invoicesFor || undefined,
      currency: request.nextUrl.searchParams.get("currency") || undefined,
    });
    return NextResponse.json({ invoices });
  }

  await ensureDefaultReceiptBook(companyId, "PAGOS");
  const rows = await prisma.fiscalVoucher.findMany({
    where: { companyId, kind: "PURCHASE_PAYMENT" },
    include: receiptInclude,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  });
  return NextResponse.json({ receipts: rows.map(serializeReceipt) });
}

async function post(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 });
  }
  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const prepared = await preparePurchasePayment({
    ...body.data,
    observation: body.data.observation?.trim() || null,
  });
  if ("error" in prepared) {
    return NextResponse.json(
      { error: prepared.error },
      { status: prepared.status ?? 400 },
    );
  }

  const journalNumber = body.data.post
    ? await nextJournalNumber(company.id)
    : null;

  try {
    const created = await prisma.$transaction(async (tx) => {
      const voucher = await tx.fiscalVoucher.create({
        data: {
          companyId: company.id,
          kind: "PURCHASE_PAYMENT",
          documentType: "RECIBO",
          date: new Date(body.data.date),
          partyId: body.data.partyId,
          receiptBookId: body.data.receiptBookId,
          number: prepared.number,
          currency: prepared.currency,
          exchangeRate: prepared.exchangeRate,
          total: body.data.total,
          otherInvoicesAmount: body.data.otherInvoicesAmount,
          cash: false,
          observation: body.data.observation?.trim() || null,
          proposedJournal: prepared.proposed,
          receiptApplications: {
            create: prepared.applications.map((a) => ({
              invoiceId: a.invoiceId,
              amount: a.amount,
              accountingRate: a.invoiceRate,
            })),
          },
        },
      });
      await bumpReceiptBook(tx, body.data.receiptBookId, prepared.sequence);
      if (body.data.post && journalNumber != null) {
        await postPaymentTx(tx, {
          receipt: voucher,
          lines: prepared.proposed,
          journalNumber,
          userId: user.id,
        });
      }
      return tx.fiscalVoucher.findUniqueOrThrow({
        where: { id: voucher.id },
        include: receiptInclude,
      });
    });

    return NextResponse.json({ receipt: serializeReceipt(created) });
  } catch (error) {
    if (error instanceof CurrencyRevaluationError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}

export const POST = withCompanyAccess(withAccountingPeriodError(post));

export const GET = withCompanyAccess(handleGet);
