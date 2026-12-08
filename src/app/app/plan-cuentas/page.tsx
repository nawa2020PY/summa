"use client";

import { useEffect, useState } from "react";
import { useWindowManager } from "@/components/summa/window-manager";
import { DataTable, FilterInput, RecordsChrome } from "@/components/summa/records-list";
import { useActiveCompany } from "@/hooks/use-active-company";

type Account = { id: string; code: string; name: string; type: string };

function PlanWorkspace() {
  const { companyId, companies, loading } = useActiveCompany();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!companyId) return;
    setBusy(true);
    void fetch(`/api/accounts?companyId=${companyId}`)
      .then((r) => r.json())
      .then((d) => setAccounts(d.accounts || []))
      .finally(() => setBusy(false));
  }, [companyId]);

  const q = filter.toLowerCase();
  const rows = accounts
    .filter(
      (a) => !q || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q),
    )
    .slice(0, 500)
    .map((a) => [
      <span key="c" className="font-mono text-xs">
        {a.code}
      </span>,
      a.name,
      a.type,
    ]);

  const name = companies.find((c) => c.id === companyId)?.legalName;

  if (loading || busy) {
    return <div className="p-8 text-sm text-black/50">Cargando plan…</div>;
  }
  if (!companyId) {
    return <div className="p-8 text-sm text-black/50">Activá una empresa primero.</div>;
  }

  return (
    <RecordsChrome
      title={`Plan de cuentas · ${name || ""}`}
      toolbar={
        <FilterInput
          placeholder="Código o descripción…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      }
    >
      <p className="mb-3 text-sm text-black/50">
        RG 49/14 TODAS · {accounts.length} cuentas. Solo IMPUTABLE en asientos.
      </p>
      <DataTable headers={["Código", "Descripción", "Tipo"]} rows={rows} />
    </RecordsChrome>
  );
}

export default function PlanCuentasPage() {
  const { openWindow } = useWindowManager();

  useEffect(() => {
    openWindow({
      id: "plan-cuentas",
      title: "Plan de cuentas",
      kind: "list",
      content: <PlanWorkspace />,
    });
  }, [openWindow]);

  return (
    <div className="flex h-full items-center justify-center p-8 text-white/45">
      Ventana de plan de cuentas
    </div>
  );
}
