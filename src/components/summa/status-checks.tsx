"use client";

import { cn } from "@/lib/utils";

/** Casilla de estado: verde con ✓ blanca solo cuando está marcado; texto neutro. */
export function StatusCheck({
  checked,
  label,
}: {
  checked: boolean;
  label: string;
}) {
  return (
    <span className="flex cursor-default items-center gap-1.5 text-sm text-black/70">
      <span
        aria-hidden
        className={cn(
          "inline-flex size-4 shrink-0 items-center justify-center rounded-[3px]",
          checked
            ? "bg-emerald-600 text-[11px] font-bold leading-none text-white shadow-sm"
            : "border border-black/25 bg-white",
        )}
      >
        {checked ? "✓" : null}
      </span>
      {label}
    </span>
  );
}

/**
 * Contabilizado / Anulado a la derecha de las pestañas.
 * Contabilizado: POSTED o VOID. Anulado: VOID.
 */
export function JournalStatusChecks({ status }: { status: string }) {
  const isContabilizado = status === "POSTED" || status === "VOID";
  const isAnulado = status === "VOID";
  return (
    <>
      <StatusCheck checked={isContabilizado} label="Contabilizado" />
      <StatusCheck checked={isAnulado} label="Anulado" />
    </>
  );
}
