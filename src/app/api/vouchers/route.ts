import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { money } from "@/lib/money";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import type { VoucherKind } from "@prisma/client";

const schema = z.object({
  companyId: z.string(),
  kind: z.enum([
    "PURCHASE",
    "SALE",
    "PURCHASE_CREDIT_NOTE",
    "SALE_CREDIT_NOTE",
  ]),
  date: z.string(),
  partyId: z.string().optional(),
  timbrado: z.string().optional(),
  number: z.string().optional(),
  currency: z.string().default("PYG"),
  exchangeRate: z.number().positive().default(1),
  base10: z.number().nonnegative().default(0),
  vat10: z.number().nonnegative().default(0),
  base5: z.number().nonnegative().default(0),
  vat5: z.number().nonnegative().default(0),
  exempt: z.number().nonnegative().default(0),
  cash: z.boolean().default(true),
  observation: z.string().optional(),
  lines: z
    .array(
      z.object({
        accountId: z.string(),
        debit: z.number().nonnegative(),
        credit: z.number().nonnegative(),
        memo: z.string().optional(),
      }),
    )
    .min(2),
  post: z.boolean().optional(),
});

const KIND_LABEL: Record<string, string> = {
  PURCHASE: "Compra",
  SALE: "Venta",
  PURCHASE_CREDIT_NOTE: "NC compra",
  SALE_CREDIT_NOTE: "NC venta",
};

async function post(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de libros IVA" }, { status: 403 });
  }

  const body = schema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const company = await prisma.company.findFirst({
    where: { id: body.data.companyId, subscriptionId: user.subscriptionId, active: true },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  if (body.data.partyId) {
    const party = await prisma.party.findFirst({
      where: { id: body.data.partyId, companyId: company.id, active: true },
    });
    if (!party) {
      return NextResponse.json(
        { error: "La persona no pertenece a esta empresa" },
        { status: 400 },
      );
    }
  }

  for (const line of body.data.lines) {
    if ((line.debit > 0 && line.credit > 0) || (line.debit === 0 && line.credit === 0)) {
      return NextResponse.json(
        { error: "Cada línea debe tener Debe o Haber (no ambos ni ninguno)" },
        { status: 400 },
      );
    }
  }

  const accountIds = [...new Set(body.data.lines.map((l) => l.accountId))];
  const accounts = await prisma.account.findMany({
    where: {
      companyId: company.id,
      id: { in: accountIds },
      type: "IMPUTABLE",
      active: true,
    },
  });
  if (accounts.length !== accountIds.length) {
    return NextResponse.json(
      { error: "Hay cuentas no imputables o que no pertenecen a esta empresa" },
      { status: 400 },
    );
  }

  const total =
    money(body.data.base10) +
    money(body.data.vat10) +
    money(body.data.base5) +
    money(body.data.vat5) +
    money(body.data.exempt);

  const debit = body.data.lines.reduce((s, l) => s + money(l.debit), 0);
  const credit = body.data.lines.reduce((s, l) => s + money(l.credit), 0);
  if (Math.abs(debit - credit) > 0.009) {
    return NextResponse.json({ error: "Asiento descuadrado" }, { status: 400 });
  }

  const post = body.data.post !== false;
  const result = await prisma.$transaction(async (tx) => {
    const voucher = await tx.fiscalVoucher.create({
      data: {
        companyId: company.id,
        kind: body.data.kind as VoucherKind,
        date: new Date(body.data.date),
        partyId: body.data.partyId || null,
        timbrado: body.data.timbrado || null,
        number: body.data.number || null,
        currency: body.data.currency,
        exchangeRate: body.data.exchangeRate,
        base10: body.data.base10,
        vat10: body.data.vat10,
        base5: body.data.base5,
        vat5: body.data.vat5,
        exempt: body.data.exempt,
        total,
        cash: body.data.cash,
        observation: body.data.observation || null,
      },
    });

    let number: number | null = null;
    if (post) {
      const last = await tx.journalEntry.findFirst({
        where: { companyId: company.id, number: { not: null } },
        orderBy: { number: "desc" },
      });
      number = (last?.number || 0) + 1;
    }

    const origin =
      body.data.kind === "PURCHASE" || body.data.kind === "PURCHASE_CREDIT_NOTE"
        ? "COMPRAS"
        : body.data.kind === "SALE" || body.data.kind === "SALE_CREDIT_NOTE"
          ? "VENTAS"
          : "ASIENTO";

    const journal = await tx.journalEntry.create({
      data: {
        companyId: company.id,
        voucherId: voucher.id,
        date: new Date(body.data.date),
        memo: `${KIND_LABEL[body.data.kind] || body.data.kind} ${body.data.number || ""}`.trim(),
        origin,
        status: post ? "POSTED" : "DRAFT",
        number,
        partyId: body.data.partyId || null,
        authorId: user.id,
        lines: {
          create: body.data.lines.map((l) => ({
            accountId: l.accountId,
            debit: l.debit,
            credit: l.credit,
            memo: l.memo || null,
          })),
        },
      },
      include: { lines: true },
    });

    return { voucher, journal };
  });

  return NextResponse.json(result);
}

export const POST = withCompanyAccess(withAccountingPeriodError(post));
