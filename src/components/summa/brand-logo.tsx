import Image from "next/image";
import { cn } from "@/lib/utils";

export function BrandLogo({
  className,
  priority = false,
}: {
  className?: string;
  priority?: boolean;
}) {
  return (
    <Image
      src="/brand/summa-logo.png"
      alt="SUMMA — Cloud Accounting & Tax"
      width={2046}
      height={768}
      priority={priority}
      className={cn("h-auto w-auto", className)}
    />
  );
}
