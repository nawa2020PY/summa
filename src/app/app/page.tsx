import Link from "next/link";
import { companyPermissions, isSubscriptionAdmin } from "@/lib/operator-access";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getActiveCompany } from "@/lib/company";
export default async function AppHome() {
  const user = await getSessionUser();
  if (!user) return null;
  const company = await getActiveCompany(user);
  const permissions = company ? companyPermissions(user, company.id) : [];
  const counts = company
    ? await prisma.company.findUnique({
        where: { id: company.id },
        include: {
          _count: { select: { accounts: true, journals: true, parties: true, vouchers: true } },
        },
      })
    : null;

  return (
    <div className="relative h-full overflow-auto p-8">
      <div className="mx-auto max-w-5xl">
        <p className="text-sm uppercase tracking-[0.18em] text-teal-200/70">Espacio de trabajo</p>
        <h1 className="mt-2 font-[family-name:var(--font-display)] text-4xl text-white">
          Hola, {user.name.split(" ")[0]}
        </h1>
        <p className="mt-2 max-w-2xl text-white/60">
          Plan {user.subscription.plan.name}
          {user.subscription.trialEndsAt
            ? ` · Trial hasta ${user.subscription.trialEndsAt.toLocaleDateString("es-PY")}`
            : ""}
          . Abrí listados y fichas como ventanas; minimizá en el dock inferior.
        </p>

        {!company ? (
          <div className="mt-10 rounded-2xl border border-white/10 bg-white/5 p-6">
            <p className="text-white/80">Todavía no hay empresas.</p>
            {isSubscriptionAdmin(user) && <Link
              href="/app/empresas"
              className="mt-4 inline-flex rounded-lg bg-teal-400 px-4 py-2 text-sm font-medium text-teal-950 hover:bg-teal-300"
            >
              Crear primera empresa
            </Link>}
          </div>
        ) : (
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { permission: "plan_cuentas" as const, label: "Cuentas", value: counts?._count.accounts ?? 0, href: "/app/plan-cuentas" },
              { permission: "asientos" as const, label: "Asientos", value: counts?._count.journals ?? 0, href: "/app/asientos" },
              { permission: "personas" as const, label: "Personas", value: counts?._count.parties ?? 0, href: "/app/personas" },
              { permission: "iva_compras" as const, label: "Comprobantes", value: counts?._count.vouchers ?? 0, href: "/app/libros-iva/compras" },
            ].filter((card) => permissions.includes(card.permission)).map((card) => (
              <Link
                key={card.label}
                href={card.href}
                className="rounded-2xl border border-white/10 bg-gradient-to-br from-white/10 to-white/[0.03] p-5 transition hover:border-teal-300/30"
              >
                <div className="text-sm text-white/50">{card.label}</div>
                <div className="mt-2 font-[family-name:var(--font-display)] text-3xl text-white">
                  {card.value}
                </div>
                <div className="mt-1 text-xs text-teal-200/70">{company.legalName}</div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
