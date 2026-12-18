import { cookies } from "next/headers";
import { permittedCompanyIds } from "@/lib/operator-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser, isSubscriber } from "@/lib/auth";
import { importMasterPlan, loadMasterPlanRows } from "@/lib/accounting";
import { normalizeRuc } from "@/lib/ruc";
import { guardMutation } from "@/lib/security";
import { normalizeDnitUrl } from "@/lib/dnit-cotizaciones";
import { ensureDefaultAssetGroups } from "@/lib/asset-groups";
import { resolveFixedAssetsBranchCode } from "@/lib/fixed-assets-branch";
import {
  COMPANY_ACTIVITIES,
  DEFAULT_COMPANY_ACTIVITY,
} from "@/lib/company-activities";
import {
  findCompanyPresetTemplate,
  resolveCompanyPresetTemplates,
} from "@/lib/company-presets";
import { assignDefaultPurchaseCreditDiscountAccount } from "@/lib/purchase-credit-discount-account";
import { assignDefaultSaleCreditDiscountAccount } from "@/lib/sale-credit-discount-account";

export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const activity = request.nextUrl.searchParams.get("planForActivity");
  if (activity !== null) {
    if (!isSubscriber(user)) return NextResponse.json({ error: "Solo el suscriptor puede crear empresas." }, { status: 403 });
    if (!z.enum(COMPANY_ACTIVITIES).safeParse(activity).success) {
      return NextResponse.json({ error: "Seleccioná una actividad o régimen válido." }, { status: 400 });
    }
    const accounts = loadMasterPlanRows().filter((row) => row.tipo === "IMPUTABLE").map((row) => ({
      id: row.code, code: row.code, name: row.desc, type: row.tipo,
    }));
    return NextResponse.json({ accounts, planName: "Plan base RG 49/14" });
  }
  const assigned = permittedCompanyIds(user);
  const companies = await prisma.company.findMany({
    where: { subscriptionId: user.subscriptionId, active: true, id: assigned && { in: assigned } },
    orderBy: { legalName: "asc" },
    include: { _count: { select: { accounts: true, journals: true } } },
  });
  const selected = (await cookies()).get("summa_company")?.value;
  const activeCompanyId = companies.find(({ id }) => id === selected)?.id ?? null;
  return NextResponse.json({ companies, activeCompanyId, canCreateCompany: isSubscriber(user) });
}

