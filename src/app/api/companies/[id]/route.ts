import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser, isSubscriber } from "@/lib/auth";
import { normalizeRuc } from "@/lib/ruc";
import { guardMutation } from "@/lib/security";
import {
  COMPANY_ACTIVITIES,
} from "@/lib/company-activities";
import { findCompanyPresetTemplate } from "@/lib/company-presets";
import { normalizeDnitUrl } from "@/lib/dnit-cotizaciones";
import { resolveFixedAssetsBranchCode } from "@/lib/fixed-assets-branch";
import { assignDefaultPurchaseCreditDiscountAccount } from "@/lib/purchase-credit-discount-account";
import { assignDefaultSaleCreditDiscountAccount } from "@/lib/sale-credit-discount-account";

const companyInclude = {
  _count: { select: { accounts: true, journals: true } },
  establishments: {
    include: { points: { orderBy: { code: "asc" as const } } },
    orderBy: { number: "asc" as const },
  },
  presetLines: {
    include: { account: { select: { id: true, code: true, name: true } } },
    orderBy: [{ mode: "asc" as const }, { sortOrder: "asc" as const }],
  },
  purchaseCreditDiscountAccount: {
    select: { id: true, code: true, name: true },
  },
  saleCreditDiscountAccount: {
    select: { id: true, code: true, name: true },
  },
};

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id, subscriptionId, active: true },
    include: companyInclude,
  });
}

const presetSchema = z.object({
  mode: z.enum([
    "SALE_CASH",
    "SALE_CREDIT",
    "PURCHASE_CASH",
    "PURCHASE_CREDIT",
  ]),
  role: z.enum([
    "IVA_10",
    "IVA_5",
    "GRAVADAS_10",
    "GRAVADAS_5",
    "EXENTAS",
    "CONTRAPARTIDA",
  ]),
  family: z.enum(["MERCADERIA", "GASTO", "COMMON"]).optional(),
  accountId: z.string().min(1),
  locked: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  sampleDebit: z.number().nonnegative().optional(),
  sampleCredit: z.number().nonnegative().optional(),
});

const pointSchema = z.object({
  id: z.string().optional(),
  code: z.string().min(1),
  name: z.string().min(1),
  active: z.boolean().optional(),
});

const establishmentSchema = z.object({
  id: z.string().optional(),
  number: z.string().min(1),
  description: z.string().min(1),
  activity: z.string().optional().nullable(),
  active: z.boolean().optional(),
  points: z.array(pointSchema).optional(),
});

const updateSchema = z.object({
  legalName: z.string().trim().min(2).optional(),
  tradeName: z.string().optional().nullable(),
  ruc: z.string().min(5).optional(),
  personType: z.enum(["NATURAL", "LEGAL"]).optional(),
  address: z.string().optional().nullable(),
  city: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  email: z.string().email().optional().or(z.literal("")).nullable(),
  activity: z.enum(COMPANY_ACTIVITIES).optional().nullable(),
  vatWithholder: z.boolean().optional(),
  exporter: z.boolean().optional(),
  groupName: z.string().optional(),
  logoDataUrl: z.string().optional().nullable(),
  representativeDocument: z.string().optional().nullable(),
  representativeName: z.string().optional().nullable(),
  accountantDocument: z.string().optional().nullable(),
  accountantName: z.string().optional().nullable(),
  auditorDocument: z.string().optional().nullable(),
  auditorName: z.string().optional().nullable(),
  dnitCotizacionesUrl: z.union([z.string().url(), z.literal("")]).optional().nullable(),
  fixedAssetsBranchCode: z.string().max(64).optional().nullable(),
  fixedAssetCodePrefix: z.string().trim().regex(/^[a-z0-9]{1,16}$/i).transform((value) => value.toUpperCase()).optional(),
  fixedAssetCodeDigits: z.number().int().min(1).max(12).optional(),
  purchaseCreditDiscountAccountId: z.string().optional().nullable(),
  saleCreditDiscountAccountId: z.string().optional().nullable(),
  presets: z.array(presetSchema).optional(),
  establishments: z.array(establishmentSchema).optional(),
});

async function handleGet(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const { id } = await ctx.params;
  let company = await loadOwned(id, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });
  if (!company.purchaseCreditDiscountAccountId) {
    await assignDefaultPurchaseCreditDiscountAccount(prisma, company.id);
    company = (await loadOwned(id, user.subscriptionId)) || company;
  }
  if (!company.saleCreditDiscountAccountId) {
    await assignDefaultSaleCreditDiscountAccount(prisma, company.id);
    company = (await loadOwned(id, user.subscriptionId)) || company;
  }
  return NextResponse.json({ company });
}

