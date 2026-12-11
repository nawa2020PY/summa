"use client";

import { Input } from "@/components/ui/input";
import { formatMoneyTyping } from "@/lib/money";
import { cn } from "@/lib/utils";

/** Importe con separador de miles es-PY (y coma decimal si `decimals` > 0). */
export function MoneyInput({
  value,
  onChange,
  disabled,
  className,
  allowNegative = false,
  decimals = 0,
  placeholder = "0",
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  allowNegative?: boolean;
  /** 0 = solo enteros (guaraníes). >0 permite decimales con coma. */
  decimals?: number;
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
          onChange(
            formatMoneyTyping(raw.replace(/-/g, ""), { decimals }),
          );
          return;
        }
        onChange(formatMoneyTyping(raw, { decimals }));
      }}
    />
  );
}
