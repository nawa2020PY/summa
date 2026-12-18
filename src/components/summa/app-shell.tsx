"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { MenuView } from "@prisma/client";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  ChartColumn,
  ClipboardList,
  FileMinus,
  FilePlus,
  Files,
  FolderCog,
  Landmark,
  Receipt,
  ReceiptText,
  ShoppingBag,
  ShoppingCart,
  TrendingDown,
  Wallet,
  BookOpen,
  Building2,
  Home,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  FileOutput,
  LayoutDashboard,
  KeyRound,
  PanelLeft,
  PanelTop,
  LogOut,
  Menu,
  NotebookPen,
  User,
  UserCog,
  Users,
  CircleDollarSign,
  Boxes,
  Percent,
  Warehouse,
  Stamp,
  Workflow,
} from "lucide-react";
import {
  HIDE_SYSTEM_MENU_EVENT,
  WindowLayer,
  WindowManagerProvider,
} from "@/components/summa/window-manager";
import { cn } from "@/lib/utils";
import { BrandLogo } from "@/components/summa/brand-logo";
import { ACCESS_OPTIONS, type AccessKey } from "@/lib/operator-access";

type NavLeaf = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  permission?: AccessKey | "subscriber";
};

type NavSection = { label: string; icon: typeof LayoutDashboard; children: NavLeaf[] };

type NavGroup = {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  children: (NavLeaf | NavSection)[];
};

const masters: NavLeaf[] = [
  { href: "/app/empresas", label: "Empresas", icon: Building2, permission: "subscriber" },
  { href: "/app/operadores", label: "Operadores", icon: UserCog, permission: "subscriber" },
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
  {
    href: "/app/coeficientes-revaluo",
    label: "Coeficiente de revalúo",
    icon: Percent,
    permission: "coeficientes_revaluo",
  },
  {
    href: "/app/bienes-uso",
    label: "Bienes de uso",
    icon: Warehouse,
    permission: "bienes_uso",
  },
  {
    href: "/app/timbrados",
    label: "Timbrados",
    icon: Stamp,
    permission: "timbrados",
  },
];

const movements: (NavLeaf | NavSection)[] = [
  {
    label: "Cierres",
    icon: CalendarCheck,
    children: [
      { href: "/app/movimientos/cierres/periodo-mensual", label: "Período Mensual", icon: CalendarDays, permission: "cierre_mensual" },
      { href: "/app/movimientos/cierres/ejercicio-fiscal", label: "Ejercicio Fiscal", icon: CalendarCheck, permission: "cierre_fiscal" },
    ],
  },
  { href: "/app/asientos", label: "Asientos", icon: NotebookPen, permission: "asientos" },
  {
    label: "Facturas",
    icon: ReceiptText,
    children: [
      { href: "/app/movimientos/facturas/compras", label: "Compras", icon: ShoppingCart, permission: "compras" },
      { href: "/app/movimientos/facturas/ventas", label: "Ventas", icon: ShoppingBag, permission: "ventas" },
    ],
  },
  {
    label: "Notas de crédito",
    icon: FileMinus,
    children: [
      { href: "/app/movimientos/nc/compras", label: "Compras", icon: FileMinus, permission: "nc_compras" },
      { href: "/app/movimientos/nc/ventas", label: "Ventas", icon: FileMinus, permission: "nc_ventas" },
    ],
  },
  { href: "/app/movimientos/nd/ventas", label: "Nota de débito ventas", icon: FilePlus, permission: "nd_ventas" },
  {
    label: "Recibos",
    icon: Receipt,
    children: [
      { href: "/app/movimientos/recibos/cobros", label: "Cobros", icon: ArrowDownLeft, permission: "cobros" },
      { href: "/app/movimientos/recibos/pagos", label: "Pagos", icon: ArrowUpRight, permission: "pagos" },
    ],
  },
  {
    label: "Retenciones",
    icon: Percent,
    children: [
      { href: "/app/movimientos/retenciones/emitidas", label: "Emitidas", icon: ArrowUpRight, permission: "ret_emitidas" },
      { href: "/app/movimientos/retenciones/recibidas", label: "Recibidas", icon: ArrowDownLeft, permission: "ret_recibidas" },
    ],
  },
  {
    href: "/app/movimientos/revaluo-depreciacion",
    label: "Revalúo y Depreciación",
    icon: TrendingDown,
    permission: "revaluo_depreciacion",
  },
  { href: "/app/movimientos/revaluo-moneda-extranjera", label: "Revalúo de moneda extranjera", icon: ArrowLeftRight, permission: "revaluo_moneda" },
];

