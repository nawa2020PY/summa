import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { normalizeRuc } from "@/lib/ruc";
import { guardMutation } from "@/lib/security";
import {
  templateMatch,
  validatePresetRolesUnique,
} from "@/lib/party-presets";

const partyInclude = {
  presetLines: {
    include: {
      account: {
        select: {
          id: true,
          code: true,
          name: true,
          requiresAuxiliary: true,
        },
      },
    },
    orderBy: [{ mode: "asc" as const }, { sortOrder: "asc" as const }],
  },
};

async function loadOwnedParty(id: string, subscriptionId: string) {
  return prisma.party.findFirst({
    where: { id, company: { subscriptionId, active: true } },
    include: partyInclude,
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

const updateSchema = z.object({
  kind: z.enum(["CUSTOMER", "SUPPLIER", "BOTH"]).optional(),
  docType: z.string().optional(),
  document: z.string().min(3).optional(),
  name: z.string().min(2).optional(),
  address: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  presets: z.array(presetLineSchema).optional(),
});

async function handleGet(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "personas") && !hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de personas" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const party = await loadOwnedParty(id, user.subscriptionId);
  if (!party || !party.active) {
    return NextResponse.json({ error: "Persona no encontrada" }, { status: 404 });
  }
  return NextResponse.json({ party });
}

async function handlePatch(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "personas")) {
    return NextResponse.json({ error: "Sin permiso de personas" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwnedParty(id, user.subscriptionId);
  if (!existing || !existing.active) {
    return NextResponse.json({ error: "Persona no encontrada" }, { status: 404 });
  }

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  let document = body.data.document?.trim();
  const docType = body.data.docType ?? existing.docType;
  if (document && docType === "RUC") {
    const ruc = normalizeRuc(document);
    if (!ruc.ok || !ruc.formatted) {
      return NextResponse.json({ error: ruc.message || "RUC inválido" }, { status: 400 });
    }
    document = ruc.formatted;
  }

  if (body.data.presets) {
    const dup = validatePresetRolesUnique(body.data.presets);
    if (dup) {
      return NextResponse.json({ error: dup }, { status: 400 });
    }
    const accountIds = [...new Set(body.data.presets.map((p) => p.accountId))];
    const accounts = await prisma.account.findMany({
      where: {
        id: { in: accountIds },
        companyId: existing.companyId,
        active: true,
      },
    });
    if (accounts.length !== accountIds.length) {
      return NextResponse.json(
        { error: "Hay cuentas inválidas o de otra empresa en los asientos propuestos." },
        { status: 400 },
      );
    }
    for (const line of body.data.presets) {
      const tpl = templateMatch(line.mode, line.role);
      if (tpl?.locked && line.accountId) {
        const acc = accounts.find((a) => a.id === line.accountId);
        if (acc && acc.code !== tpl.defaultCode) {
          return NextResponse.json(
            { error: `La línea ${tpl.label} es fija y no puede cambiar de cuenta.` },
            { status: 400 },
          );
        }
      }
    }
  }

  const party = await prisma.$transaction(async (tx) => {
    await tx.party.update({
      where: { id },
      data: {
        kind: body.data.kind,
        docType: body.data.docType,
        document,
        name: body.data.name?.trim(),
        address:
          body.data.address === undefined
            ? undefined
            : body.data.address?.trim() || null,
        phone:
          body.data.phone === undefined
            ? undefined
            : body.data.phone?.trim() || null,
      },
    });

    if (body.data.presets) {
      await tx.partyPresetLine.deleteMany({ where: { partyId: id } });
      if (body.data.presets.length) {
        await tx.partyPresetLine.createMany({
          data: body.data.presets.map((p) => {
            const tpl = templateMatch(p.mode, p.role);
            return {
              partyId: id,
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
    }

    return tx.party.findUniqueOrThrow({
      where: { id },
      include: partyInclude,
    });
  });

  return NextResponse.json({ party });
}

async function handleDelete(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "personas")) {
    return NextResponse.json({ error: "Sin permiso de personas" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwnedParty(id, user.subscriptionId);
  if (!existing || !existing.active) {
    return NextResponse.json({ error: "Persona no encontrada" }, { status: 404 });
  }

  const [voucherCount, journalHeaderCount, journalLineCount] = await Promise.all([
    prisma.fiscalVoucher.count({ where: { partyId: id } }),
    prisma.journalEntry.count({ where: { partyId: id } }),
    prisma.journalLine.count({ where: { partyId: id } }),
  ]);

  if (voucherCount + journalHeaderCount + journalLineCount > 0) {
    return NextResponse.json(
      {
        error:
          "No se puede eliminar: la persona tiene comprobantes o asientos vinculados. Desactivá el uso primero.",
      },
      { status: 400 },
    );
  }

  await prisma.party.update({
    where: { id },
    data: { active: false },
  });

  return NextResponse.json({ ok: true });
}

export const GET = withCompanyAccess(handleGet);
export const PATCH = withCompanyAccess(handlePatch);
export const DELETE = withCompanyAccess(handleDelete);
