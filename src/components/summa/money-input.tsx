"use client";

import { Input } from "@/components/ui/input";
import { formatMoneyTyping } from "@/lib/money";
import { cn } from "@/lib/utils";

/** Importe con separador de miles es-PY mientras se tipea. */
export function MoneyInput({
  value,
  onChange,
  disabled,
  className,
  allowNegative = false,
  placeholder = "0",
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  allowNegative?: boolean;
  placeholder?: string;
}) {
  return (
    <Input
      className={cn("text-right font-mono text-[12px]", className)}
      disabled={disabled}
      inputMode="decimal"
      autoComplete="off"
      placeholder={placeholder}
      value={value}
      onChange={(e) => {
        const raw = e.target.value;
        if (!allowNegative && raw.includes("-")) {
          onChange(formatMoneyTyping(raw.replace(/-/g, "")));
          return;
        }
        onChange(formatMoneyTyping(raw));
      }}
    />
  );
}
