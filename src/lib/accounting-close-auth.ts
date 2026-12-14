import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function authorizeAccountingClose(companyId: string) {
  const user = await getSessionUser();
  if (!user) return { error: NextResponse.json({ error: "No autenticado." }, { status: 401 }) };
  if (user.kind !== "SUBSCRIBER") {
    return { error: NextResponse.json({ error: "Sin permiso para administrar cierres." }, { status: 403 }) };
  }
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    select: { id: true },
  });
  if (!company) return { error: NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 }) };
  return { user };
}
