import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { normalizeRuc } from "@/lib/ruc";
import { guardMutation } from "@/lib/security";
import {
  partyPurchasePresetsFromCompanyLines,
  presetLinesForCreate,
  resolvePresetTemplates,
  templateMatch,
  validatePresetRolesUnique,
} from "@/lib/party-presets";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

const presetLineSchema = z.object({
  mode: z.enum(["PURCHASE_CASH", "PURCHASE_CREDIT"]),
  role: z.enum([
    "IVA_10",
    "IVA_5",
    "GRAVADAS_10",
    "GRAVADAS_5",
    "EXENTAS",
    "CONTRAPARTIDA",
  ]),
  accountId: z.string().min(1),
  locked: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  sampleDebit: z.number().nonnegative().optional(),
  sampleCredit: z.number().nonnegative().optional(),
});

const schema = z.object({
  companyId: z.string(),
  kind: z.enum(["CUSTOMER", "SUPPLIER", "BOTH"]),
  docType: z.string().default("RUC"),
  document: z.string().min(3),
  name: z.string().min(2),
  address: z.string().optional(),
  phone: z.string().optional(),
  presets: z.array(presetLineSchema).optional(),
});

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (
    !hasPermission(user, "personas") &&
    !hasPermission(user, "bienes_uso") &&
    !hasPermission(user, "libros_iva")
  ) {
    return NextResponse.json({ error: "Sin permiso de personas" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  if (request.nextUrl.searchParams.get("defaults") === "1") {
    const accounts = await prisma.account.findMany({
      where: { companyId, active: true },
      select: { id: true, code: true, name: true },
      orderBy: { code: "asc" },
    });
    const presets = resolvePresetTemplates(accounts);
    return NextResponse.json({ presets, accounts });
  }

  const parties = await prisma.party.findMany({
    where: { companyId, active: true },
    orderBy: { name: "asc" },
  });
  return NextResponse.json({ parties });
}

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "personas")) {
    return NextResponse.json({ error: "Sin permiso de personas" }, { status: 403 });
  }

  const body = schema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  let document = body.data.document.trim();
  if (body.data.docType === "RUC") {
    const ruc = normalizeRuc(document);
    if (!ruc.ok || !ruc.formatted) {
      return NextResponse.json({ error: ruc.message || "RUC inválido" }, { status: 400 });
    }
    document = ruc.formatted;
  }

  let presets = body.data.presets;
  if (!presets) {
    const companyLines = await prisma.companyPresetLine.findMany({
      where: {
        companyId: company.id,
        mode: { in: ["PURCHASE_CASH", "PURCHASE_CREDIT"] },
      },
      orderBy: [{ mode: "asc" }, { sortOrder: "asc" }, { role: "asc" }],
    });
    const fromCompany = partyPurchasePresetsFromCompanyLines(
      companyLines,
      "MERCADERIA",
    );
    if (fromCompany.length > 0) {
      presets = fromCompany;
    } else {
      const accounts = await prisma.account.findMany({
        where: { companyId: company.id, active: true },
        select: { id: true, code: true, name: true },
      });
      presets = presetLinesForCreate(accounts);
    }
  } else if (presets.length) {
    const dup = validatePresetRolesUnique(presets);
    if (dup) {
      return NextResponse.json({ error: dup }, { status: 400 });
    }
    const accountIds = [...new Set(presets.map((p) => p.accountId))];
    const accounts = await prisma.account.findMany({
      where: {
        id: { in: accountIds },
        companyId: company.id,
        active: true,
      },
    });
    if (accounts.length !== accountIds.length) {
      return NextResponse.json(
        { error: "Hay cuentas inválidas en los asientos propuestos." },
        { status: 400 },
      );
    }
  }

  const party = await prisma.$transaction(async (tx) => {
    const created = await tx.party.create({
      data: {
        companyId: company.id,
        kind: body.data.kind,
        docType: body.data.docType,
        document,
        name: body.data.name.trim(),
        address: body.data.address?.trim() || null,
        phone: body.data.phone?.trim() || null,
      },
    });

    if (presets?.length) {
      await tx.partyPresetLine.createMany({
        data: presets.map((p) => {
          const tpl = templateMatch(p.mode, p.role);
          return {
            partyId: created.id,
            mode: p.mode,
            role: p.role,
            accountId: p.accountId,
            locked: tpl?.locked ?? Boolean(p.locked),
            sortOrder: p.sortOrder ?? tpl?.sortOrder ?? 0,
            sampleDebit: p.sampleDebit ?? tpl?.sampleDebit ?? 0,
            sampleCredit: p.sampleCredit ?? tpl?.sampleCredit ?? 0,
          };
        }),
      });
    }

    return tx.party.findUniqueOrThrow({
      where: { id: created.id },
      include: {
        presetLines: {
          include: { account: { select: { id: true, code: true, name: true } } },
          orderBy: [{ mode: "asc" }, { sortOrder: "asc" }],
        },
      },
    });
  });

  return NextResponse.json({ party });
}

export const GET = withCompanyAccess(handleGet);
export const POST = withCompanyAccess(handlePost);
