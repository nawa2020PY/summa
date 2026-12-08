"use client";

import { useEffect, useState } from "react";
import { ModuleBackdrop } from "@/components/summa/module-backdrop";
import {
  FilterInput,
  RecordsChrome,
  RecordsTable,
  type ColumnDef,
} from "@/components/summa/records-list";
import {
  FormField,
  FormFieldGrid,
  RecordFormShell,
} from "@/components/summa/record-form";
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

function AccountFormView({
  account,
  onBack,
}: {
  account: Account;
  onBack?: () => void;
}) {
  const { closeWindow, openWindow } = useWindowManager();
  const [tab, setTab] = useState("datos");

  return (
    <RecordFormShell
      badge={`Plan de cuentas - ${account.code}`}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "arbol", label: "Árbol" },
        { id: "auditoria", label: "Auditoría" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      onBack={() => {
        closeWindow(`cuenta-${account.id}`);
        onBack?.();
      }}
      onNew={() =>
        openWindow({
          id: "cuenta-nueva",
          title: "Nueva cuenta",
          kind: "form",
          content: (
            <div className="p-6 text-sm text-black/55">
              Alta manual de cuentas se habilitará en el próximo avance.
            </div>
          ),
        })
      }
      onEdit={() => undefined}
      onDelete={() => undefined}
      deleteDisabled
    >
      {tab === "datos" && (
        <FormFieldGrid>
          <FormField label="Código" width="sm">
            {account.code}
          </FormField>
          <FormField label="Nombre" width="xl">
            {account.name}
          </FormField>
          <FormField label="Tipo" width="md">
            {account.type}
          </FormField>
          <FormField label="Imputable" width="xs">
            {account.type === "IMPUTABLE" ? "Sí" : "No"}
          </FormField>
          <FormField label="Activo" width="xs">
            Sí
          </FormField>
        </FormFieldGrid>
      )}
      {tab === "arbol" && (
        <p className="text-sm text-black/50">
          Vista de árbol del plan: próximo avance.
        </p>
      )}
      {tab === "auditoria" && (
        <p className="text-sm text-black/50">
          Historial de cambios: próximo avance.
        </p>
      )}
    </RecordFormShell>
  );
}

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
            title: `Plan de cuentas - ${row.code}`,
            kind: "form",
            content: (
              <AccountFormView
                account={row}
                onBack={() => {
                  // la lista sigue abierta debajo
                }}
              />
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
