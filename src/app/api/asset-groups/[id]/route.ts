import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { COMPANY_ACTIVITIES } from "@/lib/company-activities";
import {
  parseDateOnly,
  validateFiscalRules,
  type AssetGroupFiscalRuleInput,
} from "@/lib/asset-groups";
import {
  filterFixedAssetAccounts,
  resolveFixedAssetsBranchCode,
} from "@/lib/fixed-assets-branch";

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.assetGroup.findFirst({
    where: { id, company: { subscriptionId, active: true } },
    include: {
      account: { select: { id: true, code: true, name: true } },
      fiscalRules: { orderBy: { activity: "asc" } },
    },
  });
}

function serializeGroup(group: NonNullable<Awaited<ReturnType<typeof loadOwned>>>) {
  return {
    ...group,
    fiscalRules: group.fiscalRules.map((r) => ({
      ...r,
      residualPercent: r.residualPercent == null ? null : Number(r.residualPercent),
      validFrom: r.validFrom ? r.validFrom.toISOString().slice(0, 10) : null,
      validTo: r.validTo ? r.validTo.toISOString().slice(0, 10) : null,
    })),
  };
}

const ruleSchema = z.object({
  activity: z.enum(COMPANY_ACTIVITIES),
  enabled: z.boolean(),
  usefulLifeYears: z.number().int().nonnegative().nullable().optional(),
  residualPercent: z.number().nonnegative().max(100).nullable().optional(),
  norma: z.string().nullable().optional(),
  validFrom: z.string().nullable().optional(),
  validTo: z.string().nullable().optional(),
});

const updateSchema = z.object({
  code: z.string().min(1).max(64).optional(),
  name: z.string().min(1).max(200).optional(),
  active: z.boolean().optional(),
  accountId: z.string().nullable().optional(),
  fiscalRules: z.array(ruleSchema).optional(),
});

async function handleGet(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "grupos_bienes")) {
    return NextResponse.json({ error: "Sin permiso de grupos de bienes" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const group = await loadOwned(id, user.subscriptionId);
  if (!group) return NextResponse.json({ error: "Grupo no encontrado" }, { status: 404 });
  return NextResponse.json({ group: serializeGroup(group) });
}

async function handlePatch(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "grupos_bienes")) {
    return NextResponse.json({ error: "Sin permiso de grupos de bienes" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Grupo no encontrado" }, { status: 404 });

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const nextCode = body.data.code?.trim().toLowerCase();
  if (nextCode && nextCode !== existing.code) {
    const clash = await prisma.assetGroup.findUnique({
      where: {
        companyId_code: { companyId: existing.companyId, code: nextCode },
      },
    });
    if (clash) {
      return NextResponse.json({ error: "Ya existe un grupo con ese código." }, { status: 409 });
    }
  }

  if (body.data.accountId) {
    const company = await prisma.company.findUniqueOrThrow({
      where: { id: existing.companyId },
      select: { fixedAssetsBranchCode: true },
    });
    const account = await prisma.account.findFirst({
      where: {
        id: body.data.accountId,
        companyId: existing.companyId,
        active: true,
        type: "IMPUTABLE",
      },
    });
    const branch = resolveFixedAssetsBranchCode(company.fixedAssetsBranchCode);
    const allowed = account
      ? filterFixedAssetAccounts(
          [{ ...account, name: account.name, type: account.type }],
          branch,
        ).length === 1
      : false;
    if (!account || !allowed) {
      return NextResponse.json(
        {
          error: `La cuenta debe ser imputable de la rama de activos fijos (${branch}).`,
        },
        { status: 400 },
      );
    }
  }

  if (body.data.fiscalRules) {
    const ruleError = validateFiscalRules(body.data.fiscalRules as AssetGroupFiscalRuleInput[]);
    if (ruleError) return NextResponse.json({ error: ruleError }, { status: 400 });
  }

  const group = await prisma.$transaction(async (tx) => {
    await tx.assetGroup.update({
      where: { id },
      data: {
        code: nextCode,
        name: body.data.name?.trim(),
        active: body.data.active,
        accountId:
          body.data.accountId === undefined ? undefined : body.data.accountId || null,
      },
    });

    if (body.data.fiscalRules) {
      await tx.assetGroupFiscalRule.deleteMany({ where: { groupId: id } });
      const toCreate = body.data.fiscalRules.filter(
        (r) => r.enabled || r.norma || r.validFrom || r.usefulLifeYears != null,
      );
      if (toCreate.length) {
        await tx.assetGroupFiscalRule.createMany({
          data: toCreate.map((r) => ({
            groupId: id,
            activity: r.activity,
            enabled: r.enabled,
            usefulLifeYears: r.usefulLifeYears ?? null,
            residualPercent: r.residualPercent ?? null,
            norma: r.norma?.trim() || null,
            validFrom: parseDateOnly(r.validFrom),
            validTo: parseDateOnly(r.validTo),
          })),
        });
      }
    }

    return tx.assetGroup.findUniqueOrThrow({
      where: { id },
      include: {
        account: { select: { id: true, code: true, name: true } },
        fiscalRules: { orderBy: { activity: "asc" } },
      },
    });
  });

  return NextResponse.json({ group: serializeGroup(group) });
}

async function handleDelete(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "grupos_bienes")) {
    return NextResponse.json({ error: "Sin permiso de grupos de bienes" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Grupo no encontrado" }, { status: 404 });

  const inUse = await prisma.fixedAsset.count({ where: { groupId: id } });
  if (inUse > 0) {
    return NextResponse.json(
      {
        error:
          "No se puede eliminar el grupo: tiene bienes de uso asociados. Dales de baja o cambialos de grupo primero.",
      },
      { status: 409 },
    );
  }

  await prisma.assetGroup.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}

export const GET = withCompanyAccess(handleGet);
export const PATCH = withCompanyAccess(handlePatch);
export const DELETE = withCompanyAccess(handleDelete);
