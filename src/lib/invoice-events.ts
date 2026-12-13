"use client";

import { useEffect, useRef } from "react";

/** Se emite cuando una operación (p. ej. una nota de crédito) cambia el saldo de facturas. */
export const INVOICES_CHANGED_EVENT = "summa:invoices-changed";

export function notifyInvoicesChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(INVOICES_CHANGED_EVENT));
}

export function useOnInvoicesChanged(callback: () => void) {
  const ref = useRef(callback);
  useEffect(() => {
    ref.current = callback;
  });
  useEffect(() => {
    const handler = () => ref.current();
    window.addEventListener(INVOICES_CHANGED_EVENT, handler);
    return () => window.removeEventListener(INVOICES_CHANGED_EVENT, handler);
  }, []);
}
