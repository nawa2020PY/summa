import { cookies } from "next/headers";
import { prisma } from "@/lib/db";

export async function getActiveCompany(subscriptionId: string) {
  const jar = await cookies();
  const id = jar.get("summa_company")?.value;
  if (id) {
    const company = await prisma.company.findFirst({
      where: { id, subscriptionId, active: true },
    });
    if (company) return company;
  }
  return prisma.company.findFirst({
    where: { subscriptionId, active: true },
    orderBy: { createdAt: "asc" },
  });
}
