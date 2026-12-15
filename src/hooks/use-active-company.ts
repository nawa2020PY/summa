"use client";

import { useCallback, useEffect, useState } from "react";

export type CompanyRow = {
  id: string;
  legalName: string;
  tradeName: string | null;
  ruc: string;
  personType?: "NATURAL" | "LEGAL";
  address?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  activity: string | null;
  vatWithholder?: boolean;
  exporter?: boolean;
  groupName?: string;
  logoDataUrl?: string | null;
  representativeDocument?: string | null;
  representativeName?: string | null;
  accountantDocument?: string | null;
  accountantName?: string | null;
  auditorDocument?: string | null;
  auditorName?: string | null;
  /** URL DNIT de cotizaciones (opcional; vacío = default). */
  dnitCotizacionesUrl?: string | null;
  /** Rama del plan para activos fijos (ej. 01.02.04). */
  fixedAssetsBranchCode?: string | null;
  fixedAssetCodePrefix?: string;
  fixedAssetCodeDigits?: number;
  /** Cuenta de ganancia para N.C. de compras por descuento. */
  purchaseCreditDiscountAccountId?: string | null;
  purchaseCreditDiscountAccount?: { id: string; code: string; name: string } | null;
  /** Cuenta de pérdida para N.C. de ventas por descuento. */
  saleCreditDiscountAccountId?: string | null;
  saleCreditDiscountAccount?: { id: string; code: string; name: string } | null;
  active?: boolean;
  _count?: { accounts: number; journals: number };
  establishments?: Array<{
    id: string;
    number: string;
    description: string;
    activity: string | null;
    active: boolean;
    points: Array<{
      id: string;
      code: string;
      name: string;
      active: boolean;
    }>;
  }>;
  presetLines?: Array<{
    mode:
      | "SALE_CASH"
      | "SALE_CREDIT"
      | "PURCHASE_CASH"
      | "PURCHASE_CREDIT";
    role: string;
    family?: "MERCADERIA" | "GASTO" | "COMMON";
    accountId: string;
    locked: boolean;
    sortOrder: number;
    sampleDebit: string | number;
    sampleCredit: string | number;
    account: { id: string; code: string; name: string };
  }>;
};

export function useActiveCompany() {
  const [companies, setCompanies] = useState<CompanyRow[]>([]);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetch("/api/companies");
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "No se pudieron cargar empresas");
      setLoading(false);
      return;
    }
    setCompanies(data.companies);
    setCompanyId(data.activeCompanyId ?? data.companies[0]?.id ?? null);
    setLoading(false);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const selectCompany = useCallback(async (id: string) => {
    const response = await fetch("/api/companies/active", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId: id }),
    });
    if (response.ok) setCompanyId(id);
  }, []);

  return { companies, companyId, setCompanyId: selectCompany, loading, error, reload };
}