const routines: NavLeaf[] = [
  {
    href: "/app/rutinas/importar-documentos-marangatu",
    label: "Importar Documentos Marangatu",
    icon: Workflow,
    permission: "marangatu",
  },
  { href: "/app/rutinas/exportar-documentos-marangatu", label: "Exportar Documentos Marangatu", icon: FileOutput, permission: "marangatu_export" },
];

const reports: (NavLeaf | NavSection)[] = [
  {
    label: "Libros",
    icon: BookOpen,
    children: [
      { href: "/app/libros-contables/diario", label: "Libro Diario", icon: NotebookPen, permission: "diario" },
      { href: "/app/libros-contables/mayor", label: "Libro Mayor", icon: BookOpen, permission: "mayor" },
      { href: "/app/libros-iva/ventas", label: "Libro IVA ventas", icon: ReceiptText, permission: "iva_ventas" },
      { href: "/app/libros-iva/compras", label: "Libro IVA compras", icon: ReceiptText, permission: "iva_compras" },
    ],
  },
  {
    label: "Deudas",
    icon: Wallet,
    children: [
      { href: "/app/cuentas-pendientes/cobrar", label: "Cuentas a Cobrar", icon: ArrowDownLeft, permission: "cuentas_cobrar" },
      { href: "/app/cuentas-pendientes/pagar", label: "Cuentas a Pagar", icon: ArrowUpRight, permission: "cuentas_pagar" },
    ],
  },
  {
    label: "Recibos",
    icon: Receipt,
    children: [
      { href: "/app/informe-recibos/cobros", label: "Cobros", icon: ArrowDownLeft, permission: "informe_cobros" },
      { href: "/app/informe-recibos/pagos", label: "Pagos", icon: ArrowUpRight, permission: "informe_pagos" },
    ],
  },
  {
    label: "Retenciones",
    icon: Percent,
    children: [
      { href: "/app/informe-retenciones/recibidas", label: "Recibidas", icon: ArrowDownLeft, permission: "informe_ret_recibidas" },
      { href: "/app/informe-retenciones/emitidas", label: "Emitidas", icon: ArrowUpRight, permission: "informe_ret_emitidas" },
    ],
  },
  {
    label: "Gestión",
    icon: ClipboardList,
    children: [
      { href: "/app/informe-plan-cuentas", label: "Plan de Cuentas", icon: BookOpen, permission: "informe_plan_cuentas" },
      { href: "/app/informe-bienes-uso", label: "Bienes de Uso", icon: Warehouse, permission: "informe_bienes_uso" },
      { href: "/app/informe-timbrados", label: "Timbrados utilizados", icon: Stamp, permission: "informe_timbrados_utilizados" },
      { href: "/app/informe-vencimientos-timbrados", label: "Vencimientos de timbrados", icon: CalendarClock, permission: "informe_vencimientos_timbrados" },
      { href: "/app/hojas-rubricadas", label: "Hojas rubricadas", icon: Files, permission: "hojas_rubricadas" },
    ],
  },
  {
    label: "Fiscales",
    icon: Landmark,
    children: [
      { href: "/app/estados-financieros", label: "Estados financieros", icon: ChartColumn, permission: "estados_financieros" },
      { href: "/app/informe-rg55", label: "Compra-Venta IRE-IRP (RG 55/2020)", icon: FileSpreadsheet, permission: "informe_rg55" },
    ],
  },
];

function canSee(
  isSubscriber: boolean,
  perms: AccessKey[],
  permission?: AccessKey | "subscriber",
) {
  if (!permission) return true;
  if (permission === "subscriber") return isSubscriber;
  if (isSubscriber) return true;
  return perms.includes(permission);
}

