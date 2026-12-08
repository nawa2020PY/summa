"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpen,
  Building2,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  NotebookPen,
  UserCog,
  Users,
} from "lucide-react";
import { WindowLayer, WindowManagerProvider } from "@/components/summa/window-manager";
import { cn } from "@/lib/utils";

const nav = [
  { href: "/app", label: "Inicio", icon: LayoutDashboard },
  { href: "/app/empresas", label: "Empresas", icon: Building2 },
  { href: "/app/personas", label: "Personas", icon: Users },
  { href: "/app/plan-cuentas", label: "Plan de cuentas", icon: BookOpen },
  { href: "/app/asientos", label: "Asientos", icon: NotebookPen },
  { href: "/app/libros-iva", label: "Libros IVA", icon: FileSpreadsheet },
  { href: "/app/operadores", label: "Operadores", icon: UserCog },
];

export function AppShell({
  children,
  user,
}: {
  children: React.ReactNode;
  user: {
    name: string;
    email: string;
    kind: string;
    planName: string;
    companyName?: string | null;
  };
}) {
  const pathname = usePathname();
  const router = useRouter();

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/ingresar");
    router.refresh();
  }

  return (
    <WindowManagerProvider>
      <div className="relative flex min-h-screen overflow-hidden bg-[oklch(0.14_0.02_250)] text-white">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,oklch(0.35_0.08_210_/0.35),transparent_55%),radial-gradient(ellipse_at_bottom_right,oklch(0.28_0.06_40_/0.25),transparent_50%)]" />
        <aside className="relative z-50 flex w-60 shrink-0 flex-col border-r border-white/10 bg-black/20 backdrop-blur-xl">
          <div className="border-b border-white/10 px-5 py-5">
            <div className="font-[family-name:var(--font-display)] text-2xl tracking-tight">
              SUMMA
            </div>
            <p className="mt-1 text-xs text-white/50">Contabilidad Paraguay</p>
          </div>
          <nav className="flex flex-1 flex-col gap-1 p-3">
            {nav.map((item) => {
              const active =
                pathname === item.href ||
                (item.href !== "/app" && pathname.startsWith(item.href));
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition",
                    active
                      ? "bg-white/15 text-white"
                      : "text-white/65 hover:bg-white/8 hover:text-white",
                  )}
                >
                  <Icon className="size-4 opacity-80" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="border-t border-white/10 p-4 text-xs text-white/60">
            <div className="font-medium text-white/90">{user.name}</div>
            <div>{user.email}</div>
            <div className="mt-1">
              {user.kind === "SUBSCRIBER" ? "Suscriptor" : "Operador"} ·{" "}
              {user.planName}
            </div>
            {user.companyName && (
              <div className="mt-1 text-teal-200/80">{user.companyName}</div>
            )}
            <button
              type="button"
              onClick={logout}
              className="mt-3 inline-flex items-center gap-1 text-white/70 hover:text-white"
            >
              <LogOut className="size-3.5" /> Salir
            </button>
          </div>
        </aside>
        <main className="relative z-10 min-w-0 flex-1">
          <div className="relative h-screen overflow-hidden">
            {children}
            <WindowLayer />
          </div>
        </main>
      </div>
    </WindowManagerProvider>
  );
}
