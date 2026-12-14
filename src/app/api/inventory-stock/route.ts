import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { parseIsoDate } from "@/lib/exchange-rate-lookup";
import { buildInventoryStockTemplate, maxInventoryFileSize, readInventoryStock } from "@/lib/inventory-stock-xlsx";

async function authorize(companyId: string) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
  if (!hasPermission(user, "asientos")) return NextResponse.json({ error: "Sin permiso de asientos." }, { status: 403 });
  if (!await prisma.company.findFirst({ where: { id: companyId, subscriptionId: user.subscriptionId }, select: { id: true } })) {
    return NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 });
  }
}

function download(bytes: Uint8Array, filename: string) {
  return new NextResponse(new Uint8Array(bytes), { headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "private, no-store",
  } });
}

async function handleGet(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const companyId = params.get("companyId") ?? "";
  const forbidden = await authorize(companyId);
  if (forbidden) return forbidden;
  if (params.get("template") === "1") return download(buildInventoryStockTemplate(), "plantilla-existencias.xlsx");
  const id = params.get("id") ?? "";
  const saved = await prisma.inventoryStockFile.findFirst({
    where: { id, companyId }, select: { cutoff: true, file: true },
  });
  if (!saved) return NextResponse.json({ error: "Planilla no encontrada." }, { status: 404 });
  return download(saved.file, `existencias-${saved.cutoff.toISOString().slice(0, 10)}.xlsx`);
}

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const params = request.nextUrl.searchParams;
  const companyId = params.get("companyId") ?? "";
  const forbidden = await authorize(companyId);
  if (forbidden) return forbidden;
  const cutoff = params.get("cutoff") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoff) || !parseIsoDate(cutoff)) {
    return NextResponse.json({ error: "Seleccioná una fecha de corte válida." }, { status: 400 });
  }
  if (Number(request.headers.get("content-length")) > maxInventoryFileSize + 65536) {
    return NextResponse.json({ error: "La planilla debe pesar como máximo 5 MB." }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".xlsx") || file.size > maxInventoryFileSize) {
    return NextResponse.json({ error: "Seleccioná una planilla XLSX de hasta 5 MB." }, { status: 400 });
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  let rows;
  try {
    rows = readInventoryStock(bytes);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo leer la planilla." }, { status: 400 });
  }
  const saved = await prisma.inventoryStockFile.create({
    data: { companyId, cutoff: new Date(cutoff), filename: file.name.slice(0, 255), file: bytes, rows },
    select: { id: true, filename: true },
  });
  return NextResponse.json({ ...saved, rows }, { status: 201 });
}

export const GET = withCompanyAccess(handleGet);
export const POST = withCompanyAccess(handlePost);
