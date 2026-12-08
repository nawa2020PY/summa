import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser, isSubscriber } from "@/lib/auth";
import { importMasterPlan } from "@/lib/accounting";
import { normalizeRuc } from "@/lib/ruc";
import { guardMutation } from "@/lib/security";
import {
  COMPANY_ACTIVITIES,
  DEFAULT_COMPANY_ACTIVITY,
} from "@/lib/company-activities";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  // Lectura de empresas de la suscripción: necesaria para elegir empresa activa.
  const companies = await prisma.company.findMany({
    where: { subscriptionId: user.subscriptionId, active: true },
    orderBy: { legalName: "asc" },
    include: { _count: { select: { accounts: true, journals: true } } },
  });
  return NextResponse.json({ companies });
}

const schema = z.object({
  legalName: z.string().min(2),
  tradeName: z.string().optional(),
  ruc: z.string().min(5),
  address: z.string().optional(),
  city: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
  activity: z.enum(COMPANY_ACTIVITIES).optional(),
});

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!isSubscriber(user)) {
    return NextResponse.json({ error: "Solo el suscriptor puede crear empresas" }, { status: 403 });
  }

  const body = schema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const ruc = normalizeRuc(body.data.ruc);
  if (!ruc.ok || !ruc.formatted) {
    return NextResponse.json({ error: ruc.message || "RUC inválido" }, { status: 400 });
  }

  const count = await prisma.company.count({
    where: { subscriptionId: user.subscriptionId, active: true },
  });
  if (count >= user.subscription.plan.maxCompanies) {
    return NextResponse.json(
      { error: `El plan permite hasta ${user.subscription.plan.maxCompanies} empresas` },
      { status: 400 },
    );
  }

  const company = await prisma.$transaction(async (tx) => {
    const created = await tx.company.create({
      data: {
        subscriptionId: user.subscriptionId,
        legalName: body.data.legalName.trim(),
        tradeName: body.data.tradeName?.trim() || null,
        ruc: ruc.formatted!,
        address: body.data.address?.trim() || null,
        city: body.data.city?.trim() || null,
        phone: body.data.phone?.trim() || null,
        email: body.data.email?.trim() || null,
        activity: body.data.activity || DEFAULT_COMPANY_ACTIVITY,
      },
    });
    await importMasterPlan(created.id, tx);
    return created;
  });

  return NextResponse.json({
    company,
    rucMessage: ruc.message,
    planImported: true,
  });
}
