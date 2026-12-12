import Link from "next/link";
import { cn } from "@/lib/utils";

export function BackHomeLink({ className }: { className?: string }) {
  return (
    <Link
      href="/"
      className={cn(
        "text-sm text-teal-200 underline underline-offset-2 hover:text-teal-100",
        className,
      )}
    >
      Volver a la página principal
    </Link>
  );
}
