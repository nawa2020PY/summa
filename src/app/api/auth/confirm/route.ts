import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth";
import { guardMutation } from "@/lib/security";

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const { token } = (await request.json()) as { token?: string };
  if (!token) return NextResponse.json({ error: "Token requerido" }, { status: 400 });

  const user = await prisma.user.findFirst({ where: { emailConfirmToken: token } });
  if (!user) return NextResponse.json({ error: "Token inválido" }, { status: 400 });

  await prisma.user.update({
    where: { id: user.id },
    data: { emailConfirmedAt: new Date(), emailConfirmToken: null },
  });
  if (!await createSession(user.id)) {
    return NextResponse.json({ error: "Usuario inactivo" }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