export function AppShell({
  children,
  user,
}: {
  children: React.ReactNode;
  user: {
    name: string;
    menuView: MenuView;
    isSubscriber: boolean;
    companyName?: string | null;
    permissions: AccessKey[];
  };
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { isSubscriber, permissions: perms } = user;
  const pagePermission = ACCESS_OPTIONS.find(([, , path]) => path === pathname)?.[0];
  const adminPage = pathname === "/app/empresas" || pathname === "/app/operadores";
  const oldPathPermission = pathname === "/app/libros-iva" ? "iva_compras"
    : pathname === "/app/cierres-periodos" ? "cierre_mensual" : undefined;
  const allowedPage = canSee(isSubscriber, perms, adminPage ? "subscriber" : pagePermission ?? oldPathPermission);
  const selectMode = pathname === "/app/seleccionar-empresa";

  const [collapsed, setCollapsed] = useState(true);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    maestros: false,
    movimientos: false,
    rutinas: false,
    informes: false,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuView, setMenuView] = useState(user.menuView);
  const [savingMenu, setSavingMenu] = useState(false);
  const [menuError, setMenuError] = useState("");
  const [topGroup, setTopGroup] = useState<string | null>(null);
  const [topMenuPosition, setTopMenuPosition] = useState<{ left: number; side: "left" | "right" | null }>({ left: 0, side: null });
  const topNavRef = useRef<HTMLElement>(null);

  useEffect(() => {
    setMenuView(user.menuView);
  }, [user.menuView]);

  useEffect(() => {
    setTopGroup(null);
  }, [pathname]);

  useEffect(() => {
    if (!topGroup) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setTopGroup(null);
      document.getElementById(`summa-top-menu-${topGroup}`)?.focus();
    }
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !topNavRef.current?.contains(event.target)) setTopGroup(null);
    }
    function closeOnResize() {
      setTopGroup(null);
    }
    window.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOutside);
    window.addEventListener("resize", closeOnResize);
    return () => {
      window.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("resize", closeOnResize);
    };
  }, [topGroup]);

  async function changeMenuView(view: MenuView) {
    if (savingMenu || view === menuView) return;
    setSavingMenu(true);
    setMenuError("");
    try {
      const response = await fetch("/api/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ menuView: view }),
      });
      if (!response.ok) throw new Error("No se pudo guardar la preferencia.");
      setMenuView(view);
      setCollapsed(true);
      setTopGroup(null);
      setMenuOpen(false);
      router.refresh();
    } catch {
      setMenuError("No se pudo guardar la preferencia. Volvé a intentar.");
    } finally {
      setSavingMenu(false);
    }
  }

  useEffect(() => {
    function hideSystemMenu() {
      setCollapsed(true);
      setTopGroup(null);
    }
    window.addEventListener(HIDE_SYSTEM_MENU_EVENT, hideSystemMenu);
    return () =>
      window.removeEventListener(HIDE_SYSTEM_MENU_EVENT, hideSystemMenu);
  }, []);

  function toggleSidebar() {
    setCollapsed((value) => !value);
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
  const routineItems = routines.filter(filterLeaf);
  const reportItems = reports.flatMap<(typeof reports)[number]>((item) => {
    if ("href" in item) return filterLeaf(item) ? [item] : [];
    const children = item.children.filter(filterLeaf);
    return children.length ? [{ ...item, children }] : [];
  });

  const topGroups: NavGroup[] = [
    { id: "maestros", label: "Maestros", icon: FolderCog, children: masterItems },
    { id: "movimientos", label: "Movimientos", icon: ArrowLeftRight, children: movementItems },
    { id: "rutinas", label: "Rutinas", icon: Workflow, children: routineItems },
    { id: "informes", label: "Informes", icon: ChartColumn, children: reportItems },
  ].filter(({ children }) => children.length > 0);
  const openedGroup = topGroups.find(({ id }) => id === topGroup);

  if (selectMode) {
    return <WindowManagerProvider>{children}</WindowManagerProvider>;
  }

  return (
    <WindowManagerProvider>
      <div className="relative flex h-dvh max-h-dvh overflow-hidden bg-[oklch(0.14_0.02_250)] text-white">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,oklch(0.35_0.08_210_/0.35),transparent_55%),radial-gradient(ellipse_at_bottom_right,oklch(0.28_0.06_40_/0.25),transparent_50%)]" />

        {menuView === "LATERAL" && <aside
          inert={collapsed}
          className={cn(
            "relative z-50 flex h-full min-h-0 shrink-0 flex-col border-r border-white/10 bg-[oklch(0.12_0.02_250)] backdrop-blur-xl transition-[width] duration-200",
            collapsed ? "w-0 overflow-hidden border-0" : "w-64 overflow-hidden",
          )}
        >
          <div className="shrink-0 border-b border-white/10 px-3.5 py-3.5">
            <Link href="/app" className="block" title="Inicio SUMMA">
              <Image
                src="/brand/summa-logo.png"
                alt="SUMMA — Cloud Accounting & Tax"
                width={2046}
                height={768}
                priority
                className="h-auto w-full"
              />
            </Link>
            {user.companyName && (
              <p className="mt-3 truncate rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11px] text-white/70">
                {user.companyName}
              </p>
            )}
          </div>

          <nav className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-3 text-sm">
            <NavLink href="/app" label="Inicio" icon={LayoutDashboard} pathname={pathname} />

            {masterItems.length > 0 && (
              <NavCapsule
                label="Maestros"
                icon={FolderCog}
                open={openGroups.maestros}
                onToggle={() =>
                  setOpenGroups((g) => ({
                    maestros: !g.maestros,
                    movimientos: false,
                    rutinas: false,
                    informes: false,
                  }))
                }
              >
                {masterItems.map((item) => (
                  <NavLink key={item.href} {...item} pathname={pathname} nested />
                ))}
              </NavCapsule>
            )}

            {movementItems.length > 0 && (
              <NavCapsule
                label="Movimientos"
                icon={ArrowLeftRight}
                open={openGroups.movimientos}
                onToggle={() =>
                  setOpenGroups((g) => ({
                    maestros: false,
                    movimientos: !g.movimientos,
                    rutinas: false,
                    informes: false,
                  }))
                }
              >
                {movementItems.map((item) =>
                  "href" in item ? (
                    <NavLink key={item.href} {...item} pathname={pathname} nested />
                  ) : (
                    <SubGroup
                      key={item.label}
                      label={item.label}
                      icon={item.icon}
                      pathname={pathname}
                      items={item.children}
                    />
                  ),
                )}
              </NavCapsule>
            )}

            {routineItems.length > 0 && (
              <NavCapsule
                label="Rutinas"
                icon={Workflow}
                open={openGroups.rutinas}
                onToggle={() =>
                  setOpenGroups((g) => ({
                    maestros: false,
                    movimientos: false,
                    rutinas: !g.rutinas,
                    informes: false,
                  }))
                }
              >
                {routineItems.map((item) => (
                  <NavLink key={item.href} {...item} pathname={pathname} nested />
                ))}
              </NavCapsule>
            )}

            {reportItems.length > 0 && (
              <NavCapsule
                label="Informes"
                icon={ChartColumn}
                open={openGroups.informes}
                onToggle={() =>
                  setOpenGroups((g) => ({
                    maestros: false,
                    movimientos: false,
                    rutinas: false,
                    informes: !g.informes,
                  }))
                }
              >
                {reportItems.map((item) =>
                  "href" in item ? (
                    <NavLink key={item.href} {...item} pathname={pathname} nested />
                  ) : (
                    <SubGroup key={item.label} label={item.label} icon={item.icon} items={item.children} pathname={pathname} />
                  ),
                )}
              </NavCapsule>
            )}


          </nav>
        </aside>}

        <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="relative z-[60] flex h-12 shrink-0 items-center gap-2 border-b border-white/10 bg-black/30 px-3 backdrop-blur-xl">
            {menuView === "LATERAL" && (
              <button
                type="button"
                onClick={toggleSidebar}
                className="flex size-9 items-center justify-center rounded-xl border border-teal-200/55 bg-[oklch(0.22_0.03_210)] text-white shadow-[0_0_12px_rgba(125,211,192,0.18)] transition hover:border-teal-100/80 hover:bg-[oklch(0.26_0.035_210)]"
                aria-label={collapsed ? "Mostrar menú" : "Ocultar menú"}
                title={collapsed ? "Mostrar menú" : "Ocultar menú"}
                aria-expanded={!collapsed}
              >
                <MenuToggleIcon open={!collapsed} />
              </button>
            )}
            {menuView === "SUPERIOR" ? (
              <BrandLogo className="h-7 max-w-[24vw] shrink-0 object-contain object-left sm:h-9" />
            ) : (
              <div className="min-w-0 flex-1 truncate text-sm text-white/55">
                {user.companyName || "Sin empresa activa"}
              </div>
            )}

            {menuView === "SUPERIOR" && (
              <nav ref={topNavRef} aria-label="Menú principal superior" className="min-w-0 flex-1">
                <div className="relative z-20 flex items-center gap-1 overflow-x-auto px-1 whitespace-nowrap"
                  onScroll={() => setTopGroup(null)}>
                  <NavLink href="/app" label="Inicio" icon={LayoutDashboard} pathname={pathname} onNavigate={() => setTopGroup(null)} />
                  {topGroups.map(({ id, label, icon }) => (
                    <NavCapsule key={id} buttonId={`summa-top-menu-${id}`} label={label} icon={icon} open={topGroup === id}
                      controls="summa-top-menu-panel" compact
                      onToggle={() => {
                        setMenuOpen(false);
                        if (topGroup === id) {
                          setTopGroup(null);
                          return;
                        }
                        const trigger = document.getElementById(`summa-top-menu-${id}`);
                        const header = trigger?.closest("header");
                        if (!trigger || !header) return;
                        const width = header.clientWidth;
                        const panelWidth = Math.min(288, width - 24);
                        const anchor = trigger.getBoundingClientRect().left - header.getBoundingClientRect().left;
                        const left = Math.max(12, Math.min(anchor, width - panelWidth - 12));
                        const side = width - left - panelWidth >= 272 ? "right" : left >= 272 ? "left" : null;
                        setTopMenuPosition({ left, side });
                        setTopGroup(id);
                      }} />
                  ))}
                </div>
                {openedGroup && (
                  <TopMenuPanel key={openedGroup.id} group={openedGroup} pathname={pathname}
                    {...topMenuPosition} onNavigate={() => setTopGroup(null)} />
                )}
              </nav>
            )}

            <div className="relative z-30 shrink-0">
              <button
                type="button"
                onClick={() => { setTopGroup(null); setMenuOpen((v) => !v); }}
                className="flex h-9 max-w-[44vw] items-center gap-2 rounded-full border border-white/15 bg-white/[0.07] px-3 text-sm font-medium text-white transition hover:bg-white/15 sm:max-w-64"
                aria-label={`Menú de cuenta de ${user.name}`}
                aria-expanded={menuOpen}
                title={user.name}
              >
                <User aria-hidden="true" className="size-4 shrink-0 text-teal-200" />
                <span className="truncate">{user.name}</span>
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
                    <Link
                      href="/app/cambiar-contrasena"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2.5 text-sm hover:bg-teal-50"
                    >
                      <KeyRound className="size-4 opacity-70" /> Cambiar contraseña
                    </Link>
                    <Link
                      href="/"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2 px-3 py-2.5 text-sm hover:bg-teal-50"
                    >
                      <Home className="size-4 opacity-70" /> Página principal
                    </Link>
                    <div role="group" aria-label="Preferencia del menú" className="border-y border-slate-200 px-3 py-2">
                      <p className="mb-1 text-xs font-medium text-slate-600">Preferencia del menú</p>
                      <div className="grid grid-cols-2 gap-1">
                        <button type="button" aria-pressed={menuView === "LATERAL"}
                          disabled={savingMenu} onClick={() => void changeMenuView("LATERAL")}
                          className={cn("flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs hover:bg-teal-50", menuView === "LATERAL" && "bg-teal-100 font-semibold text-teal-900")}>
                          <PanelLeft aria-hidden="true" className="size-3.5" /> Lateral
                        </button>
                        <button type="button" aria-pressed={menuView === "SUPERIOR"}
                          disabled={savingMenu} onClick={() => void changeMenuView("SUPERIOR")}
                          className={cn("flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs hover:bg-teal-50", menuView === "SUPERIOR" && "bg-teal-100 font-semibold text-teal-900")}>
                          <PanelTop aria-hidden="true" className="size-3.5" /> Superior
                        </button>
                      </div>
                      {menuError && <p role="alert" className="mt-1 text-xs text-red-700">{menuError}</p>}
                    </div>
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

          <main className="relative isolate min-h-0 flex-1 overflow-hidden">
            <div className="relative h-full min-h-0 overflow-hidden">
              {allowedPage ? children : <p className="p-8 text-sm text-white">Sin acceso a esta opción.</p>}
              <WindowLayer />
            </div>
          </main>
        </div>
      </div>
    </WindowManagerProvider>
  );
}

