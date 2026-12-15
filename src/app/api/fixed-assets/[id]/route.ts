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

const includeRelations = {
  group: { select: { id: true, code: true, name: true } },
  party: { select: { id: true, document: true, name: true, kind: true } },
} as const;

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.fixedAsset.findFirst({
    where: { id, company: { subscriptionId, active: true } },
    include: includeRelations,
  });
}

function serializeAsset(row: NonNullable<Awaited<ReturnType<typeof loadOwned>>>) {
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

const updateSchema = z.object({
  groupId: z.string().min(1).optional(),
  code: z.string().min(1).max(64).optional(),
  description: z.string().min(1).max(300).optional(),
  partyId: z.string().nullable().optional(),
  invoiceNumber: z.string().nullable().optional(),
  invoiceDate: z.string().nullable().optional(),
  stampNumber: z.string().nullable().optional(),
  stampExpiry: z.string().nullable().optional(),
  quantity: z.number().int().positive().optional(),
  fiscalCostWithoutVat: z.number().positive().optional(),
  accountingUsefulLifeYears: z.number().int().positive().optional(),
  accountingCostWithoutVat: z.number().positive().optional(),
  computeFrom: z.enum(FIXED_ASSET_COMPUTE_FROM).optional(),
  decommissioned: z.boolean().optional(),
  decommissionedAt: z.string().nullable().optional(),
});

async function handleGet(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "bienes_uso")) {
    return NextResponse.json({ error: "Sin permiso de bienes de uso" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const asset = await loadOwned(id, user.subscriptionId);
  if (!asset) return NextResponse.json({ error: "Bien no encontrado" }, { status: 404 });
  return NextResponse.json({ asset: serializeAsset(asset) });
}

async function handlePatch(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "bienes_uso")) {
    return NextResponse.json({ error: "Sin permiso de bienes de uso" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Bien no encontrado" }, { status: 404 });

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const decommissioned =
    body.data.decommissioned ?? existing.decommissioned;
  const decommissionedAtRaw = decommissioned
    ? body.data.decommissionedAt !== undefined
      ? body.data.decommissionedAt
      : existing.decommissionedAt
        ? existing.decommissionedAt.toISOString().slice(0, 10)
        : null
    : null;

  const input = {
    groupId: body.data.groupId ?? existing.groupId,
    code: (body.data.code ?? existing.code).trim(),
    description: (body.data.description ?? existing.description).trim(),
    partyId:
      body.data.partyId !== undefined ? body.data.partyId : existing.partyId,
    invoiceNumber:
      body.data.invoiceNumber !== undefined
        ? body.data.invoiceNumber?.trim() || null
        : existing.invoiceNumber,
    invoiceDate:
      body.data.invoiceDate !== undefined
        ? body.data.invoiceDate
        : existing.invoiceDate
          ? existing.invoiceDate.toISOString().slice(0, 10)
          : null,
    stampNumber:
      body.data.stampNumber !== undefined
        ? body.data.stampNumber?.trim() || null
        : existing.stampNumber,
    stampExpiry:
      body.data.stampExpiry !== undefined
        ? body.data.stampExpiry
        : existing.stampExpiry
          ? existing.stampExpiry.toISOString().slice(0, 10)
          : null,
    quantity: body.data.quantity ?? existing.quantity,
    fiscalCostWithoutVat:
      body.data.fiscalCostWithoutVat ?? Number(existing.fiscalCostWithoutVat),
    accountingUsefulLifeYears:
      body.data.accountingUsefulLifeYears ?? existing.accountingUsefulLifeYears,
    accountingCostWithoutVat:
      body.data.accountingCostWithoutVat ??
      Number(existing.accountingCostWithoutVat),
    computeFrom: body.data.computeFrom ?? existing.computeFrom,
    decommissioned,
    decommissionedAt: decommissionedAtRaw,
  };

  const validationError = validateFixedAssetInput(input, {
    requireDecommissionDate: true,
  });
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  if (input.groupId !== existing.groupId) {
    const group = await prisma.assetGroup.findFirst({
      where: {
        id: input.groupId,
        companyId: existing.companyId,
        active: true,
      },
    });
    if (!group) {
      return NextResponse.json(
        { error: "Grupo de bienes no encontrado o inactivo." },
        { status: 400 },
      );
    }
  }

  if (input.partyId) {
    const party = await prisma.party.findFirst({
      where: {
        id: input.partyId,
        companyId: existing.companyId,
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
    if (body.data.code !== undefined) {
      await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${existing.companyId} FOR NO KEY UPDATE`;
      const clash = await tx.fixedAsset.findUnique({
        where: { companyId_code: { companyId: existing.companyId, code: input.code } },
      });
      if (clash && clash.id !== id) return null;
    }
    return tx.fixedAsset.update({
      where: { id },
      data: {
        groupId: input.groupId,
        code: body.data.code === undefined ? undefined : input.code,
        description: input.description,
        partyId: input.partyId,
        invoiceNumber: input.invoiceNumber,
        invoiceDate: parseDateOnly(input.invoiceDate),
        stampNumber: input.stampNumber,
        stampExpiry: parseDateOnly(input.stampExpiry),
        quantity: input.quantity,
        fiscalCostWithoutVat: input.fiscalCostWithoutVat,
        accountingUsefulLifeYears: input.accountingUsefulLifeYears,
        accountingCostWithoutVat: input.accountingCostWithoutVat,
        computeFrom: input.computeFrom,
        decommissioned: input.decommissioned,
        decommissionedAt: input.decommissioned
          ? parseDateOnly(input.decommissionedAt)
          : null,
      },
      include: includeRelations,
    });
  });
  if (!asset) return NextResponse.json({ error: "Ya existe un bien de uso con ese código." }, { status: 409 });

  return NextResponse.json({ asset: serializeAsset(asset) });
}

async function handleDelete(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "bienes_uso")) {
    return NextResponse.json({ error: "Sin permiso de bienes de uso" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Bien no encontrado" }, { status: 404 });

  await prisma.fixedAsset.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

export const GET = withCompanyAccess(handleGet);
export const PATCH = withCompanyAccess(handlePatch);
export const DELETE = withCompanyAccess(handleDelete);
