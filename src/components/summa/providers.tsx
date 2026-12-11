"use client";

import type { ReactNode } from "react";
import { AppAlertProvider } from "@/components/summa/app-alert";

/** Providers cliente del shell SUMMA (alertas modales, etc.). */
export function AppProviders({ children }: { children: ReactNode }) {
  return <AppAlertProvider>{children}</AppAlertProvider>;
}
