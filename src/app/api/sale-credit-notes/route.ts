import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { validateJournalLines } from "@/lib/journals";
import {
  FORM_145_OPTIONS,
  deriveSaleAmounts,
  normalizeCdc,
  normalizeInvoiceNumber,
  saleTotal,
} from "@/lib/sales";
import {
  SALE_CREDIT_NOTE_STAMP_TYPES,
  SALE_CREDIT_NOTE_TYPES,
  validateSaleCreditNoteInput,
} from "@/lib/sale-credit-notes";
import {
  buildSaleCreditNoteJournalForCause,
  creditNoteInclude,
  invoiceMoneyForSaleNote,
  serializeCreditNote,
  validateRelatedSale,
} from "@/lib/sale-credit-note-server";
import { saleCreditNoteStampError } from "@/lib/sale-stamps";
import {
  attachAccountsToProposed,
  normalizeProposedJournal,
  voucherAccountingStatus,
} from "@/lib/voucher-journal";
import { money } from "@/lib/money";

const stampCodes = SALE_CREDIT_NOTE_STAMP_TYPES.map((t) => t.code) as [
  string,
  ...string[],
];
const form145Codes = FORM_145_OPTIONS.map((t) => t.code) as [string, ...string[]];
const creditNoteTypeCodes = SALE_CREDIT_NOTE_TYPES.map((t) => t.code) as [
  string,
  ...string[],
];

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
  relatedVoucherId: z.string().min(1),
  creditNoteType: z.enum(creditNoteTypeCodes).default("DEVOLUCION"),
  stampType: z.enum(stampCodes).default("ELECTRONICO"),
  timbrado: z.string().min(1),
  stampId: z.string().nullable().optional(),
  number: z.string().min(1),
  series: z.string().nullable().optional(),
  cdc: z.string().nullable().optional(),
  currency: z.string().default("PYG"),
  exchangeRate: z.number().positive().default(1),
  form145: z.enum(form145Codes).default("ORIGINAL"),
  base10: z.number().nonnegative().default(0),
  vat10: z.number().nonnegative().optional(),
  base5: z.number().nonnegative().default(0),
  vat5: z.number().nonnegative().optional(),
  exempt: z.number().nonnegative().default(0),
  rounding: z.number().default(0),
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
    return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) {
    return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  }
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const invoicesFor = request.nextUrl.searchParams.get("invoicesFor");
  if (invoicesFor !== null) {
    const sales = await prisma.fiscalVoucher.findMany({
      where: {
        companyId,
        kind: "SALE",
        ...(invoicesFor ? { partyId: invoicesFor } : {}),
      },
      include: {
        party: { select: { id: true, name: true, document: true } },
        journals: { include: { lines: true } },
        creditNotes: { include: { journals: { include: { lines: true } } } },
      },
      orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    });
    const invoices = sales
      .filter((row) => voucherAccountingStatus(row.journals) === "POSTED")
      .map((row) => {
        const active = row.creditNotes.filter(
          (note) => voucherAccountingStatus(note.journals) !== "VOID",
        );
        const used = active.reduce((sum, note) => sum + money(note.total), 0);
        return {
          id: row.id,
          date: row.date.toISOString().slice(0, 10),
          number: row.number,
          timbrado: row.timbrado,
          partyId: row.partyId,
          party: row.party,
          currency: row.currency,
          exchangeRate: money(row.exchangeRate),
          cash: row.cash,
          dueDate: row.dueDate ? row.dueDate.toISOString().slice(0, 10) : null,
          installments: row.installments,
          form145: row.form145,
          base10: money(row.base10),
          vat10: money(row.vat10),
          base5: money(row.base5),
          vat5: money(row.vat5),
          exempt: money(row.exempt),
          total: money(row.total),
          remaining: money(money(row.total) - used),
          appliedNoteIds: active.map((note) => note.id),
        };
      })
      .filter((row) => row.remaining > 0.009 || row.appliedNoteIds.length > 0);
    return NextResponse.json({ invoices });
  }

  const rows = await prisma.fiscalVoucher.findMany({
    where: { companyId, kind: "SALE_CREDIT_NOTE" },
    include: creditNoteInclude,
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  });

  return NextResponse.json({ creditNotes: rows.map(serializeCreditNote) });
}

