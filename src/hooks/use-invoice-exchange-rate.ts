"use client";

import { useEffect, useRef, useState } from "react";
import {
  invoiceExchangeSide,
  type ExchangeRateSide,
} from "@/lib/exchange-rate-lookup";

type Args = {
  companyId: string;
  currency: string;
  date: string;
  kind: "PURCHASE" | "SALE";
  readOnly: boolean;
  /** Si true, no sobrescribe la tasa guardada en el primer render. */
  keepInitialRate: boolean;
  setExchangeRate: (value: string) => void;
};

/**
 * Al elegir moneda ≠ PYG (o cambiar la fecha), carga la cotización:
 * compras → tasa venta; ventas → tasa compra.
 * Si no hay tasa ese día, usa la anterior inmediata.
 */
export function useInvoiceExchangeRate({
  companyId,
  currency,
  date,
  kind,
  readOnly,
  keepInitialRate,
  setExchangeRate,
}: Args) {
  const [hint, setHint] = useState<string | null>(null);
  const skipInitial = useRef(keepInitialRate);
  const side: ExchangeRateSide = invoiceExchangeSide(kind);

  useEffect(() => {
    if (readOnly || !companyId) return;

    if (currency === "PYG") {
      setExchangeRate("1");
      setHint(null);
      skipInitial.current = false;
      return;
    }

    if (skipInitial.current) {
      skipInitial.current = false;
      return;
    }

    let cancelled = false;
    void (async () => {
      const qs = new URLSearchParams({
        companyId,
        currency,
        date,
        side,
      });
      const res = await fetch(`/api/exchange-rates/lookup?${qs}`);
      const data = await res.json().catch(() => ({}));
      if (cancelled) return;
      if (!res.ok) {
        setHint(data.error || "No se pudo obtener la cotización.");
        return;
      }
      if (data.rate == null) {
        setHint(data.error || "Sin cotización para esta moneda/fecha.");
        return;
      }
      setExchangeRate(String(data.rate));
      if (data.fallback && data.asOfDate) {
        const [y, m, d] = String(data.asOfDate).split("-");
        setHint(
          `Sin tasa el ${date.split("-").reverse().join("/")}; se usó la del ${d}/${m}/${y}.`,
        );
      } else {
        setHint(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    companyId,
    currency,
    date,
    side,
    readOnly,
    setExchangeRate,
  ]);

  return hint;
}
