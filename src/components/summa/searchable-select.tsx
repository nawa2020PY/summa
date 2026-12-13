"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export type SearchableOption = {
  value: string;
  label: string;
  keywords?: string;
};

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "Seleccionar…",
  disabled,
  required,
  className,
  emptyLabel = "Sin resultados",
  allowEmpty = true,
}: {
  options: SearchableOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  emptyLabel?: string;
  allowEmpty?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options.slice(0, 80);
    return options
      .filter((o) => {
        const hay = `${o.label} ${o.keywords || ""}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 80);
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  return (
    <div ref={rootRef} className={cn("relative min-w-0", className)}>
      <button
        type="button"
        disabled={disabled}
        className={cn(
          "flex h-7 w-full items-center gap-1 rounded-md border border-black/10 bg-white px-2 text-left text-[11px] text-[oklch(0.28_0.02_250)]",
          disabled && "cursor-not-allowed border-black/10 bg-black/[0.04] opacity-100",
        )}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => !v);
          setQuery("");
        }}
      >
        <span className="min-w-0 flex-1 truncate text-[oklch(0.28_0.02_250)]">
          {selected?.label || placeholder}
        </span>
        <ChevronDown className="size-3 shrink-0 opacity-50" />
      </button>
      {required && !value && <input className="sr-only" required value="" readOnly tabIndex={-1} />}
      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1 overflow-hidden rounded-md border border-black/10 bg-white shadow-lg">
          <input
            autoFocus
            className="h-8 w-full border-b border-black/8 px-2 text-[11px] outline-none"
            placeholder="Buscar…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="max-h-48 overflow-auto">
            {allowEmpty && (
              <button
                type="button"
                className="block w-full px-2 py-1.5 text-left text-[11px] text-black/45 hover:bg-teal-50"
                onClick={() => {
                  onChange("");
                  setOpen(false);
                }}
              >
                — Vacío —
              </button>
            )}
            {filtered.length === 0 ? (
              <div className="px-2 py-2 text-[11px] text-black/40">{emptyLabel}</div>
            ) : (
              filtered.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  className={cn(
                    "block w-full px-2 py-1.5 text-left text-[11px] hover:bg-teal-50",
                    o.value === value && "bg-teal-50 font-medium",
                  )}
                  onClick={() => {
                    onChange(o.value);
                    setOpen(false);
                  }}
                >
                  {o.label}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