const schema = z.object({
  legalName: z.string().trim().min(2),
  tradeName: z.string().optional().nullable(),
  ruc: z.string().min(5),
  personType: z.enum(["NATURAL", "LEGAL"]).optional(),
  address: z.string().optional(),
  city: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional().or(z.literal("")),
  activity: z.enum(COMPANY_ACTIVITIES).optional(),
  vatWithholder: z.boolean().optional(),
  exporter: z.boolean().optional(),
  groupName: z.string().optional(),
  logoDataUrl: z.string().optional().nullable(),
  representativeDocument: z.string().optional(),
  representativeName: z.string().optional(),
  accountantDocument: z.string().optional(),
  accountantName: z.string().optional(),
  auditorDocument: z.string().optional(),
  auditorName: z.string().optional(),
  dnitCotizacionesUrl: z.union([z.string().url(), z.literal("")]).optional().nullable(),
  fixedAssetsBranchCode: z.string().max(64).optional().nullable(),
  fixedAssetCodePrefix: z.string().trim().regex(/^[a-z0-9]{1,16}$/i).transform((value) => value.toUpperCase()).optional(),
  fixedAssetCodeDigits: z.number().int().min(1).max(12).optional(),
  presetAccounts: z.array(z.object({
    mode: z.enum(["SALE_CASH", "SALE_CREDIT", "PURCHASE_CASH", "PURCHASE_CREDIT"]),
    role: z.enum(["IVA_10", "IVA_5", "GRAVADAS_10", "GRAVADAS_5", "EXENTAS", "CONTRAPARTIDA"]),
    family: z.enum(["MERCADERIA", "GASTO", "COMMON"]),
    code: z.string().min(1).max(64),
  })).max(100).optional(),
  discountAccountCodes: z.object({
    purchase: z.string().max(64),
    sale: z.string().max(64),
  }).optional(),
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
  if (!body.success) {
    const issue = body.error.issues[0];
    const field = String(issue?.path[0] ?? "");
    const message = field === "email" ? "Ingresá un correo electrónico válido."
      : field === "ruc" ? "Ingresá un R.U.C. válido."
      : field === "legalName" ? "Ingresá la razón social (mínimo 2 caracteres)."
      : "Revisá el valor ingresado.";
    return NextResponse.json({ error: message, field }, { status: 400 });
  }

  const ruc = normalizeRuc(body.data.ruc);
  if (!ruc.ok || !ruc.formatted) {
    return NextResponse.json({ error: ruc.message || "RUC inválido", field: "ruc" }, { status: 400 });
  }

  let dnitUrl: string | null = null;
  if (body.data.dnitCotizacionesUrl !== undefined && body.data.dnitCotizacionesUrl !== null) {
    const raw = body.data.dnitCotizacionesUrl.trim();
    if (raw) {
      dnitUrl = normalizeDnitUrl(raw);
      if (!dnitUrl) {
        return NextResponse.json(
          { error: "Ingresá una URL válida del portal de cotizaciones.", field: "dnitCotizacionesUrl" },
          { status: 400 },
        );
      }
    }
  }

  const fixedAssetsBranchCode =
    body.data.fixedAssetsBranchCode === undefined
      ? resolveFixedAssetsBranchCode(null)
      : body.data.fixedAssetsBranchCode?.trim() || resolveFixedAssetsBranchCode(null);

  const selections = body.data.presetAccounts ?? [];
  const discounts = body.data.discountAccountCodes;
  if (selections.length || discounts?.purchase || discounts?.sale) {
    const codes = new Set(loadMasterPlanRows().filter((row) => row.tipo === "IMPUTABLE").map((row) => row.code));
    for (const item of selections) {
      const template = findCompanyPresetTemplate(item.mode, item.role, item.family);
      if (!template || !codes.has(item.code) || (template.locked && template.defaultCode !== item.code)) {
        return NextResponse.json({ error: `Revisá la cuenta de ${template?.label ?? item.role} en los asientos predefinidos.` }, { status: 400 });
      }
    }
    if (discounts?.purchase && !codes.has(discounts.purchase)) {
      return NextResponse.json({ error: "Elegí una cuenta imputable del plan.", field: "purchaseCreditDiscountAccountId" }, { status: 400 });
    }
    if (discounts?.sale && !codes.has(discounts.sale)) {
      return NextResponse.json({ error: "Elegí una cuenta imputable del plan.", field: "saleCreditDiscountAccountId" }, { status: 400 });
    }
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
        personType: body.data.personType || "LEGAL",
        address: body.data.address?.trim() || null,
        city: body.data.city?.trim() || null,
        phone: body.data.phone?.trim() || null,
        email: body.data.email?.trim() || null,
        activity: body.data.activity || DEFAULT_COMPANY_ACTIVITY,
        vatWithholder: body.data.vatWithholder ?? false,
        exporter: body.data.exporter ?? false,
        groupName: body.data.groupName?.trim() || "PREDETERMINADO",
        logoDataUrl: body.data.logoDataUrl || null,
        representativeDocument: body.data.representativeDocument?.trim() || null,
        representativeName: body.data.representativeName?.trim() || null,
        accountantDocument: body.data.accountantDocument?.trim() || null,
        accountantName: body.data.accountantName?.trim() || null,
        auditorDocument: body.data.auditorDocument?.trim() || null,
        auditorName: body.data.auditorName?.trim() || null,
        dnitCotizacionesUrl: dnitUrl,
        fixedAssetCodePrefix: body.data.fixedAssetCodePrefix,
        fixedAssetCodeDigits: body.data.fixedAssetCodeDigits,
        fixedAssetsBranchCode,
      },
    });
    await importMasterPlan(created.id, tx);
    await assignDefaultPurchaseCreditDiscountAccount(tx, created.id);
    await assignDefaultSaleCreditDiscountAccount(tx, created.id);
    await ensureDefaultAssetGroups(created.id, tx);

    const accounts = await tx.account.findMany({
      where: { companyId: created.id, active: true, type: "IMPUTABLE" },
      select: { id: true, code: true, name: true },
    });
    const accountsByCode = new Map(accounts.map((row) => [row.code, row.id]));
    const selectedByLine = new Map(selections.map((item) => [[item.mode, item.family, item.role].join("|"), item.code]));
    const presets = resolveCompanyPresetTemplates(accounts).map((preset) => {
      const selected = selectedByLine.get([preset.mode, preset.family, preset.role].join("|"));
      return { ...preset, accountId: (selected && accountsByCode.get(selected)) || preset.accountId };
    }).filter((preset) => preset.accountId);
    if (discounts?.purchase || discounts?.sale) {
      await tx.company.update({
        where: { id: created.id },
        data: {
          purchaseCreditDiscountAccountId: discounts.purchase ? accountsByCode.get(discounts.purchase) : undefined,
          saleCreditDiscountAccountId: discounts.sale ? accountsByCode.get(discounts.sale) : undefined,
        },
      });
    }
    if (presets.length) {
      await tx.companyPresetLine.createMany({
        data: presets.map((p) => ({
          companyId: created.id,
          mode: p.mode,
          role: p.role,
          family: p.family,
          accountId: p.accountId,
          locked: p.locked,
          sortOrder: p.sortOrder,
          sampleDebit: p.sampleDebit,
          sampleCredit: p.sampleCredit,
        })),
      });
    }

    // Establecimiento CENTRAL 001 por defecto
    await tx.companyEstablishment.create({
      data: {
        companyId: created.id,
        number: "001",
        description: "CENTRAL",
        activity: body.data.activity || DEFAULT_COMPANY_ACTIVITY,
        points: {
          create: [{ code: "001", name: "Punto principal" }],
        },
      },
    });

    return tx.company.findUniqueOrThrow({
      where: { id: created.id },
      include: {
        _count: { select: { accounts: true, journals: true } },
        establishments: { include: { points: true } },
        presetLines: {
          include: { account: { select: { id: true, code: true, name: true } } },
        },
      },
    });
  });

  return NextResponse.json({
    company,
    rucMessage: ruc.message,
    planImported: true,
  });
}
