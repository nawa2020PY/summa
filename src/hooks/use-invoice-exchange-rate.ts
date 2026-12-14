"use client";

import { useEffect, useRef } from "react";
import { showAppAlert } from "@/components/summa/app-alert";
import {
  invoiceExchangeSide,
  parseIsoDate,
  type ExchangeRateSide,
} from "@/lib/exchange-rate-lookup";

type Args = {
  companyId: string;
  currency: string;
  date: string;
  kind: "PURCHASE" | "SALE";
  readOnly: boolean;
  /** Si true, no sobrescribe la tasa guardada en el primer render. */
  keepInitialRate?: boolean;
  /** Si true, no consulta ni pisa la tasa (tasa guardada o editada por el usuario). */
  skipLookup?: boolean;
  setExchangeRate: (value: string) => void;
};

/**
 * Al elegir moneda ≠ PYG (o cambiar la fecha), carga la cotización:
 * compras → tasa venta; ventas → tasa compra.
 * Si no hay tasa ese día, usa la anterior inmediata.
 * Los avisos van en modal (no desplazan el campo Cambio).
 */
export function useInvoiceExchangeRate({
  companyId,
  currency,
  date,
  kind,
  readOnly,
  keepInitialRate,
  skipLookup = false,
  setExchangeRate,
}: Args) {
  const skipInitial = useRef(keepInitialRate);
  const lastAlert = useRef<string | null>(null);
  const side: ExchangeRateSide = invoiceExchangeSide(kind);

  useEffect(() => {
    if (readOnly || !companyId || skipLookup || !parseIsoDate(date)) return;

    if (currency === "PYG") {
      setExchangeRate("1");
      lastAlert.current = null;
      skipInitial.current = false;
      return;
    }

    // Nueva moneda/fecha: permitir otro aviso modal.
    lastAlert.current = null;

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

      const alertOnce = (message: string, title: string) => {
        const key = `${title}::${message}`;
        if (lastAlert.current === key) return;
        lastAlert.current = key;
        void showAppAlert(message, { title, tone: "info" });
      };

      if (!res.ok) {
        alertOnce(
          data.error || "No se pudo obtener la cotización.",
          "Cotización no encontrada",
        );
        return;
      }
      if (data.rate == null) {
        alertOnce(
          data.error || "Sin cotización para esta moneda/fecha.",
          "Cotización no encontrada",
        );
        return;
      }
      setExchangeRate(String(data.rate));
      if (data.fallback && data.asOfDate) {
        const [y, m, d] = String(data.asOfDate).split("-");
        alertOnce(
          `Sin tasa el ${date.split("-").reverse().join("/")}; se usó la del ${d}/${m}/${y}.`,
          "Cotización anterior",
        );
      } else {
        lastAlert.current = null;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [companyId, currency, date, side, readOnly, skipLookup, setExchangeRate]);
}
