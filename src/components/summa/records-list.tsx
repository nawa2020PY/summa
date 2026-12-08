"use client";

import { useWindowManager } from "@/components/summa/window-manager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export function RecordsChrome({
  title,
  toolbar,
  children,
  onNew,
  newLabel = "Nuevo",
}: {
  title: string;
  toolbar?: React.ReactNode;
  children: React.ReactNode;
  onNew?: () => void;
  newLabel?: string;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-black/5 bg-white/80 px-4 py-3 backdrop-blur">
        <h2 className="mr-auto font-[family-name:var(--font-display)] text-xl text-[oklch(0.22_0.03_250)]">
          {title}
        </h2>
        {toolbar}
        {onNew && (
          <Button onClick={onNew} className="bg-teal-700 text-white hover:bg-teal-600">
            {newLabel}
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
    </div>
  );
}

export function DataTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: React.ReactNode[][];
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-black/8 bg-white shadow-sm">
      <table className="w-full text-left text-sm">
        <thead className="sticky top-0 bg-[oklch(0.94_0.02_210)] text-[oklch(0.35_0.03_250)]">
          <tr>
            {headers.map((h) => (
              <th key={h} className="px-3 py-2.5 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={headers.length} className="px-3 py-8 text-center text-black/40">
                Sin datos
              </td>
            </tr>
          ) : (
            rows.map((row, i) => (
              <tr
                key={i}
                className={cn(
                  "border-t border-black/5 transition hover:bg-teal-50/60",
                  i % 2 === 1 && "bg-black/[0.015]",
                )}
              >
                {row.map((cell, j) => (
                  <td key={j} className="px-3 py-2 align-middle text-[oklch(0.28_0.02_250)]">
                    {cell}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

export function useOpenList(id: string, title: string, content: React.ReactNode) {
  const { openWindow } = useWindowManager();
  return () => openWindow({ id, title, kind: "list", content });
}

export function FilterInput(props: React.ComponentProps<typeof Input>) {
  return (
    <Input
      {...props}
      className={cn(
        "h-9 max-w-xs border-black/10 bg-white text-[oklch(0.25_0.02_250)]",
        props.className,
      )}
    />
  );
}