export async function PATCH(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!isSubscriber(user)) {
    return NextResponse.json({ error: "Solo el suscriptor puede editar empresas" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) {
    const issue = body.error.issues[0];
    const field = String(issue?.path[0] ?? "");
    const message = field === "email" ? "Ingresá un correo electrónico válido."
      : field === "ruc" ? "Ingresá un R.U.C. válido."
      : field === "legalName" ? "Ingresá la razón social (mínimo 2 caracteres)."
      : "Revisá el valor ingresado.";
    return NextResponse.json({ error: message, field }, { status: 400 });
  }

  let rucFormatted: string | undefined;
  if (body.data.ruc) {
    const ruc = normalizeRuc(body.data.ruc);
    if (!ruc.ok || !ruc.formatted) {
      return NextResponse.json({ error: ruc.message || "RUC inválido", field: "ruc" }, { status: 400 });
    }
    rucFormatted = ruc.formatted;
  }

  let dnitUrl: string | null | undefined = undefined;
  if (body.data.dnitCotizacionesUrl !== undefined) {
    const raw = (body.data.dnitCotizacionesUrl || "").trim();
    if (!raw) {
      dnitUrl = null;
    } else {
      dnitUrl = normalizeDnitUrl(raw);
      if (!dnitUrl) {
        return NextResponse.json(
          { error: "Ingresá una URL válida del portal de cotizaciones.", field: "dnitCotizacionesUrl" },
          { status: 400 },
        );
      }
    }
  }

  if (body.data.presets?.length) {
    const accountIds = [...new Set(body.data.presets.map((p) => p.accountId))];
    const accounts = await prisma.account.findMany({
      where: { id: { in: accountIds }, companyId: id, active: true },
    });
    if (accounts.length !== accountIds.length) {
      return NextResponse.json(
        { error: "Hay cuentas inválidas en los asientos propuestos." },
        { status: 400 },
      );
    }
    for (const line of body.data.presets) {
      const tpl = findCompanyPresetTemplate(
        line.mode,
        line.role,
        line.family,
      );
      if (tpl?.locked) {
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

  let discountAccountId: string | null | undefined = undefined;
  if (body.data.purchaseCreditDiscountAccountId !== undefined) {
    const raw = (body.data.purchaseCreditDiscountAccountId || "").trim();
    if (!raw) {
      discountAccountId = null;
    } else {
      const account = await prisma.account.findFirst({
        where: {
          id: raw,
          companyId: id,
          active: true,
          type: "IMPUTABLE",
        },
        select: { id: true },
      });
      if (!account) {
        return NextResponse.json(
          {
            field: "purchaseCreditDiscountAccountId",
            error:
              "La cuenta de descuento de notas de crédito debe ser una cuenta imputable de esta empresa.",
          },
          { status: 400 },
        );
      }
      discountAccountId = account.id;
    }
  }

  let saleDiscountAccountId: string | null | undefined = undefined;
  if (body.data.saleCreditDiscountAccountId !== undefined) {
    const raw = (body.data.saleCreditDiscountAccountId || "").trim();
    if (!raw) {
      saleDiscountAccountId = null;
    } else {
      const account = await prisma.account.findFirst({
        where: {
          id: raw,
          companyId: id,
          active: true,
          type: "IMPUTABLE",
        },
        select: { id: true },
      });
      if (!account) {
        return NextResponse.json(
          {
            field: "saleCreditDiscountAccountId",
            error:
              "La cuenta de descuento de notas de crédito debe ser una cuenta imputable de esta empresa.",
          },
          { status: 400 },
        );
      }
      saleDiscountAccountId = account.id;
    }
  }

  let company;
  try {
    company = await prisma.$transaction(async (tx) => {
    await tx.company.update({
      where: { id },
      data: {
        legalName: body.data.legalName?.trim(),
        tradeName:
          body.data.tradeName === undefined
            ? undefined
            : body.data.tradeName?.trim() || null,
        ruc: rucFormatted,
        personType: body.data.personType,
        address:
          body.data.address === undefined
            ? undefined
            : body.data.address?.trim() || null,
        city:
          body.data.city === undefined
            ? undefined
            : body.data.city?.trim() || null,
        phone:
          body.data.phone === undefined
            ? undefined
            : body.data.phone?.trim() || null,
        email:
          body.data.email === undefined
            ? undefined
            : body.data.email?.trim() || null,
        activity: body.data.activity === undefined ? undefined : body.data.activity,
        vatWithholder: body.data.vatWithholder,
        exporter: body.data.exporter,
        groupName: body.data.groupName?.trim(),
        logoDataUrl:
          body.data.logoDataUrl === undefined ? undefined : body.data.logoDataUrl,
        representativeDocument:
          body.data.representativeDocument === undefined
            ? undefined
            : body.data.representativeDocument?.trim() || null,
        representativeName:
          body.data.representativeName === undefined
            ? undefined
            : body.data.representativeName?.trim() || null,
        accountantDocument:
          body.data.accountantDocument === undefined
            ? undefined
            : body.data.accountantDocument?.trim() || null,
        accountantName:
          body.data.accountantName === undefined
            ? undefined
            : body.data.accountantName?.trim() || null,
        auditorDocument:
          body.data.auditorDocument === undefined
            ? undefined
            : body.data.auditorDocument?.trim() || null,
        auditorName:
          body.data.auditorName === undefined
            ? undefined
            : body.data.auditorName?.trim() || null,
        dnitCotizacionesUrl: dnitUrl,
        fixedAssetCodePrefix: body.data.fixedAssetCodePrefix,
        fixedAssetCodeDigits: body.data.fixedAssetCodeDigits,
        fixedAssetsBranchCode:
          body.data.fixedAssetsBranchCode === undefined
            ? undefined
            : body.data.fixedAssetsBranchCode?.trim() ||
              resolveFixedAssetsBranchCode(null),
        purchaseCreditDiscountAccountId: discountAccountId,
        saleCreditDiscountAccountId: saleDiscountAccountId,
      },
    });

    if (body.data.presets) {
      await tx.companyPresetLine.deleteMany({ where: { companyId: id } });
      if (body.data.presets.length) {
        await tx.companyPresetLine.createMany({
          data: body.data.presets.map((p) => {
            const family = p.family || "COMMON";
            const tpl = findCompanyPresetTemplate(p.mode, p.role, family);
            return {
              companyId: id,
              mode: p.mode,
              role: p.role,
              family,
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

    if (body.data.establishments) {
      const keepIds: string[] = [];
      for (const est of body.data.establishments) {
        let establishmentId = est.id;
        if (establishmentId) {
          await tx.companyEstablishment.update({
            where: { id: establishmentId },
            data: {
              number: est.number.trim(),
              description: est.description.trim(),
              activity: est.activity?.trim() || null,
              active: est.active ?? true,
            },
          });
        } else {
          const created = await tx.companyEstablishment.create({
            data: {
              companyId: id,
              number: est.number.trim(),
              description: est.description.trim(),
              activity: est.activity?.trim() || null,
              active: est.active ?? true,
            },
          });
          establishmentId = created.id;
        }
        keepIds.push(establishmentId);

        if (est.points) {
          await tx.establishmentExpeditionPoint.deleteMany({
            where: { establishmentId },
          });
          if (est.points.length) {
            await tx.establishmentExpeditionPoint.createMany({
              data: est.points.map((p) => ({
                establishmentId: establishmentId!,
                code: p.code.trim(),
                name: p.name.trim(),
                active: p.active ?? true,
              })),
            });
          }
        }
      }
      await tx.companyEstablishment.deleteMany({
        where: { companyId: id, id: { notIn: keepIds } },
      });
    }

    return tx.company.findUniqueOrThrow({
      where: { id },
      include: companyInclude,
    });
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/Unknown argument [`']?family[`']?/i.test(message)) {
      return NextResponse.json(
        {
          error:
            "El cliente de Prisma está desactualizado (falta el campo family). Corré: npx prisma generate && npx prisma db push && reiniciá npm run dev.",
        },
        { status: 500 },
      );
    }
    console.error("PATCH /api/companies/[id]", err);
    return NextResponse.json(
      { error: message || "No se pudo guardar la empresa." },
      { status: 500 },
    );
  }

  return NextResponse.json({ company });
}

export async function DELETE(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!isSubscriber(user)) {
    return NextResponse.json({ error: "Solo el suscriptor puede eliminar empresas" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  if (existing._count.journals > 0) { // eslint-disable-line @typescript-eslint/no-unnecessary-condition
    return NextResponse.json(
      { error: "No se puede eliminar: la empresa tiene asientos. Solo empresas sin asientos." },
      { status: 400 },
    );
  }

  await prisma.company.update({
    where: { id },
    data: { active: false },
  });
  return NextResponse.json({ ok: true });
}

export const GET = withCompanyAccess(handleGet);
