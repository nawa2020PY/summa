"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BookOpen,
  Building2,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Menu,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  User,
  UserCog,
  Users,
  CircleDollarSign,
  Boxes,
} from "lucide-react";
import {
  HIDE_SYSTEM_MENU_EVENT,
  WindowLayer,
  WindowManagerProvider,
} from "@/components/summa/window-manager";
import { cn } from "@/lib/utils";
import type { PermissionKey } from "@/lib/permissions";

type NavLeaf = {
  href: string;
  label: string;
  icon?: typeof LayoutDashboard;
  permission?: PermissionKey | "subscriber";
};

type NavGroup = {
  id: string;
  label: string;
  children: (NavLeaf | { label: string; children: NavLeaf[] })[];
};

const masters: NavLeaf[] = [
  { href: "/app/empresas", label: "Empresas", icon: Building2, permission: "subscriber" },
  { href: "/app/personas", label: "Personas", icon: Users, permission: "personas" },
  { href: "/app/plan-cuentas", label: "Plan de cuentas", icon: BookOpen, permission: "plan_cuentas" },
  {
    href: "/app/cotizaciones",
    label: "Cotizaciones",
    icon: CircleDollarSign,
    permission: "cotizaciones",
  },
  {
    href: "/app/grupos-bienes",
    label: "Grupos de bienes",
    icon: Boxes,
    permission: "grupos_bienes",
  },
];

const movements: (NavLeaf | { label: string; children: NavLeaf[] })[] = [
  { href: "/app/asientos", label: "Asientos", icon: NotebookPen, permission: "asientos" },
  {
    label: "Facturas",
    children: [
      { href: "/app/movimientos/facturas/compras", label: "Compras", permission: "libros_iva" },
      { href: "/app/movimientos/facturas/ventas", label: "Ventas", permission: "libros_iva" },
    ],
  },
  {
    label: "Notas de crédito",
    children: [
      { href: "/app/movimientos/nc/compras", label: "Compras", permission: "libros_iva" },
      { href: "/app/movimientos/nc/ventas", label: "Ventas", permission: "libros_iva" },
    ],
  },
  { href: "/app/movimientos/nd/ventas", label: "Nota de débito ventas", permission: "libros_iva" },
  {
    label: "Recibos",
    children: [
      { href: "/app/movimientos/recibos/cobros", label: "Cobros", permission: "libros_iva" },
      { href: "/app/movimientos/recibos/pagos", label: "Pagos", permission: "libros_iva" },
    ],
  },
  {
    label: "Retenciones",
    children: [
      { href: "/app/movimientos/retenciones/emitidas", label: "Emitidas", permission: "libros_iva" },
      { href: "/app/movimientos/retenciones/recibidas", label: "Recibidas", permission: "libros_iva" },
    ],
  },
];

const reports: NavLeaf[] = [
  { href: "/app/libros-iva?section=ventas", label: "Libro IVA ventas", icon: FileSpreadsheet, permission: "libros_iva" },
  { href: "/app/libros-iva?section=compras", label: "Libro IVA compras", icon: FileSpreadsheet, permission: "libros_iva" },
];

