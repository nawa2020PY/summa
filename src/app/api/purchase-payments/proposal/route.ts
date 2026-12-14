import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { money, roundPyg } from "@/lib/money";
import {
  buildPaymentJournal,
  resolvePaymentApplications,
} from "@/lib/purchase-payment-server";

const schema = z.object({
  companyId: z.string().min(1),
  date: z.string().min(1),
  partyId: z.string().min(1),
  currency: z.string().default("PYG"),
  exchangeRate: z.number().positive().default(1),
  total: z.number().nonnegative().default(0),
  otherInvoicesAmount: z.number().nonnegative().default(0),
  applications: z
    .array(z.object({ invoiceId: z.string().min(1), amount: z.number().positive() }))
    .default([]),
  creditLines: z
    .array(z.object({ accountId: z.string().min(1), amountGs: z.number().positive() }))
    .optional(),
});

async function handlePost(request: NextRequest) {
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
    where: { id: body.data.companyId, subscriptionId: user.subscriptionId, active: true },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const currency = body.data.currency.trim().toUpperCase() || "PYG";
  const resolved = await resolvePaymentApplications({
    companyId: company.id,
    partyId: body.data.partyId,
    currency,
    date: body.data.date,
    applications: body.data.applications,
  });
  if ("error" in resolved) {
    return NextResponse.json({ error: resolved.error }, { status: 400 });
  }
  const paymentRate = currency === "PYG" ? 1 : body.data.exchangeRate;
  // Con una sola cuenta de caja el Haber sigue siempre al Valor Total.
  const creditLines =
    body.data.creditLines?.length === 1
      ? [
          {
            accountId: body.data.creditLines[0].accountId,
            amountGs: roundPyg(money(body.data.total) * paymentRate),
          },
        ]
      : body.data.creditLines;
  const built = await buildPaymentJournal({
    companyId: company.id,
    partyId: body.data.partyId,
    currency,
    exchangeRate: currency === "PYG" ? 1 : body.data.exchangeRate,
    total: money(body.data.total),
    otherInvoicesAmount: body.data.otherInvoicesAmount,
    applications: resolved.applications,
    creditLines,
  });
  if ("error" in built) {
    return NextResponse.json({ error: built.error }, { status: 400 });
  }
  const accountIds = [...new Set(built.lines.map((l) => l.accountId))];
  const accounts = await prisma.account.findMany({
    where: { companyId: company.id, id: { in: accountIds } },
    select: { id: true, code: true, name: true },
  });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return NextResponse.json({
    warning: built.warning || null,
    lines: built.lines.map((l) => ({
      ...l,
      account: byId.get(l.accountId) || null,
    })),
  });
}

export const POST = withCompanyAccess(handlePost);
