import { permittedCompanyIds } from "@/lib/operator-access";
import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { guardMutation } from "@/lib/security";

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const { companyId } = (await request.json()) as { companyId?: string };
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const assigned = permittedCompanyIds(user);
  if (assigned && !assigned.includes(companyId)) {
    return NextResponse.json({ error: "Empresa no asignada." }, { status: 403 });
  }
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
  });
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });
  const jar = await cookies();
  jar.set("summa_company", company.id, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
  return NextResponse.json({ ok: true, company });
}
