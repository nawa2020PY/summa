"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";

const ALLOW_WITHOUT_COMPANY = new Set([
  "/app/seleccionar-empresa",
  "/app/empresas",
  "/app/operadores",
  "/app/mi-cuenta",
  "/app/cambiar-contrasena",
]);

export function CompanyGate({
  hasCompany,
  isSubscriber,
  children,
}: {
  hasCompany: boolean;
  isSubscriber: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (hasCompany) return;
    if (ALLOW_WITHOUT_COMPANY.has(pathname)) return;
    // Operador sin empresas: solo selección (vacía). Suscriptor puede ir a crear.
    if (!isSubscriber && pathname === "/app/empresas") {
      router.replace("/app/seleccionar-empresa");
      return;
    }
    router.replace("/app/seleccionar-empresa");
  }, [hasCompany, pathname, router, isSubscriber]);

  return <>{children}</>;
}