/** Botón hamburguesa: cuadro redondeado + 3 barras (o X al ocultar). */
function MenuToggleIcon({ open }: { open: boolean }) {
  return (
    <span className="relative block size-[14px]" aria-hidden>
      <span
        className={cn(
          "absolute left-0 block h-[2px] w-full rounded-full bg-white transition-all duration-200",
          open ? "top-[6px] rotate-45" : "top-0",
        )}
      />
      <span
        className={cn(
          "absolute left-0 top-[6px] block h-[2px] w-full rounded-full bg-white transition-all duration-200",
          open ? "scale-x-0 opacity-0" : "scale-x-100 opacity-100",
        )}
      />
      <span
        className={cn(
          "absolute left-0 block h-[2px] w-full rounded-full bg-white transition-all duration-200",
          open ? "top-[6px] -rotate-45" : "top-[12px]",
        )}
      />
    </span>
  );
}

/** Grupo colapsable estilo cápsula (opción B). En flujo normal: empuja el resto, no se superpone. */
function NavCapsule({
  label,
  icon: Icon,
  open,
  onToggle,
  children,
  buttonId,
  controls,
  compact,
}: {
  label: string;
  icon: typeof LayoutDashboard;
  open: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
  buttonId?: string;
  controls?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "shrink-0 rounded-xl border border-white/10 bg-[oklch(0.16_0.02_250)]",
        open && "border-white/15 bg-[oklch(0.18_0.025_250)]",
      )}
    >
      <button
        id={buttonId}
        type="button"
        aria-expanded={open}
        aria-controls={open ? controls : undefined}
        onClick={onToggle}
        className={cn("flex w-full items-center justify-between gap-2 px-3 text-left text-[12px] font-semibold text-white/55 transition hover:text-white/80", compact ? "py-1.5" : "py-2.5")}
      >
        <span className="flex min-w-0 items-center gap-2"><Icon aria-hidden="true" className="size-4 shrink-0 text-teal-200/80" />{label}</span>
        {open ? (
          <ChevronDown className="size-3.5 shrink-0 opacity-70" />
        ) : (
          <ChevronRight className="size-3.5 shrink-0 opacity-70" />
        )}
      </button>
      {open && children ? (
        <div className="space-y-0.5 border-t border-white/10 px-1.5 pb-1.5 pt-1">{children}</div>
      ) : null}
    </div>
  );
}

