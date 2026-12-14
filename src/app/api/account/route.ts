import { NextResponse } from "next/server";
import { getSessionUser, isSubscriber } from "@/lib/auth";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });

  return NextResponse.json({
    account: {
      name: user.name,
      email: user.email,
      kind: user.kind === "OPERATOR" && isSubscriber(user) ? "ADMIN" : user.kind,
      planName: user.subscription.plan.name,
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
