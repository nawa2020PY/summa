import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const options = [
  ["PYG", "GUARANÍ"],
  ["USD", "DÓLAR"],
  ["EUR", "EURO"],
  ["BRL", "REAL"],
  ["ARS", "PESO ARG."],
] as const;

type Props = Omit<ComponentProps<"select">, "children" | "value"> & {
  value: string;
  foreignOnly?: boolean;
  emptyLabel?: string;
};

export function CurrencySelect({ value, foreignOnly, emptyLabel, className, ...props }: Props) {
  const available = foreignOnly ? options.filter(([code]) => code !== "PYG") : options;
  return (
    <select
      {...props}
      value={value}
      className={cn("mt-1 h-8 w-32 rounded-md border border-black/10 bg-white px-2 py-0 text-sm", className)}
    >
      {emptyLabel && <option value="">{emptyLabel}</option>}
      {value && !available.some(([code]) => code === value) && <option value={value}>{value}</option>}
      {available.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
    </select>
  );
}
