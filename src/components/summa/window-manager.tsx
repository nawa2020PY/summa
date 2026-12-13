"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Minus, Square, X } from "lucide-react";
import { cn } from "@/lib/utils";

/** Ancho mínimo / máximo (px) de ventanas de alta/edición (`kind: "form"`). */
export const FORM_WINDOW_MIN_WIDTH_PX = 720;
export const FORM_WINDOW_MAX_WIDTH_PX = 1120;
/** Altura estable de formularios (porcentaje del escritorio). */
export const FORM_WINDOW_HEIGHT = "84%";

/** Evento: al abrir listado o ventana → esconder menú del sistema. */
export const HIDE_SYSTEM_MENU_EVENT = "summa:hide-system-menu";

export type SummaWindow = {
  id: string;
  title: string;
  kind: "list" | "form" | "report";
  minimized: boolean;
  maximized: boolean;
  content: ReactNode;
  /** Alto opcional de una ventana de formulario. */
  height?: string;
};

type Ctx = {
  windows: SummaWindow[];
  openWindow: (w: Omit<SummaWindow, "minimized" | "maximized">) => void;
  closeWindow: (id: string) => void;
  minimizeWindow: (id: string) => void;
  restoreWindow: (id: string) => void;
  toggleMaximize: (id: string) => void;
  focusWindow: (id: string) => void;
};

const WindowCtx = createContext<Ctx | null>(null);

export function useWindowManager() {
  const ctx = useContext(WindowCtx);
  if (!ctx) throw new Error("useWindowManager outside provider");
  return ctx;
}

function defaultMaximized(kind: SummaWindow["kind"]) {
  // Listas siempre maximizadas; alta/edición y reportes en normal.
  return kind === "list";
}

function requestHideSystemMenu() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(HIDE_SYSTEM_MENU_EVENT));
}

export function WindowManagerProvider({ children }: { children: ReactNode }) {
  const [windows, setWindows] = useState<SummaWindow[]>([]);
  const [order, setOrder] = useState<string[]>([]);

  const focusWindow = useCallback((id: string) => {
    setOrder((prev) => [...prev.filter((x) => x !== id), id]);
  }, []);

  const openWindow = useCallback(
    (w: Omit<SummaWindow, "minimized" | "maximized">) => {
      const maximized = defaultMaximized(w.kind);
      setWindows((prev) => {
        const existing = prev.find((x) => x.id === w.id);
        if (existing) {
          return prev.map((x) =>
            x.id === w.id
              ? { ...x, ...w, minimized: false, maximized }
              : x,
          );
        }
        return [...prev, { ...w, minimized: false, maximized }];
      });
      focusWindow(w.id);
      // E2: al abrir listado o cualquier ventana, ocultar menú.
      requestHideSystemMenu();
    },
    [focusWindow],
  );

  const closeWindow = useCallback((id: string) => {
    setWindows((prev) => prev.filter((x) => x.id !== id));
    setOrder((prev) => prev.filter((x) => x !== id));
  }, []);

  const minimizeWindow = useCallback((id: string) => {
    setWindows((prev) =>
      prev.map((x) => (x.id === id ? { ...x, minimized: true } : x)),
    );
  }, []);

  const restoreWindow = useCallback(
    (id: string) => {
      setWindows((prev) =>
        prev.map((x) => {
          if (x.id !== id) return x;
          return {
            ...x,
            minimized: false,
            // E3/E4: listas → maximizadas; forms → normal (mismo tamaño vía CSS).
            maximized: defaultMaximized(x.kind),
          };
        }),
      );
      focusWindow(id);
    },
    [focusWindow],
  );

  const toggleMaximize = useCallback((id: string) => {
    setWindows((prev) =>
      prev.map((x) => {
        if (x.id !== id) return x;
        if (x.kind === "form") return { ...x, maximized: false };
        return { ...x, maximized: !x.maximized };
      }),
    );
  }, []);

  const value = useMemo(
    () => ({
      windows,
      openWindow,
      closeWindow,
      minimizeWindow,
      restoreWindow,
      toggleMaximize,
      focusWindow,
    }),
    [
      windows,
      openWindow,
      closeWindow,
      minimizeWindow,
      restoreWindow,
      toggleMaximize,
      focusWindow,
    ],
  );

  return <WindowCtx.Provider value={value}>{children}</WindowCtx.Provider>;
}

