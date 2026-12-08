import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { normalizeRuc } from "@/lib/ruc";
import { guardMutation } from "@/lib/security";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

export async function GET(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "personas")) {
    return NextResponse.json({ error: "Sin permiso de personas" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const parties = await prisma.party.findMany({
    where: { companyId, active: true },
    orderBy: { name: "asc" },
  });
  return NextResponse.json({ parties });
}

const schema = z.object({
  companyId: z.string(),
  kind: z.enum(["CUSTOMER", "SUPPLIER", "BOTH"]),
  docType: z.string().default("RUC"),
  document: z.string().min(3),
  name: z.string().min(2),
  address: z.string().optional(),
  phone: z.string().optional(),
});

export async function POST(request: NextRequest) {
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

  const party = await prisma.party.create({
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

  return NextResponse.json({ party });
}
