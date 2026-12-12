import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { prisma } from "@/lib/db";
import { derivePurchaseAmounts } from "@/lib/purchases";
import { PURCHASE_CREDIT_NOTE_TYPES } from "@/lib/purchase-credit-notes";
import { buildCreditNoteJournalForCause } from "@/lib/purchase-credit-note-server";

const creditNoteTypeCodes = PURCHASE_CREDIT_NOTE_TYPES.map((t) => t.code) as [
  string,
  ...string[],
];

const schema = z.object({
  companyId: z.string().min(1),
  relatedVoucherId: z.string().min(1),
  creditNoteType: z.enum(creditNoteTypeCodes).default("DEVOLUCION"),
  partyId: z.string().min(1),
  currency: z.string().default("PYG"),
  exchangeRate: z.number().positive().default(1),
  base10: z.number().nonnegative().default(0),
  vat10: z.number().nonnegative().optional(),
  base5: z.number().nonnegative().default(0),
  vat5: z.number().nonnegative().optional(),
  exempt: z.number().nonnegative().default(0),
  rounding: z.number().default(0),
});

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de compras" }, { status: 403 });
  }
  const body = schema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const company = await prisma.company.findFirst({
    where: {
      id: body.data.companyId,
      subscriptionId: user.subscriptionId,
      active: true,
    },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const amounts = derivePurchaseAmounts({
    base10: body.data.base10,
    base5: body.data.base5,
    exempt: body.data.exempt,
    rounding: body.data.rounding,
    vat10: body.data.vat10,
    vat5: body.data.vat5,
  });

  const requestedCurrency = body.data.currency.trim().toUpperCase() || "PYG";
  const invoice = await prisma.fiscalVoucher.findFirst({
    where: {
      id: body.data.relatedVoucherId,
      companyId: company.id,
      kind: "PURCHASE",
    },
    select: { currency: true, exchangeRate: true },
  });
  const currency = invoice?.currency || requestedCurrency;
  const exchangeRate =
    invoice && requestedCurrency !== invoice.currency
      ? invoice.currency === "PYG"
        ? 1
        : Number(invoice.exchangeRate)
      : body.data.exchangeRate;

  const built = await buildCreditNoteJournalForCause({
    companyId: company.id,
    relatedVoucherId: body.data.relatedVoucherId,
    creditNoteType: body.data.creditNoteType,
    partyId: body.data.partyId,
    amounts,
    currency,
    exchangeRate,
  });
  if ("error" in built) {
    return NextResponse.json({ error: built.error }, { status: 400 });
  }
  return NextResponse.json({ lines: built.lines });
}
