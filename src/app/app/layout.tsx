import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AppShell } from "@/components/summa/app-shell";

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/ingresar");

  const jar = await cookies();
  const companyId = jar.get("summa_company")?.value;
  let companyName: string | null = null;
  if (companyId) {
    const company = await prisma.company.findFirst({
      where: { id: companyId, subscriptionId: user.subscriptionId },
    });
    companyName = company?.legalName || null;
  }

  return (
    <AppShell
      user={{
        name: user.name,
        email: user.email,
        kind: user.kind,
        planName: user.subscription.plan.name,
        companyName,
      }}
    >
      {children}
    </AppShell>
  );
}
