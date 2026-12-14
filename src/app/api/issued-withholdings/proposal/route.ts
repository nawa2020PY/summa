import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { money } from "@/lib/money";
import { buildIssuedWithholdingJournal } from "@/lib/issued-withholding-server";
import { withholdingTotals } from "@/lib/issued-withholdings";

const schema = z.object({
  companyId: z.string().min(1),
  partyId: z.string().min(1),
  currency: z.string().default("PYG"),
  exchangeRate: z.number().positive().default(1),
  retentionPercent: z.number().positive().default(30),
  invoiceIds: z.array(z.string().min(1)).default([]),
});

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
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

  const invoices = await prisma.fiscalVoucher.findMany({
    where: {
      companyId: company.id,
      kind: "PURCHASE",
      id: { in: body.data.invoiceIds },
    },
  });
  const currency = body.data.currency.trim().toUpperCase() || "PYG";
  const totals = withholdingTotals(
    invoices.map((i) => ({
      base10: money(i.base10),
      vat10: money(i.vat10),
      base5: money(i.base5),
      vat5: money(i.vat5),
      exempt: money(i.exempt),
      total: money(i.total),
    })),
    body.data.retentionPercent,
    currency,
  );
  const built = await buildIssuedWithholdingJournal({
    companyId: company.id,
    partyId: body.data.partyId,
    currency,
    exchangeRate: currency === "PYG" ? 1 : body.data.exchangeRate,
    withheld: totals.withheld,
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
    totals,
    lines: built.lines.map((l) => ({
      ...l,
      account: byId.get(l.accountId) || null,
    })),
  });
}

export const POST = withCompanyAccess(handlePost);