const topPanelStyle = "rounded-xl border border-white/15 bg-[oklch(0.17_0.025_250)] p-2 shadow-xl shadow-black/50";

function TopMenuPanel({ group, pathname, left, side, onNavigate }: {
  group: NavGroup;
  pathname: string;
  left: number;
  side: "left" | "right" | null;
  onNavigate: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const flyout = useRef<HTMLDivElement>(null);
  const [submenu, setSubmenu] = useState<{ label: string; items: NavLeaf[]; top: number; maxHeight: number; focus: boolean } | null>(null);

  useEffect(() => {
    if (submenu?.focus) flyout.current?.querySelector("a")?.focus();
  }, [submenu]);

  function openSubmenu(item: { label: string; children: NavLeaf[] }, button: HTMLButtonElement, focus: boolean) {
    const panelTop = panel.current?.getBoundingClientRect().top ?? 0;
    const rowTop = button.getBoundingClientRect().top - panelTop;
    const roomBelow = window.innerHeight - panelTop - 12;
    const top = Math.max(0, Math.min(rowTop, roomBelow - 160));
    setSubmenu({ label: item.label, items: item.children, top, maxHeight: roomBelow - top, focus });
  }

  return (
    <div ref={panel} id="summa-top-menu-panel" aria-labelledby={`summa-top-menu-${group.id}`}
      style={{ left }} className="absolute top-full z-30 mt-1.5 w-72 max-w-[calc(100%-1.5rem)]">
      <div className={cn(topPanelStyle, "max-h-[min(68dvh,32rem)] space-y-0.5 overflow-y-auto overscroll-contain")}
        onScroll={() => setSubmenu(null)}>
        {group.children.map((item) => "href" in item ? (
          <div key={item.href} onPointerEnter={() => setSubmenu(null)}>
            <NavLink {...item} pathname={pathname} nested onNavigate={onNavigate} />
          </div>
        ) : side ? (
          <button key={item.label} type="button"
            aria-expanded={submenu?.label === item.label}
            aria-controls={submenu?.label === item.label ? "summa-top-submenu" : undefined}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") openSubmenu(item, event.currentTarget, false);
            }}
            onClick={(event) => openSubmenu(item, event.currentTarget, event.detail === 0)}
            className={cn("flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-white/85 hover:bg-white/10 hover:text-white",
              submenu?.label === item.label && "bg-teal-400/15 text-teal-50")}>
            <span className="flex min-w-0 items-center gap-2"><item.icon aria-hidden="true" className="size-4 shrink-0 text-teal-200/80" />{item.label}</span>
            <ChevronRight aria-hidden="true" className={cn("size-3.5 shrink-0", side === "left" && "rotate-180")} />
          </button>
        ) : (
          <SubGroup key={item.label} label={item.label} icon={item.icon} items={item.children}
            pathname={pathname} startClosed compact onNavigate={onNavigate} />
        ))}
      </div>
      {side && submenu && (
        <div ref={flyout} id="summa-top-submenu" aria-label={submenu.label}
          style={{ top: submenu.top, maxHeight: submenu.maxHeight }}
          className={cn(topPanelStyle, "absolute w-64 space-y-0.5 overflow-y-auto overscroll-contain",
            side === "right" ? "left-full" : "right-full")}>
          {submenu.items.map((item) => (
            <NavLink key={item.href} {...item} pathname={pathname} nested onNavigate={onNavigate} />
          ))}
        </div>
      )}
    </div>
  );
}

