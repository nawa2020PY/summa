"use client";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type FormTab = {
  id: string;
  label: string;
};

export function RecordFormShell({
  badge: _badge,
  tabs,
  activeTab,
  onTabChange,
  tabExtras,
  onBack,
  onNew,
  onEdit,
  onCopy,
  onDelete,
  deleteDisabled,
  actions,
  children,
}: {
  /** @deprecated La cabecera de la ventana ya identifica el registro; no se muestra. */
  badge?: string;
  tabs?: FormTab[];
  activeTab?: string;
  onTabChange?: (id: string) => void;
  /** Contenido a la derecha de las pestañas (p. ej. JournalStatusChecks). */
  tabExtras?: React.ReactNode;
  onBack?: () => void;
  onNew?: () => void;
  onEdit?: () => void;
  onCopy?: () => void;
  onDelete?: () => void;
  deleteDisabled?: boolean;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  void _badge;
  const tabList = tabs?.length ? tabs : [{ id: "datos", label: "Datos" }];
  const current = activeTab || tabList[0].id;
  const showTabs = (tabs?.length ?? 0) > 0;

  return (
    <div className="flex h-full min-h-0 flex-col bg-[oklch(0.96_0.01_95)] text-foreground">
      <div className="border-b border-black/8 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {onBack && (
            <Button
              type="button"
              onClick={onBack}
              className="bg-teal-700 text-white hover:bg-teal-600"
            >
              « Volver a la lista
            </Button>
          )}
          {onNew && (
            <Button
              type="button"
              onClick={onNew}
              className="bg-teal-700 text-white hover:bg-teal-600"
            >
              + Nuevo
            </Button>
          )}
          {onEdit && (
            <Button
              type="button"
              onClick={onEdit}
              className="bg-teal-700 text-white hover:bg-teal-600"
            >
              Editar
            </Button>
          )}
          {onDelete && (
            <Button
              type="button"
              disabled={deleteDisabled}
              onClick={onDelete}
              className="bg-amber-500 text-white hover:bg-amber-400 disabled:opacity-40"
            >
              Eliminar
            </Button>
          )}
          {onCopy && (
            <DropdownMenu>
              <DropdownMenuTrigger render={<Button type="button" variant="outline" />}>Acciones</DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onClick={onCopy}>Copiar registro</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {actions}
        </div>

        {showTabs && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap gap-1">
              {tabList.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange?.(tab.id)}
                  className={cn(
                    "rounded-t-md px-3 py-1.5 text-sm font-medium",
                    current === tab.id
                      ? "bg-[oklch(0.55_0.1_230)] text-white"
                      : "bg-[oklch(0.92_0.01_95)] text-black/55 hover:bg-[oklch(0.9_0.01_95)]",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            {tabExtras ? (
              <div className="ml-auto flex flex-wrap items-center gap-4 pr-1">
                {tabExtras}
              </div>
            ) : null}
          </div>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-4">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-black/10 bg-white p-4 shadow-sm">
          {children}
        </div>
      </div>
    </div>
  );
}

export function FormFieldGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap content-start gap-x-4 gap-y-3">{children}</div>
  );
}

/** Caja de campo: etiqueta arriba + valor (lectura o control). */
export function FormField({
  label,
  children,
  width = "md",
}: {
  label: string;
  children: React.ReactNode;
  width?: "xs" | "sm" | "md" | "lg" | "xl" | "full";
}) {
  const w =
    width === "xs"
      ? "w-[7rem]"
      : width === "sm"
        ? "w-[10rem]"
        : width === "md"
          ? "w-[14rem]"
          : width === "lg"
            ? "w-[20rem]"
            : width === "xl"
              ? "w-[28rem]"
              : "w-full";

  return (
    <div className={cn("min-w-0", w)}>
      <div className="mb-1 text-xs font-semibold text-[oklch(0.35_0.03_250)]">{label}</div>
      <div className="min-h-9 rounded-md border border-black/10 bg-[oklch(0.96_0.005_95)] px-2.5 py-2 text-sm text-[oklch(0.25_0.02_250)]">
        {children}
      </div>
    </div>
  );
}
