"use client";

import { cn } from "@/lib/utils";

export function NestedModeTabs({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: Array<{ id: string; label: string }>;
}) {
  return (
    <div className="mb-3 flex shrink-0 gap-1 border-b border-black/10 pb-2">
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => onChange(opt.id)}
          className={cn(
            "rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors",
            value === opt.id
              ? "bg-teal-700 text-white"
              : "bg-black/[0.04] text-black/65 hover:bg-black/[0.07]",
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
