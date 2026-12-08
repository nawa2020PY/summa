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

export type SummaWindow = {
  id: string;
  title: string;
  kind: "list" | "form" | "report";
  minimized: boolean;
  maximized: boolean;
  content: ReactNode;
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

export function WindowManagerProvider({ children }: { children: ReactNode }) {
  const [windows, setWindows] = useState<SummaWindow[]>([]);
  const [order, setOrder] = useState<string[]>([]);

  const focusWindow = useCallback((id: string) => {
    setOrder((prev) => [...prev.filter((x) => x !== id), id]);
  }, []);

  const openWindow = useCallback(
    (w: Omit<SummaWindow, "minimized" | "maximized">) => {
      setWindows((prev) => {
        const existing = prev.find((x) => x.id === w.id);
        if (existing) {
          return prev.map((x) =>
            x.id === w.id ? { ...x, ...w, minimized: false } : x,
          );
        }
        return [...prev, { ...w, minimized: false, maximized: true }];
      });
      focusWindow(w.id);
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
        prev.map((x) => (x.id === id ? { ...x, minimized: false } : x)),
      );
      focusWindow(id);
    },
    [focusWindow],
  );

  const toggleMaximize = useCallback((id: string) => {
    setWindows((prev) =>
      prev.map((x) => (x.id === id ? { ...x, maximized: !x.maximized } : x)),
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

export function WindowLayer() {
  const { windows, focusWindow, minimizeWindow, toggleMaximize, closeWindow, restoreWindow } =
    useWindowManager();
  const visible = windows.filter((w) => !w.minimized);
  const docked = windows.filter((w) => w.minimized);

  return (
    <>
      <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
        {visible.map((w, idx) => {
          const z = 40 + idx;
          return (
            <div
              key={w.id}
              className={cn(
                "pointer-events-auto absolute flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[oklch(0.18_0.02_250)] shadow-2xl shadow-black/40",
                w.maximized
                  ? "inset-3 bottom-14"
                  : "left-[6%] top-[6%] h-[72%] w-[88%]",
              )}
              style={{ zIndex: z }}
              onMouseDown={() => focusWindow(w.id)}
            >
              <div className="flex items-center gap-1 border-b border-white/10 bg-[oklch(0.22_0.03_250)] px-3 py-2">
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
                <button
                  type="button"
                  className="rounded-md px-2 py-1 text-white/70 hover:bg-white/10"
                  onClick={() => toggleMaximize(w.id)}
                  aria-label="Maximizar"
                >
                  <Square className="size-3.5" />
                </button>
                <button
                  type="button"
                  className="rounded-md px-2 py-1 text-white/70 hover:bg-rose-500/30"
                  onClick={() => closeWindow(w.id)}
                  aria-label="Cerrar"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto bg-[oklch(0.985_0.005_95)] text-[oklch(0.22_0.02_250)]">
                {w.content}
              </div>
            </div>
          );
        })}
      </div>
      {docked.length > 0 && (
        <div className="absolute bottom-0 left-0 right-0 z-40 flex gap-2 overflow-x-auto border-t border-white/10 bg-[oklch(0.16_0.02_250)]/95 px-3 py-2 backdrop-blur">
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
