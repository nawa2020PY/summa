import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

const PLAN_ORDER = ["trial", "profesional", "estudio"];

export async function GET() {
  const plans = await prisma.plan.findMany({
    where: { active: true },
    select: {
      code: true,
      name: true,
      maxCompanies: true,
      maxUsers: true,
      trialDays: true,
    },
  });
  plans.sort((a, b) => {
    const ai = PLAN_ORDER.indexOf(a.code);
    const bi = PLAN_ORDER.indexOf(b.code);
    if (ai === -1 && bi === -1) return a.name.localeCompare(b.name, "es");
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });
  return NextResponse.json({ plans });
}
