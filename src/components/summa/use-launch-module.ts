"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  useWindowManager,
  type SummaWindow,
} from "@/components/summa/window-manager";

type WindowSpec = Omit<SummaWindow, "minimized" | "maximized">;

/**
 * Abre la ventana del módulo y deja la URL en Inicio (`/app`).
 * Así, al cerrar o minimizar, se ve la página principal y no la tarjeta «Módulo».
 */
export function useLaunchModule(build: () => WindowSpec, ready = true) {
  const { openWindow } = useWindowManager();
  const router = useRouter();
  const buildRef = useRef(build);
  buildRef.current = build;

  useEffect(() => {
    if (!ready) return;
    openWindow(buildRef.current());
    router.replace("/app");
  }, [openWindow, router, ready]);
}
