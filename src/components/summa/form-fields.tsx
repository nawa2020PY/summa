import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Anchos compactos según tipo de dato (directiva formularios SUMMA). */
export const fieldWidth = {
  date: "w-[11rem]",
  code: "w-[9rem]",
  ruc: "w-[12rem]",
  amount: "w-[10rem]",
  phone: "w-[11rem]",
  short: "w-[14rem]",
  name: "w-full max-w-md",
  description: "w-full max-w-xl",
} as const;

export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <Label className="text-sm text-black/65">{label}</Label>
      <div className="mt-1">{children}</div>
    </div>
  );
}

export function CompactInput({
  width = "short",
  className,
  ...props
}: React.ComponentProps<typeof Input> & { width?: keyof typeof fieldWidth }) {
  return <Input className={cn(fieldWidth[width], className)} {...props} />;
}
