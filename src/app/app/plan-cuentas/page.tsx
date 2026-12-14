"use client";

import { useEffect, useState } from "react";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { AccountTreeView } from "@/components/summa/account-tree";
import {
  RecordsChrome,
  RecordsSearch,
  RecordsHint,
  RecordsTable,
  type ColumnDef,
} from "@/components/summa/records-list";
import {
  FormField,
  FormFieldGrid,
  RecordFormShell,
} from "@/components/summa/record-form";
import { Button } from "@/components/ui/button";
import { useWindowManager } from "@/components/summa/window-manager";
import { useActiveCompany } from "@/hooks/use-active-company";
import {
  accountLevel,
  findAccountName,
  resolveParentCode,
} from "@/lib/account-tree";
import { cn } from "@/lib/utils";

type Account = {
  id: string;
  code: string;
  name: string;
  type: string;
  parentCode?: string | null;
  requiresAuxiliary?: boolean;
  originCurrency?: string | null;
  revalueBalance?: boolean;
};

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
  account: initial,
  accounts,
  onOpenAccount,
  onChanged,
  onBack,
}: {
  account: Account;
  accounts: Account[];
  onOpenAccount: (row: Account) => void;
  onChanged?: () => void;
  onBack?: () => void;
}) {
  const { closeWindow, openWindow } = useWindowManager();
  const [account, setAccount] = useState(initial);
  const [tab, setTab] = useState("datos");
  const [editing, setEditing] = useState(false);
  const [requiresAuxiliary, setRequiresAuxiliary] = useState(
    Boolean(initial.requiresAuxiliary),
  );
  const [saving, setSaving] = useState(false);
  const [originCurrency, setOriginCurrency] = useState(initial.originCurrency ?? "");
  const [revalueBalance, setRevalueBalance] = useState(Boolean(initial.revalueBalance));
  const [error, setError] = useState<string | null>(null);
  const parent = resolveParentCode(account);
  const parentName = findAccountName(accounts, parent);
  const level = Math.max(0, accountLevel(account.code) - 1);

  async function saveAuxFlag() {
    setSaving(true);
    setError(null);
    const res = await fetch(`/api/accounts/${account.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requiresAuxiliary, originCurrency: originCurrency || null, revalueBalance }),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "No se pudo guardar");
      return;
    }
    setAccount(data.account);
    setEditing(false);
    onChanged?.();
  }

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
      onEdit={() => {
        setRequiresAuxiliary(Boolean(account.requiresAuxiliary));
        setOriginCurrency(account.originCurrency ?? "");
        setRevalueBalance(Boolean(account.revalueBalance));
        setEditing(true);
      }}
      onDelete={() => undefined}
      deleteDisabled
      actions={
        editing ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setEditing(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={saving}
              className="bg-teal-700 text-white hover:bg-teal-600"
              onClick={() => void saveAuxFlag()}
            >
              Guardar
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {error && (
          <p className="mb-3 shrink-0 text-sm text-rose-600">{error}</p>
        )}
        {tab === "datos" && (
          <div className="overflow-auto">
            <FormFieldGrid>
              <FormField label="Código" width="sm">
                {account.code}
              </FormField>
              <FormField label="Nombre" width="xl">
                {account.name}
              </FormField>
              <FormField label="Código padre" width="lg">
                {parent ? `${parent}${parentName ? ` - ${parentName}` : ""}` : "—"}
              </FormField>
              <FormField label="Tipo" width="md">
                {account.type}
              </FormField>
              <FormField label="Imputable" width="xs">
                {account.type === "IMPUTABLE" ? "Sí" : "No"}
              </FormField>
              <FormField label="Requiere auxiliar (persona)" width="md">
                {editing ? (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={requiresAuxiliary}
                      onChange={(e) => setRequiresAuxiliary(e.target.checked)}
                      disabled={account.type !== "IMPUTABLE"}
                    />
                    Obligatorio en asientos
                  </label>
                ) : account.requiresAuxiliary ? (
                  "Sí"
                ) : (
                  "No"
                )}
              </FormField>
              <FormField label="Nivel" width="xs">
                {level}
              </FormField>
              <FormField label="Activo" width="xs">
                Sí
              </FormField>
              <FormField label="Moneda de origen" width="sm">
                {editing && account.type === "IMPUTABLE" ? (
                  <input className="w-full rounded border px-2 py-1" placeholder="USD" maxLength={3} value={originCurrency}
                    onChange={(event) => {
                      const currency = event.target.value.toUpperCase().replace(/[^A-Z]/g, "");
                      setOriginCurrency(currency);
                      if (currency.length !== 3 || currency === "PYG") setRevalueBalance(false);
                    }} />
                ) : account.originCurrency || "Sin asignar"}
              </FormField>
              <FormField label="Revaluar por saldo de cuenta" width="md">
                {editing ? (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={revalueBalance} disabled={account.type !== "IMPUTABLE" || originCurrency.length !== 3 || originCurrency === "PYG"}
                      onChange={(event) => setRevalueBalance(event.target.checked)} />
                    Habilitado para saldos fuera de facturas
                  </label>
                ) : account.revalueBalance ? "Sí" : "No"}
              </FormField>
            </FormFieldGrid>
          </div>
        )}
        {tab === "arbol" && (
          <AccountTreeView
            accounts={accounts}
            selectedCode={account.code}
            onSelect={(row) => onOpenAccount(row as Account)}
          />
        )}
        {tab === "auditoria" && (
          <p className="text-sm text-black/50">
            Historial de cambios: próximo avance.
          </p>
        )}
      </div>
    </RecordFormShell>
  );
}

function PlanWorkspace() {
  const { companyId, companies, loading } = useActiveCompany();
  const { openWindow } = useWindowManager();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [filter, setFilter] = useState("");
  const [view, setView] = useState<"general" | "arbol">("general");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!companyId) return;
    setBusy(true);
    void fetch(`/api/accounts?companyId=${companyId}`)
      .then((r) => r.json())
      .then((d) => setAccounts(d.accounts || []))
      .finally(() => setBusy(false));
  }, [companyId]);

  function openAccount(row: Account) {
    openWindow({
      id: `cuenta-${row.id}`,
      title: `Plan de cuentas - ${row.code}`,
      kind: "form",
      content: (
        <AccountFormView
          account={row}
          accounts={accounts}
          onOpenAccount={openAccount}
          onChanged={() => {
            if (!companyId) return;
            void fetch(`/api/accounts?companyId=${companyId}`)
              .then((r) => r.json())
              .then((d) => setAccounts(d.accounts || []));
          }}
        />
      ),
    });
  }

  const q = filter.toLowerCase();
  const visible = accounts.filter(
    (a) => !q || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q),
  );
  const treeAccounts = q
    ? accounts.filter((a) => {
        if (visible.some((v) => v.id === a.id)) return true;
        // Incluir ancestros de coincidencias para que el árbol tenga contexto
        return visible.some(
          (v) => v.code === a.code || v.code.startsWith(`${a.code}.`),
        );
      })
    : accounts;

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
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex overflow-hidden rounded-md border border-black/10 text-[12px]">
            <button
              type="button"
              className={cn(
                "px-3 py-1.5",
                view === "general"
                  ? "bg-[oklch(0.45_0.08_230)] text-white"
                  : "bg-white text-black/55 hover:bg-black/[0.03]",
              )}
              onClick={() => setView("general")}
            >
              General
            </button>
            <button
              type="button"
              className={cn(
                "px-3 py-1.5",
                view === "arbol"
                  ? "bg-[oklch(0.45_0.08_230)] text-white"
                  : "bg-white text-black/55 hover:bg-black/[0.03]",
              )}
              onClick={() => setView("arbol")}
            >
              Árbol
            </button>
          </div>
          <RecordsSearch
            placeholder="Código o descripción…"
            onSearch={setFilter}
          />
        </div>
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
      paginated={view === "general"}
    >
      <RecordsHint>
        RG 49/14 TODAS · {accounts.length} cuentas. Solo IMPUTABLE en asientos. Eliminar:
        solo cuentas maestras sin uso (próximo avance).
      </RecordsHint>

      {view === "general" ? (
        <RecordsTable
          columns={columns}
          rows={visible}
          onView={openAccount}
          canDelete={() => false}
        />
      ) : (
        <AccountTreeView
          accounts={treeAccounts}
          onSelect={(row) => openAccount(row as Account)}
        />
      )}
    </RecordsChrome>
  );
}

export default function PlanCuentasPage() {
  useLaunchModule(() => ({
    id: "plan-cuentas",
    title: "Plan de cuentas",
    kind: "list",
    content: <PlanWorkspace />,
  }));
  return null;
}
