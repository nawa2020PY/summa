import { nextFixedAssetCode } from "@/lib/fixed-asset-sequence";
import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import {
  FIXED_ASSET_COMPUTE_FROM,
  parseDateOnly,
  validateFixedAssetInput,
} from "@/lib/fixed-assets";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

function serializeAsset<
  T extends {
    fiscalCostWithoutVat: unknown;
    accountingCostWithoutVat: unknown;
    invoiceDate: Date | null;
    stampExpiry: Date | null;
    decommissionedAt: Date | null;
  },
>(row: T) {
  return {
    ...row,
    fiscalCostWithoutVat: Number(row.fiscalCostWithoutVat),
    accountingCostWithoutVat: Number(row.accountingCostWithoutVat),
    invoiceDate: row.invoiceDate
      ? row.invoiceDate.toISOString().slice(0, 10)
      : null,
    stampExpiry: row.stampExpiry
      ? row.stampExpiry.toISOString().slice(0, 10)
      : null,
    decommissionedAt: row.decommissionedAt
      ? row.decommissionedAt.toISOString().slice(0, 10)
      : null,
  };
}

const createSchema = z.object({
  companyId: z.string().min(1),
  groupId: z.string().min(1),
  description: z.string().min(1).max(300),
  partyId: z.string().nullable().optional(),
  invoiceNumber: z.string().nullable().optional(),
  invoiceDate: z.string().nullable().optional(),
  stampNumber: z.string().nullable().optional(),
  stampExpiry: z.string().nullable().optional(),
  quantity: z.number().int().positive(),
  fiscalCostWithoutVat: z.number().positive(),
  accountingUsefulLifeYears: z.number().int().positive(),
  accountingCostWithoutVat: z.number().positive(),
  computeFrom: z.enum(FIXED_ASSET_COMPUTE_FROM),
});

const includeRelations = {
  group: { select: { id: true, code: true, name: true } },
  party: { select: { id: true, document: true, name: true, kind: true } },
} as const;

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "bienes_uso")) {
    return NextResponse.json({ error: "Sin permiso de bienes de uso" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  if (request.nextUrl.searchParams.get("nextCode") === "1") {
    const next = await nextFixedAssetCode(prisma, company);
    return next ? NextResponse.json({ code: next.code }) : sequenceExhausted();
  }

  const assets = await prisma.fixedAsset.findMany({
    where: { companyId },
    orderBy: [{ decommissioned: "asc" }, { code: "asc" }],
    include: includeRelations,
  });

  return NextResponse.json({ assets: assets.map((a) => serializeAsset(a)) });
}

function sequenceExhausted() {
  return NextResponse.json({
    error: "La numeración de bienes de uso llegó al límite. Aumentá la cantidad de dígitos o cambiá el prefijo en la empresa.",
  }, { status: 409 });
}

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "bienes_uso")) {
    return NextResponse.json({ error: "Sin permiso de bienes de uso" }, { status: 403 });
  }

  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const input = {
    groupId: body.data.groupId,
    code: "",
    description: body.data.description.trim(),
    partyId: body.data.partyId || null,
    invoiceNumber: body.data.invoiceNumber?.trim() || null,
    invoiceDate: body.data.invoiceDate || null,
    stampNumber: body.data.stampNumber?.trim() || null,
    stampExpiry: body.data.stampExpiry || null,
    quantity: body.data.quantity,
    fiscalCostWithoutVat: body.data.fiscalCostWithoutVat,
    accountingUsefulLifeYears: body.data.accountingUsefulLifeYears,
    accountingCostWithoutVat: body.data.accountingCostWithoutVat,
    computeFrom: body.data.computeFrom,
    decommissioned: false,
    decommissionedAt: null,
  };

  const validationError = validateFixedAssetInput(input, {
    requireDecommissionDate: false,
    generatedCode: true,
  });
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const group = await prisma.assetGroup.findFirst({
    where: { id: input.groupId, companyId: company.id, active: true },
  });
  if (!group) {
    return NextResponse.json({ error: "Grupo de bienes no encontrado o inactivo." }, { status: 400 });
  }

  if (input.partyId) {
    const party = await prisma.party.findFirst({
      where: {
        id: input.partyId,
        companyId: company.id,
        active: true,
        kind: { in: ["SUPPLIER", "BOTH"] },
      },
    });
    if (!party) {
      return NextResponse.json(
        { error: "El proveedor debe ser una persona activa de tipo proveedor." },
        { status: 400 },
      );
    }
  }

  const asset = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${company.id} FOR NO KEY UPDATE`;
    const config = await tx.company.findUniqueOrThrow({ where: { id: company.id } });
    const next = await nextFixedAssetCode(tx, config);
    if (!next) return null;
    await tx.fixedAssetSequence.upsert({
      where: { companyId_prefix: { companyId: company.id, prefix: config.fixedAssetCodePrefix } },
      create: { companyId: company.id, prefix: config.fixedAssetCodePrefix, lastNumber: next.number },
      update: { lastNumber: next.number },
    });
    return tx.fixedAsset.create({
      data: {
        ...input,
        companyId: company.id,
        code: next.code,
        invoiceDate: parseDateOnly(input.invoiceDate),
        stampExpiry: parseDateOnly(input.stampExpiry),
      },
      include: includeRelations,
    });
  });
  if (!asset) return sequenceExhausted();

  return NextResponse.json({ asset: serializeAsset(asset) });
}

export const GET = withCompanyAccess(handleGet);
export const POST = withCompanyAccess(handlePost);