function formWindowStyle(z: number, height?: string): React.CSSProperties {
  // Centrada, altura estable; ancho acotado al contenido de formularios (min–max).
  return {
    zIndex: z,
    left: "50%",
    top: height ? "2%" : "4%",
    height: height || FORM_WINDOW_HEIGHT,
    width: `min(92vw, ${FORM_WINDOW_MAX_WIDTH_PX}px)`,
    minWidth: `min(92vw, ${FORM_WINDOW_MIN_WIDTH_PX}px)`,
    maxWidth: `min(92vw, ${FORM_WINDOW_MAX_WIDTH_PX}px)`,
  };
}

export function WindowLayer() {
  const { windows, focusWindow, minimizeWindow, toggleMaximize, closeWindow, restoreWindow } =
    useWindowManager();
  const visible = windows.filter((w) => !w.minimized);
  const docked = windows.filter((w) => w.minimized);

  const hasDock = docked.length > 0;

  return (
    <>
      <div
        className={cn(
          "pointer-events-none absolute inset-0 z-30 overflow-hidden",
          hasDock && "bottom-11",
        )}
      >
        {visible.map((w, idx) => {
          const z = 40 + idx;
          const isForm = w.kind === "form";
          const canMaximize = w.kind !== "form";
          return (
            <div
              key={w.id}
              className={cn(
                "pointer-events-auto absolute flex flex-col overflow-hidden border border-white/10 bg-[oklch(0.18_0.02_250)] shadow-2xl shadow-black/40",
                w.maximized
                  ? "inset-0 rounded-none"
                  : isForm
                    ? "-translate-x-1/2 rounded-xl"
                    : "left-[4%] top-[4%] h-[84%] w-[92%] rounded-xl",
              )}
              style={
                w.maximized
                  ? { zIndex: z }
                  : isForm
                    ? formWindowStyle(z, w.height)
                    : { zIndex: z }
              }
              onMouseDown={() => focusWindow(w.id)}
            >
              <div className="flex shrink-0 items-center gap-1 border-b border-white/10 bg-[oklch(0.22_0.03_250)] px-3 py-1.5">
                <div className="min-w-0 flex-1 truncate text-sm font-medium text-white/90">
                  {w.title}
                </div>
                <button
                  type="button"
                  className="rounded-md px-2 py-1 text-white/70 hover:bg-white/10"
                  onClick={() => minimizeWindow(w.id)}
                  aria-label="Minimizar"
                >
                  <Minus className="size-3.5" />
                </button>
                {canMaximize && (
                  <button
                    type="button"
                    className="rounded-md px-2 py-1 text-white/70 hover:bg-white/10"
                    onClick={() => toggleMaximize(w.id)}
                    aria-label={w.maximized ? "Restaurar" : "Maximizar"}
                  >
                    <Square className="size-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  className="rounded-md px-2 py-1 text-white/70 hover:bg-rose-500/30"
                  onClick={() => closeWindow(w.id)}
                  aria-label="Cerrar"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <div className="min-h-0 min-w-0 flex-1 overflow-hidden bg-[oklch(0.985_0.005_95)] text-[oklch(0.22_0.02_250)]">
                {w.content}
              </div>
            </div>
          );
        })}
      </div>
      {hasDock && (
        <div className="absolute bottom-0 left-0 right-0 z-40 flex h-11 gap-2 overflow-x-auto border-t border-white/10 bg-[oklch(0.16_0.02_250)]/95 px-3 py-1.5 backdrop-blur">
          {docked.map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => restoreWindow(w.id)}
              className="max-w-[220px] truncate rounded-t-lg bg-[oklch(0.28_0.04_250)] px-3 py-1.5 text-left text-xs text-white/90 hover:bg-[oklch(0.34_0.05_250)]"
            >
              {w.title}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
