"use client";

import { useEffect, useState } from "react";
import { ModuleBackdrop } from "@/components/summa/module-backdrop";
import {
  FilterInput,
  RecordsChrome,
  RecordsTable,
  type ColumnDef,
} from "@/components/summa/records-list";
import { useWindowManager } from "@/components/summa/window-manager";
import { useActiveCompany } from "@/hooks/use-active-company";

type Account = { id: string; code: string; name: string; type: string };

const columns: ColumnDef<Account>[] = [
  {
    key: "code",
    header: "Código",
    cell: (a) => <span className="font-mono text-xs">{a.code}</span>,
    sortValue: (a) => a.code,
    filterValue: (a) => a.code,
  },
  {
    key: "name",
    header: "Descripción",
    cell: (a) => a.name,
    sortValue: (a) => a.name,
    filterValue: (a) => a.name,
  },
  {
    key: "type",
    header: "Tipo",
    cell: (a) => a.type,
    sortValue: (a) => a.type,
    filterValue: (a) => a.type,
  },
];

function PlanWorkspace() {
  const { companyId, companies, loading } = useActiveCompany();
  const { openWindow } = useWindowManager();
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
  const visible = accounts.filter(
    (a) => !q || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q),
  );
  const name = companies.find((c) => c.id === companyId)?.legalName;

  if (loading || busy) {
    return <div className="p-8 text-sm text-black/50">Cargando plan…</div>;
  }
  if (!companyId) {
    return <div className="p-8 text-sm text-black/50">Elegí una empresa primero.</div>;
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
      onNew={() =>
        openWindow({
          id: "cuenta-nueva",
          title: "Nueva cuenta",
          kind: "form",
          content: (
            <div className="p-6 text-sm text-black/55">
              Alta manual de cuentas se habilitará en el próximo avance. El plan RG 49/14
              ya se importa al crear la empresa.
            </div>
          ),
        })
      }
    >
      <p className="mb-3 text-sm text-black/50">
        RG 49/14 TODAS · {accounts.length} cuentas. Solo IMPUTABLE en asientos. Eliminar:
        solo cuentas maestras sin uso (próximo avance).
      </p>
      <RecordsTable
        columns={columns}
        rows={visible}
        onView={(row) =>
          openWindow({
            id: `cuenta-${row.id}`,
            title: `Cuenta ${row.code}`,
            kind: "form",
            content: (
              <div className="space-y-2 p-6 text-sm">
                <div>
                  <span className="text-black/45">Código</span> {row.code}
                </div>
                <div>
                  <span className="text-black/45">Descripción</span> {row.name}
                </div>
                <div>
                  <span className="text-black/45">Tipo</span> {row.type}
                </div>
              </div>
            ),
          })
        }
        canDelete={() => false}
      />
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

  return <ModuleBackdrop title="Plan de cuentas" />;
}
