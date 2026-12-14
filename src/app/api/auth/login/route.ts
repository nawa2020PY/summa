import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { createSession, verifyPassword } from "@/lib/auth";
import { guardMutation } from "@/lib/security";

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const body = schema.safeParse(await request.json());
  if (!body.success) {
    return NextResponse.json({ error: "Credenciales inválidas" }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { email: body.data.email.toLowerCase().trim() },
  });
  if (!user || !(await verifyPassword(body.data.password, user.passwordHash))) {
    return NextResponse.json({ error: "Correo o clave incorrectos" }, { status: 401 });
  }
  if (!user.emailConfirmedAt) {
    return NextResponse.json(
      { error: "Confirmá tu correo antes de ingresar", needsConfirm: true },
      { status: 403 },
    );
  }
  if (!user.active) {
    return NextResponse.json({ error: "Usuario inactivo" }, { status: 403 });
  }

  if (!await createSession(user.id)) {
    return NextResponse.json({ error: "Usuario inactivo" }, { status: 403 });
  }
  // Forzar elección de empresa en cada login.
  const jar = await cookies();
  jar.delete("summa_company");
  return NextResponse.json({ ok: true, next: "/app/seleccionar-empresa" });
}
