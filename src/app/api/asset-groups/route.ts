import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { COMPANY_ACTIVITIES } from "@/lib/company-activities";
import {
  ensureDefaultAssetGroups,
  parseDateOnly,
  validateFiscalRules,
  type AssetGroupFiscalRuleInput,
} from "@/lib/asset-groups";
import {
  filterFixedAssetAccounts,
  resolveFixedAssetsBranchCode,
} from "@/lib/fixed-assets-branch";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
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

const createSchema = z.object({
  companyId: z.string().min(1),
  code: z.string().min(1).max(64),
  name: z.string().min(1).max(200),
  active: z.boolean().optional(),
  accountId: z.string().nullable().optional(),
  fiscalRules: z.array(ruleSchema).optional(),
});

function serializeGroup<T extends {
  fiscalRules?: Array<{
    residualPercent: unknown;
    validFrom: Date | null;
    validTo: Date | null;
  }>;
}>(group: T) {
  return {
    ...group,
    fiscalRules: group.fiscalRules?.map((r) => ({
      ...r,
      residualPercent:
        r.residualPercent == null ? null : Number(r.residualPercent),
      validFrom: r.validFrom ? r.validFrom.toISOString().slice(0, 10) : null,
      validTo: r.validTo ? r.validTo.toISOString().slice(0, 10) : null,
    })),
  };
}

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (
    !hasPermission(user, "grupos_bienes") &&
    !hasPermission(user, "bienes_uso")
  ) {
    return NextResponse.json({ error: "Sin permiso de grupos de bienes" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  await ensureDefaultAssetGroups(companyId, prisma);

  const groups = await prisma.assetGroup.findMany({
    where: { companyId },
    orderBy: [{ active: "desc" }, { name: "asc" }],
    include: {
      account: { select: { id: true, code: true, name: true } },
      fiscalRules: { orderBy: { activity: "asc" } },
    },
  });

  return NextResponse.json({ groups: groups.map((g) => serializeGroup(g)) });
}

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "grupos_bienes")) {
    return NextResponse.json({ error: "Sin permiso de grupos de bienes" }, { status: 403 });
  }

  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const code = body.data.code.trim().toLowerCase();
  const name = body.data.name.trim();
  if (!code || !name) {
    return NextResponse.json({ error: "Código y nombre son obligatorios" }, { status: 400 });
  }

  if (body.data.accountId) {
    const account = await prisma.account.findFirst({
      where: {
        id: body.data.accountId,
        companyId: company.id,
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

  const rules = (body.data.fiscalRules || []) as AssetGroupFiscalRuleInput[];
  const ruleError = validateFiscalRules(rules);
  if (ruleError) return NextResponse.json({ error: ruleError }, { status: 400 });

  const exists = await prisma.assetGroup.findUnique({
    where: { companyId_code: { companyId: company.id, code } },
  });
  if (exists) {
    return NextResponse.json({ error: "Ya existe un grupo con ese código." }, { status: 409 });
  }

  const group = await prisma.assetGroup.create({
    data: {
      companyId: company.id,
      code,
      name,
      active: body.data.active ?? true,
      accountId: body.data.accountId || null,
      fiscalRules: {
        create: rules
          .filter((r) => r.enabled || r.norma || r.validFrom || r.usefulLifeYears != null)
          .map((r) => ({
            activity: r.activity,
            enabled: r.enabled,
            usefulLifeYears: r.usefulLifeYears ?? null,
            residualPercent: r.residualPercent ?? null,
            norma: r.norma?.trim() || null,
            validFrom: parseDateOnly(r.validFrom),
            validTo: parseDateOnly(r.validTo),
          })),
      },
    },
    include: {
      account: { select: { id: true, code: true, name: true } },
      fiscalRules: { orderBy: { activity: "asc" } },
    },
  });

  return NextResponse.json({ group: serializeGroup(group) });
}

export const GET = withCompanyAccess(handleGet);
export const POST = withCompanyAccess(handlePost);