function canSee(
  isSubscriber: boolean,
  perms: Record<string, boolean>,
  permission?: PermissionKey | "subscriber",
) {
  if (!permission) return true;
  if (permission === "subscriber") return isSubscriber;
  if (isSubscriber) return true;
  return Boolean(perms[permission]);
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SU";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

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
    permissions?: Record<string, boolean> | null;
  };
}) {
  const pathname = usePathname();
  const router = useRouter();
  const isSubscriber = user.kind === "SUBSCRIBER";
  const perms = (user.permissions || {}) as Record<string, boolean>;
  const selectMode = pathname === "/app/seleccionar-empresa";

  const [collapsed, setCollapsed] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    maestros: false,
    movimientos: false,
    informes: false,
  });
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem("summa_sidebar_collapsed");
    if (saved === "1") setCollapsed(true);
  }, []);

  useEffect(() => {
    function hideSystemMenu() {
      setCollapsed(true);
      window.localStorage.setItem("summa_sidebar_collapsed", "1");
    }
    window.addEventListener(HIDE_SYSTEM_MENU_EVENT, hideSystemMenu);
    return () =>
      window.removeEventListener(HIDE_SYSTEM_MENU_EVENT, hideSystemMenu);
  }, []);

  function toggleSidebar() {
    setCollapsed((v) => {
      const next = !v;
      window.localStorage.setItem("summa_sidebar_collapsed", next ? "1" : "0");
      return next;
    });
  }

  async function logout() {
    setMenuOpen(false);
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/ingresar");
    router.refresh();
  }

  function filterLeaf(item: NavLeaf) {
    return canSee(isSubscriber, perms, item.permission);
  }

  const masterItems = masters.filter(filterLeaf);
  const movementItems = movements
    .map((item) => {
      if ("href" in item) return filterLeaf(item) ? item : null;
      const kids = item.children.filter(filterLeaf);
      return kids.length ? { ...item, children: kids } : null;
    })
    .filter(Boolean) as typeof movements;
  const reportItems = reports.filter(filterLeaf);

  if (selectMode) {
    return <WindowManagerProvider>{children}</WindowManagerProvider>;
  }

  return (
    <WindowManagerProvider>
      <div className="relative flex h-dvh max-h-dvh overflow-hidden bg-[oklch(0.14_0.02_250)] text-white">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,oklch(0.35_0.08_210_/0.35),transparent_55%),radial-gradient(ellipse_at_bottom_right,oklch(0.28_0.06_40_/0.25),transparent_50%)]" />

        <aside
          className={cn(
            "relative z-50 flex h-full shrink-0 flex-col border-r border-white/10 bg-black/25 backdrop-blur-xl transition-[width] duration-200",
            collapsed ? "w-0 overflow-hidden border-0" : "w-64",
          )}
        >
          <div className="border-b border-white/10 px-4 py-4">
            <Link href="/app" className="block" title="Inicio SUMMA">
              <Image
                src="/brand/summa-logo.png"
                alt="SUMMA — Cloud Accounting & Tax"
                width={640}
                height={240}
                priority
                className="h-auto w-full"
              />
            </Link>
            {user.companyName && (
              <p className="mt-3 truncate rounded-lg bg-teal-400/10 px-2.5 py-1.5 text-xs text-teal-100/90">
                {user.companyName}
              </p>
            )}
          </div>

          <nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-3 text-sm">
            <NavLink href="/app" label="Inicio" icon={LayoutDashboard} pathname={pathname} />

            {masterItems.length > 0 && (
              <NavSection
                id="maestros"
                label="Maestros"
                open={openGroups.maestros}
                onToggle={() => setOpenGroups((g) => ({ ...g, maestros: !g.maestros }))}
              >
                {masterItems.map((item) => (
                  <NavLink key={item.href} {...item} pathname={pathname} nested />
                ))}
              </NavSection>
            )}

            {movementItems.length > 0 && (
              <NavSection
                id="movimientos"
                label="Movimientos"
                open={openGroups.movimientos}
                onToggle={() =>
                  setOpenGroups((g) => ({ ...g, movimientos: !g.movimientos }))
                }
              >
                {movementItems.map((item) =>
                  "href" in item ? (
                    <NavLink key={item.href} {...item} pathname={pathname} nested />
                  ) : (
                    <SubGroup key={item.label} label={item.label} pathname={pathname} items={item.children} />
                  ),
                )}
              </NavSection>
            )}

            {reportItems.length > 0 && (
              <NavSection
                id="informes"
                label="Informes"
                open={openGroups.informes}
                onToggle={() => setOpenGroups((g) => ({ ...g, informes: !g.informes }))}
              >
                {reportItems.map((item) => (
                  <NavLink key={item.href} {...item} pathname={pathname} nested />
                ))}
              </NavSection>
            )}

            {isSubscriber && (
              <NavLink
                href="/app/operadores"
                label="Operadores"
                icon={UserCog}
                pathname={pathname}
              />
            )}
          </nav>
        </aside>

        <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="relative z-[60] flex h-12 shrink-0 items-center gap-2 border-b border-white/10 bg-black/30 px-3 backdrop-blur-xl">
            <button
              type="button"
              onClick={toggleSidebar}
              className="rounded-lg p-2 text-white/75 hover:bg-white/10 hover:text-white"
              aria-label={collapsed ? "Mostrar menú" : "Ocultar menú"}
              title={collapsed ? "Mostrar menú" : "Ocultar menú"}
            >
              {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
            </button>
            <div className="min-w-0 flex-1 truncate text-sm text-white/55">
              {user.companyName || "Sin empresa activa"}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                className="flex size-9 items-center justify-center rounded-full bg-[oklch(0.78_0.14_70)] text-sm font-bold text-[oklch(0.22_0.04_60)]"
                aria-label="Menú de cuenta"
              >
                {initials(user.name)}
              </button>
              {menuOpen && (
                <>
                  <button
                    type="button"
                    className="fixed inset-0 z-[70] cursor-default"
                    aria-label="Cerrar menú"
                    onClick={() => setMenuOpen(false)}
                  />
                  <div className="absolute right-0 top-11 z-[80] w-56 overflow-hidden rounded-xl border border-black/5 bg-white py-1 text-[oklch(0.22_0.03_250)] shadow-xl">
                    <Link
                      href="/app/mi-cuenta"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2.5 text-sm hover:bg-teal-50"
                    >
                      <User className="size-4 opacity-70" /> Mi cuenta
                    </Link>
                    <Link
                      href="/app/seleccionar-empresa"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2.5 text-sm hover:bg-teal-50"
                    >
                      <Building2 className="size-4 opacity-70" /> Cambiar empresa
                    </Link>
                    <button
                      type="button"
                      onClick={() => void logout()}
                      className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm hover:bg-teal-50"
                    >
                      <LogOut className="size-4 opacity-70" /> Cerrar sesión
                    </button>
                  </div>
                </>
              )}
            </div>
          </header>

          <main className="relative min-h-0 flex-1 overflow-hidden">
            <div className="relative h-full min-h-0 overflow-hidden">
              {children}
              <WindowLayer />
            </div>
          </main>
        </div>
      </div>
    </WindowManagerProvider>
  );
}

