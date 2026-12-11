import { Suspense } from "react";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AppShell } from "@/components/summa/app-shell";
import { CompanyGate } from "@/components/summa/company-gate";

/** Auth + empresa activa: la ruta /app no puede ser navegación instantánea. */
export const instant = false;

async function ProtectedShell({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect("/ingresar");

  const jar = await cookies();
  const companyId = jar.get("summa_company")?.value;
  let companyName: string | null = null;
  let hasCompany = false;
  if (companyId) {
    const company = await prisma.company.findFirst({
      where: { id: companyId, subscriptionId: user.subscriptionId, active: true },
    });
    if (company) {
      hasCompany = true;
      companyName = company.legalName;
    }
  }

  const permissions =
    user.permissions && typeof user.permissions === "object"
      ? (user.permissions as Record<string, boolean>)
      : null;

  return (
    <AppShell
      user={{
        name: user.name,
        email: user.email,
        kind: user.kind,
        planName: user.subscription.plan.name,
        companyName,
        permissions,
      }}
    >
      <CompanyGate hasCompany={hasCompany} isSubscriber={user.kind === "SUBSCRIBER"}>
        {children}
      </CompanyGate>
    </AppShell>
  );
}

export default function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[oklch(0.14_0.02_250)] text-white/60">
          Cargando SUMMA…
        </div>
      }
    >
      <ProtectedShell>{children}</ProtectedShell>
    </Suspense>
  );
}
