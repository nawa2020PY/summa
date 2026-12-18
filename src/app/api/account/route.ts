import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, isSubscriber } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { guardMutation } from "@/lib/security";
import { z } from "zod";
import { platformPolicy } from "@/lib/auth-policy";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  const policy = await platformPolicy();
  const planMethods = user.subscription.plan.paymentMethods;
  const paymentMethods = planMethods.length
    ? planMethods.filter((method) => policy.paymentMethods.includes(method))
    : policy.paymentMethods;

  return NextResponse.json({
    account: {
      name: user.name,
      email: user.email,
      kind: user.kind === "OPERATOR" && isSubscriber(user) ? "ADMIN" : user.kind,
      planName: user.subscription.plan.name,
      paymentMethods,
      planCode: user.subscription.plan.code,
      status: user.subscription.status,
      trialEndsAt: user.subscription.trialEndsAt,
      billingManual: user.subscription.billingManual,
      maxCompanies: user.subscription.plan.maxCompanies,
      maxUsers: user.subscription.plan.maxUsers,
      createdAt: user.createdAt,
    },
  });
}

const menuPreference = z.object({ menuView: z.enum(["LATERAL", "SUPERIOR"]) }).strict();

export async function PATCH(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  const parsed = menuPreference.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Preferencia de menú inválida." }, { status: 400 });

  const saved = await prisma.user.updateMany({
    where: { id: user.id, active: true },
    data: { menuView: parsed.data.menuView },
  });
  if (saved.count !== 1) return NextResponse.json({ error: "Usuario no disponible." }, { status: 401 });
  return NextResponse.json({ ok: true });
}