function NavSection({
  label,
  open,
  onToggle,
  children,
}: {
  id: string;
  label: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-white/45 hover:text-white/70"
      >
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        {label}
      </button>
      {open && <div className="mt-0.5 space-y-0.5">{children}</div>}
    </div>
  );
}

function SubGroup({
  label,
  items,
  pathname,
}: {
  label: string;
  items: NavLeaf[];
  pathname: string;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="ml-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1 rounded-md px-2 py-1 text-xs text-white/50 hover:text-white/75"
      >
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
        {label}
      </button>
      {open &&
        items.map((item) => (
          <NavLink key={item.href} {...item} pathname={pathname} nested deep />
        ))}
    </div>
  );
}

function NavLink({
  href,
  label,
  icon: Icon,
  pathname,
  nested,
  deep,
}: NavLeaf & { pathname: string; nested?: boolean; deep?: boolean }) {
  const pathOnly = href.split("?")[0];
  const active =
    pathname === pathOnly || (pathOnly !== "/app" && pathname.startsWith(pathOnly));
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center gap-2 rounded-lg py-2 text-sm transition",
        deep ? "px-3 pl-7" : nested ? "px-3" : "px-3",
        active ? "bg-white/15 text-white" : "text-white/65 hover:bg-white/8 hover:text-white",
      )}
    >
      {Icon ? <Icon className="size-4 opacity-80" /> : <Menu className="size-3.5 opacity-50" />}
      {label}
    </Link>
  );
}
