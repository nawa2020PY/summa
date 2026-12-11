"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Redirige al módulo unificado. */
export default function Page() {
  const router = useRouter();
  useEffect(() => {
    router.replace("/app/rutinas/importar-documentos-marangatu");
  }, [router]);
  return null;
}
