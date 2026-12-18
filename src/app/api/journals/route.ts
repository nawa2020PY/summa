import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { nextJournalNumber, validateJournalLines } from "@/lib/journals";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

const journalInclude = {
  lines: { include: { account: true, party: true } },
  party: true,
  voucher: true,
} as const;

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "asientos")) {
    return NextResponse.json({ error: "Sin permiso de asientos" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const filters = z.object({
    origen: z.enum(["manuales", "generados"]).optional(),
    desde: z.iso.date().optional(),
    hasta: z.iso.date().optional(),
  }).safeParse({
    origen: request.nextUrl.searchParams.get("origen") ?? undefined,
    desde: request.nextUrl.searchParams.get("desde") ?? undefined,
    hasta: request.nextUrl.searchParams.get("hasta") ?? undefined,
  });
  if (!filters.success || (filters.data.desde && filters.data.hasta && filters.data.desde > filters.data.hasta)) {
    return NextResponse.json({ error: "Filtros de asientos inválidos" }, { status: 400 });
  }
  const { origen, desde, hasta } = filters.data;
  const origin = origen === "manuales" ? "ASIENTO" : origen === "generados" ? { not: "ASIENTO" as const } : undefined;
  const date = desde || hasta ? { gte: desde ? new Date(desde) : undefined, lte: hasta ? new Date(hasta) : undefined } : undefined;
  const journals = await prisma.journalEntry.findMany({
    where: { companyId, origin, date },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    include: journalInclude,
    ...(request.nextUrl.searchParams.get("list") === "all" ? {} : { take: 200 }),
  });
  return NextResponse.json({ journals });
}

const lineSchema = z.object({
  accountId: z.string().min(1),
  partyId: z.string().optional().nullable(),
  memo: z.string().optional(),
  debit: z.number().nonnegative(),
  credit: z.number().nonnegative(),
});

const schema = z.object({
  companyId: z.string(),
  date: z.string(),
  memo: z.string().optional(),
  kind: z.enum(["NORMAL", "APERTURA", "CIERRE"]).optional(),
  origin: z
    .enum([
      "ASIENTO",
      "COMPRAS",
      "VENTAS",
      "NC_COMPRAS",
      "NC_VENTAS",
      "RECIBOS_COBROS",
      "RECIBOS_PAGOS",
      "RETENCIONES_RECIBIDAS",
      "RETENCIONES_EMITIDAS",
      "NOTA_DEBITO",
    ])
    .optional(),
  partyId: z.string().optional().nullable(),
  post: z.boolean().optional(),
  lines: z.array(lineSchema).min(2),
});

async function post(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "asientos")) {
    return NextResponse.json({ error: "Sin permiso de asientos" }, { status: 403 });
  }

  const body = schema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  if (body.data.partyId) {
    const party = await prisma.party.findFirst({
      where: { id: body.data.partyId, companyId: company.id, active: true },
    });
    if (!party) return NextResponse.json({ error: "Persona de encabezado inválida" }, { status: 400 });
  }

  const validated = await validateJournalLines(company.id, body.data.lines);
  if ("error" in validated && validated.error) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const post = Boolean(body.data.post);
  const number = post ? await nextJournalNumber(company.id) : null;

  const journal = await prisma.journalEntry.create({
    data: {
      companyId: company.id,
      date: new Date(body.data.date),
      memo: body.data.memo?.trim() || null,
      kind: body.data.kind || "NORMAL",
      origin: body.data.origin || "ASIENTO",
      partyId: body.data.partyId || null,
      status: post ? "POSTED" : "DRAFT",
      number,
      authorId: user.id,
      lines: {
        create: body.data.lines.map((l) => ({
          accountId: l.accountId,
          partyId: l.partyId || null,
          memo: l.memo || null,
          debit: l.debit,
          credit: l.credit,
        })),
      },
    },
    include: journalInclude,
  });

  return NextResponse.json({ journal });
}

export const POST = withCompanyAccess(withAccountingPeriodError(post));

export const GET = withCompanyAccess(handleGet);
