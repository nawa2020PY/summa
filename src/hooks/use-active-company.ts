"use client";

import { useCallback, useEffect, useState } from "react";

export type CompanyRow = {
  id: string;
  legalName: string;
  tradeName: string | null;
  ruc: string;
  address?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  activity: string | null;
  active?: boolean;
  _count?: { accounts: number; journals: number };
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
    setCompanyId((prev) => {
      if (prev && data.companies.some((c: CompanyRow) => c.id === prev)) return prev;
      return data.companies[0]?.id ?? null;
    });
    setLoading(false);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const selectCompany = useCallback(async (id: string) => {
    setCompanyId(id);
    await fetch("/api/companies/active", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId: id }),
    });
  }, []);

  return { companies, companyId, setCompanyId: selectCompany, loading, error, reload };
}
