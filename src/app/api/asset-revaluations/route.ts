import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { defaultFiscalPeriod } from "@/lib/asset-revaluation";
import {
  buildAssetRevaluation,
  lineCreateData,
  revaluationInclude,
  serializeRevaluation,
  withRevaluationInputs,
} from "@/lib/asset-revaluation-server";
import { savedRevaluationLines } from "@/lib/asset-revaluation-lines";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

const saveSchema = z.object({
  companyId: z.string().min(1),
  formNumber: z.string().min(1).max(20).optional(),
  orderNumber: z.number().int().positive().optional(),
  startDate: z.string().min(8),
  endDate: z.string().min(8),
  lines: z.array(z.record(z.string(), z.unknown())).optional(),
});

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

  if (request.nextUrl.searchParams.get("defaults") === "1") {
    const defaults = defaultFiscalPeriod(
      Number(request.nextUrl.searchParams.get("year") || new Date().getUTCFullYear()),
      company.fiscalYearStart || 1,
    );
    const last = await prisma.assetRevaluation.aggregate({
      where: { companyId },
      _max: { orderNumber: true },
    });
    return NextResponse.json({
      formNumber: "125",
      orderNumber: (last._max.orderNumber || 0) + 1,
      startDate: defaults.startDate,
      endDate: defaults.endDate,
    });
  }

  if (request.nextUrl.searchParams.get("preview") === "1") {
    const defaults = defaultFiscalPeriod(
      Number(request.nextUrl.searchParams.get("year") || new Date().getUTCFullYear()),
      company.fiscalYearStart || 1,
    );
    const startDate = request.nextUrl.searchParams.get("startDate") || defaults.startDate;
    const endDate = request.nextUrl.searchParams.get("endDate") || defaults.endDate;
    const built = await buildAssetRevaluation({
      companyId,
      startDate,
      endDate,
      excludeId: request.nextUrl.searchParams.get("excludeId") || undefined,
    });
    if ("error" in built) {
      return NextResponse.json({ error: built.error }, { status: built.status ?? 400 });
    }
    const last = await prisma.assetRevaluation.aggregate({
      where: { companyId },
      _max: { orderNumber: true },
    });
    return NextResponse.json({
      formNumber: "125",
      orderNumber: (last._max.orderNumber || 0) + 1,
      startDate,
      endDate,
      lines: built.lines,
      totals: built.totals,
      coefficient: built.coefficient,
    });
  }

  const rows = await prisma.assetRevaluation.findMany({
    where: { companyId },
    include: revaluationInclude,
    orderBy: [{ endDate: "desc" }, { orderNumber: "desc" }],
  });
  const revaluations = await Promise.all(
    rows.map((row) => withRevaluationInputs(serializeRevaluation(row))),
  );
  return NextResponse.json({ revaluations });
}

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "bienes_uso")) {
    return NextResponse.json({ error: "Sin permiso de bienes de uso" }, { status: 403 });
  }
  const body = saveSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });
  if (body.data.endDate < body.data.startDate) {
    return NextResponse.json(
      { error: "La fecha final no puede ser anterior a la fecha inicial." },
      { status: 400 },
    );
  }

  const built = await buildAssetRevaluation({
    companyId: company.id,
    startDate: body.data.startDate,
    endDate: body.data.endDate,
  });
  if ("error" in built) {
    return NextResponse.json({ error: built.error }, { status: built.status ?? 400 });
  }

  let orderNumber = body.data.orderNumber;
  if (!orderNumber) {
    const last = await prisma.assetRevaluation.aggregate({
      where: { companyId: company.id },
      _max: { orderNumber: true },
    });
    orderNumber = (last._max.orderNumber || 0) + 1;
  }
  const duplicate = await prisma.assetRevaluation.findUnique({
    where: { companyId_orderNumber: { companyId: company.id, orderNumber } },
  });
  if (duplicate) {
    return NextResponse.json(
      { error: `Ya existe un cuadro con el número de orden ${orderNumber}.` },
      { status: 400 },
    );
  }

  const edited = savedRevaluationLines(body.data.lines, built.lines);
  if ("error" in edited) {
    return NextResponse.json({ error: edited.error }, { status: 400 });
  }

  const created = await prisma.assetRevaluation.create({
    data: {
      companyId: company.id,
      formNumber: body.data.formNumber?.trim() || "125",
      orderNumber,
      startDate: new Date(body.data.startDate),
      endDate: new Date(body.data.endDate),
      lines: { create: (edited.lines ?? built.lines).map(lineCreateData) },
    },
    include: revaluationInclude,
  });
  return NextResponse.json({
    revaluation: await withRevaluationInputs(serializeRevaluation(created)),
  });
}

export const GET = withCompanyAccess(handleGet);
export const POST = withCompanyAccess(handlePost);