async function post(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
  }

  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const amounts = deriveSaleAmounts({
    base10: body.data.base10,
    base5: body.data.base5,
    exempt: body.data.exempt,
    rounding: body.data.rounding,
    vat10: body.data.vat10,
    vat5: body.data.vat5,
  });

  const number = normalizeInvoiceNumber(body.data.number);
  const cdcRaw = body.data.cdc ? normalizeCdc(body.data.cdc) : "";
  const input = {
    date: body.data.date,
    partyId: body.data.partyId,
    relatedVoucherId: body.data.relatedVoucherId,
    stampType: body.data.stampType,
    timbrado: body.data.timbrado.trim(),
    number: number || body.data.number.trim(),
    series: body.data.series?.trim() || null,
    cdc: cdcRaw || null,
    currency: body.data.currency.trim().toUpperCase() || "PYG",
    exchangeRate: body.data.exchangeRate,
    form145: body.data.form145,
    creditNoteType: body.data.creditNoteType,
    observation: body.data.observation?.trim() || null,
    ...amounts,
  };

  const validationError = validateSaleCreditNoteInput(input);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const stampErr = await saleCreditNoteStampError({
    companyId: company.id,
    stampType: input.stampType,
    timbrado: input.timbrado,
    number: input.number,
    date: input.date,
    stampId: body.data.stampId,
  });
  if (stampErr) {
    return NextResponse.json({ error: stampErr }, { status: 400 });
  }

  const invoiceMoney = await invoiceMoneyForSaleNote(
    company.id,
    input.relatedVoucherId,
  );
  const cash = invoiceMoney?.cash ?? true;

  const party = await prisma.party.findFirst({
    where: {
      id: input.partyId,
      companyId: company.id,
      active: true,
      kind: { in: ["CUSTOMER", "BOTH"] },
    },
  });
  if (!party) {
    return NextResponse.json(
      { error: "El cliente no pertenece a esta empresa o no está activo." },
      { status: 400 },
    );
  }

  const total = saleTotal(input);
  const related = await validateRelatedSale({
    companyId: company.id,
    relatedVoucherId: input.relatedVoucherId,
    partyId: party.id,
    currency: input.currency,
    date: input.date,
    amounts: { ...amounts, total },
  });
  if ("error" in related) {
    return NextResponse.json({ error: related.error }, { status: 400 });
  }

  const duplicate = await prisma.fiscalVoucher.findFirst({
    where: {
      companyId: company.id,
      kind: "SALE_CREDIT_NOTE",
      timbrado: input.timbrado,
      number: input.number,
    },
    include: { journals: { include: { lines: true } } },
  });
  if (duplicate && voucherAccountingStatus(duplicate.journals) !== "VOID") {
    return NextResponse.json(
      { error: "Ya existe una nota de crédito con ese timbrado y número." },
      { status: 409 },
    );
  }

  let journalLines = body.data.lines?.map((l) => ({
    accountId: l.accountId,
    partyId: l.partyId ?? null,
    debit: l.debit,
    credit: l.credit,
    memo: l.memo || "",
  }));

  if (!journalLines || input.currency !== "PYG") {
    const built = await buildSaleCreditNoteJournalForCause({
      companyId: company.id,
      relatedVoucherId: related.invoiceId,
      creditNoteType: input.creditNoteType,
      partyId: party.id,
      amounts: input,
      currency: input.currency,
      date: input.date,
      exchangeRate: input.exchangeRate,
    });
    if ("error" in built) {
      return NextResponse.json({ error: built.error }, { status: 400 });
    }
    journalLines = built.lines;
  }

  const validated = await validateJournalLines(company.id, journalLines);
  if ("error" in validated && validated.error) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const post = body.data.post === true;

  const result = await prisma.$transaction(async (tx) => {
    const voucher = await tx.fiscalVoucher.create({
      data: {
        companyId: company.id,
        kind: "SALE_CREDIT_NOTE",
        date: new Date(input.date),
        partyId: party.id,
        relatedVoucherId: related.invoiceId,
        creditNoteType: input.creditNoteType,
        cdc: input.cdc,
        stampType: input.stampType,
        documentType: "NOTA_CREDITO",
        saleType: invoiceMoney?.saleType ?? null,
        timbrado: input.timbrado,
        number: input.number,
        series: input.series,
        currency: input.currency,
        exchangeRate: input.exchangeRate,
        form145: input.form145,
        base10: input.base10,
        vat10: input.vat10,
        base5: input.base5,
        vat5: input.vat5,
        exempt: input.exempt,
        rounding: input.rounding ?? 0,
        total,
        cash,
        observation: input.observation,
      },
    });

    if (post) {
      const last = await tx.journalEntry.findFirst({
        where: { companyId: company.id, number: { not: null } },
        orderBy: { number: "desc" },
      });
      const journalNumber = (last?.number || 0) + 1;
      await tx.journalEntry.create({
        data: {
          companyId: company.id,
          voucherId: voucher.id,
          date: new Date(input.date),
          memo: `NC venta ${input.number}`.trim(),
          origin: "NC_VENTAS",
          status: "POSTED",
          number: journalNumber,
          partyId: party.id,
          authorId: user.id,
          lines: {
            create: journalLines!.map((l) => ({
              accountId: l.accountId,
              partyId: l.partyId,
              debit: l.debit,
              credit: l.credit,
              memo: l.memo || null,
            })),
          },
        },
      });
    } else {
      const accountIds = [...new Set(journalLines!.map((l) => l.accountId))];
      const accounts = await tx.account.findMany({
        where: { companyId: company.id, id: { in: accountIds } },
        select: { id: true, code: true, name: true, requiresAuxiliary: true },
      });
      const proposed = attachAccountsToProposed(
        normalizeProposedJournal(journalLines!),
        accounts,
      );
      await tx.fiscalVoucher.update({
        where: { id: voucher.id },
        data: { proposedJournal: proposed },
      });
    }

    const { refreshInvoiceBalance } = await import("@/lib/invoice-balance");
    await refreshInvoiceBalance(tx, related.invoiceId);
    return tx.fiscalVoucher.findUniqueOrThrow({
      where: { id: voucher.id },
      include: creditNoteInclude,
    });
  });

  return NextResponse.json({ creditNote: serializeCreditNote(result) });
}

export const POST = withCompanyAccess(withAccountingPeriodError(post));

export const GET = withCompanyAccess(handleGet);
