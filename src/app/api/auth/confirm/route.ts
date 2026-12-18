import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { requiredAuthLevel } from "@/lib/auth-policy";
import { guardMutation } from "@/lib/security";

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const body = await request.json().catch(() => null);
  const token = body?.token;
  if (typeof token !== "string" || !/^[a-f0-9]{48}$/.test(token)) return NextResponse.json({ error: "Token requerido" }, { status: 400 });

  const user = await prisma.user.findFirst({ where: { emailConfirmToken: token }, include: { subscription: true } });
  if (!user) return NextResponse.json({ error: "Token inválido" }, { status: 400 });

  const confirmed = await prisma.user.updateMany({
    where: { id: user.id, active: true, emailConfirmToken: token, emailConfirmedAt: null },
    data: { emailConfirmedAt: new Date(), emailConfirmToken: null },
  });
  if (confirmed.count !== 1) return NextResponse.json({ error: "El enlace ya fue usado o la cuenta está inactiva." }, { status: 400 });
  if (await requiredAuthLevel(user.subscription.authLevel) > 1) return NextResponse.json({ ok: true, next: "/ingresar" });
  if (!await createSession(user.id)) {
    return NextResponse.json({ error: "Usuario inactivo" }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