function SubGroup({
  label,
  icon: Icon,
  items,
  pathname,
  startClosed = false,
  compact = false,
  onNavigate,
}: {
  label: string;
  icon: typeof LayoutDashboard;
  items: NavLeaf[];
  pathname: string;
  startClosed?: boolean;
  compact?: boolean;
  onNavigate?: () => void;
}) {
  const childActive = items.some((item) => {
    const pathOnly = item.href.split("?")[0];
    return pathname === pathOnly || pathname.startsWith(pathOnly);
  });
  const [open, setOpen] = useState(!startClosed && childActive);
  return (
    <div className="mt-1 shrink-0 rounded-lg bg-black/25 px-1.5 py-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex w-full items-center justify-between gap-1 rounded-md px-2 py-1.5 font-semibold",
          compact ? "text-left text-[13px] text-white/85 hover:bg-white/8 hover:text-white"
            : "text-[11px] uppercase tracking-wide text-white/40 hover:text-white/65",
        )}
      >
        <span className="flex min-w-0 items-center gap-2"><Icon aria-hidden="true" className="size-4 shrink-0 text-teal-200/80" />{label}</span>
        {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
      </button>
      {open ? (
        <div className="ml-2 space-y-0.5 border-l border-sky-400/35 pb-1 pl-2">
          {items.map((item) => (
            <NavLink key={item.href} {...item} pathname={pathname} nested deep onNavigate={onNavigate} />
          ))}
        </div>
      ) : null}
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
  onNavigate,
}: NavLeaf & { pathname: string; nested?: boolean; deep?: boolean; onNavigate?: () => void }) {
  const pathOnly = href.split("?")[0];
  const active =
    pathname === pathOnly || (pathOnly !== "/app" && pathname.startsWith(pathOnly));
  return (
    <Link
      href={href}
      onClick={onNavigate}
      className={cn(
        "relative flex items-center gap-2 rounded-lg text-sm transition",
        deep ? "px-2 py-1.5 text-[12px]" : nested ? "px-2.5 py-2 text-[13px]" : "px-3 py-2.5",
        !nested && !deep && active && "bg-sky-400/15 text-sky-50",
        (nested || deep) &&
          active &&
          "bg-white/10 text-white before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-[3px] before:rounded-full before:bg-teal-300",
        !active && "text-white/65 hover:bg-white/8 hover:text-white",
      )}
    >
      <Icon aria-hidden="true" className={cn("shrink-0 text-teal-200/80", deep ? "size-3.5" : "size-4")} />
      {label}
    </Link>
  );
}
