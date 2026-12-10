"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import {
  INVOICE_NUMBER_MASK,
  formatInvoiceNumberTyping,
  normalizeInvoiceNumber,
} from "@/lib/purchases";
import { cn } from "@/lib/utils";

/**
 * Número de factura proveedor con máscara fija ___-___-_______ (3-3-7).
 * Al salir del campo completa ceros: 1-1-56 → 001-001-0000056.
 */
export function InvoiceNumberInput({
  value,
  onChange,
  disabled,
  className,
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  id?: string;
}) {
  const [focused, setFocused] = useState(false);
  const showMask = !value && !focused;

  return (
    <div className={cn("relative mt-1 w-44", className)}>
      {showMask && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 flex items-center px-3 font-mono text-[12px] tracking-wide text-black/35"
        >
          {INVOICE_NUMBER_MASK}
        </span>
      )}
      <Input
        id={id}
        className={cn(
          "w-full font-mono text-[12px] tracking-wide",
          showMask && "caret-black/80 text-transparent",
        )}
        disabled={disabled}
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        value={value}
        placeholder={focused ? INVOICE_NUMBER_MASK : ""}
        onFocus={() => setFocused(true)}
        onChange={(e) => onChange(formatInvoiceNumberTyping(e.target.value))}
        onBlur={() => {
          setFocused(false);
          const normalized = normalizeInvoiceNumber(value);
          if (normalized) onChange(normalized);
        }}
        aria-label="Número de factura"
      />
    </div>
  );
}
