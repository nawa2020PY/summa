import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Pantallas públicas: el body no scrollea, así que el desplazamiento vive acá. */
export function PublicPageShell({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-public-scroll=""
      className={cn(
        "h-dvh overflow-y-auto overscroll-contain bg-[oklch(0.14_0.02_250)] text-white",
        className,
      )}
    >
      <div className="flex min-h-full items-start justify-center px-4 py-6 sm:py-10">
        {children}
      </div>
    </div>
  );
}
