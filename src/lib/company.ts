import { cookies } from "next/headers";
import { permittedCompanyIds } from "@/lib/operator-access";
import { prisma } from "@/lib/db";

export async function getActiveCompany(user: { subscriptionId: string; kind: string; permissions?: unknown }) {
  const jar = await cookies();
  const id = jar.get("summa_company")?.value;
  const assigned = permittedCompanyIds(user);
  if (id && (!assigned || assigned.includes(id))) {
    const company = await prisma.company.findFirst({
      where: { id, subscriptionId: user.subscriptionId, active: true },
    });
    if (company) return company;
  }
  return prisma.company.findFirst({
    where: { subscriptionId: user.subscriptionId, active: true, id: assigned && { in: assigned } },
    orderBy: { createdAt: "asc" },
  });
}
