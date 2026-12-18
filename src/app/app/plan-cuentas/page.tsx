"use client";

import { CurrencySelect } from "@/components/summa/currency-select";

import { useEffect, useState } from "react";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { AccountTreeView } from "@/components/summa/account-tree";
import {
  RecordsChrome,
  RecordsSearch,
  RecordsHint,
  RecordsTable,
  RecordsColumnsExport,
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
  onNewAccount,
  onCopyAccount,
  companyId,
  onChanged,
  onBack,
}: {
  account: Account;
  accounts: Account[];
  onOpenAccount: (row: Account) => void;
  onNewAccount: (parent?: Account) => void;
  onCopyAccount: (source: Account) => void;
  companyId: string;
  onChanged?: () => void;
  onBack?: () => void;
}) {
  const { closeWindow } = useWindowManager();
  const [account, setAccount] = useState(initial);
  const [name, setName] = useState(initial.name);
  const [tab, setTab] = useState("datos");
  const creating = !initial.id;
  const [editing, setEditing] = useState(creating);
  const [imputable, setImputable] = useState(initial.type === "IMPUTABLE");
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

  async function saveAccount() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(creating ? "/api/accounts" : `/api/accounts/${account.id}`, {
        method: creating ? "POST" : "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...(creating ? { companyId, code: account.code } : {}),
          name: name.trim(),
          ...(initial.type !== "FORMULADO" ? { imputable } : {}),
          requiresAuxiliary: imputable && requiresAuxiliary,
          originCurrency: imputable ? originCurrency || null : null,
          revalueBalance: imputable && revalueBalance,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar la cuenta.");
      onChanged?.();
      if (creating) {
        onBack?.();
        onOpenAccount(data.account);
      } else {
        setAccount(data.account);
        setEditing(false);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar la cuenta.");
    } finally { setSaving(false); }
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
        if (!creating) closeWindow(`cuenta-${account.id}`);
        onBack?.();
      }}
      onNew={!editing ? () => onNewAccount(account.type === "MAYORIZADOR" ? account : undefined) : undefined}
      onCopy={!editing && account.type !== "FORMULADO" ? () => onCopyAccount(account) : undefined}
      onEdit={!editing ? () => {
        setName(account.name);
        setRequiresAuxiliary(Boolean(account.requiresAuxiliary));
        setOriginCurrency(account.originCurrency ?? "");
        setRevalueBalance(Boolean(account.revalueBalance));
        setImputable(account.type === "IMPUTABLE");
        setEditing(true);
      } : undefined}
      actions={
        editing ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => creating ? onBack?.() : setEditing(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={saving}
              className="bg-teal-700 text-white hover:bg-teal-600"
              onClick={() => void saveAccount()}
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
                {creating ? <input className="w-full" value={account.code} onChange={(event) => setAccount({ ...account, code: event.target.value })} /> : account.code}
              </FormField>
              <FormField label="Nombre" width="xl">
                {editing ? (
                  <input aria-label="Nombre" className="w-full" maxLength={180} disabled={saving}
                    value={name} onChange={(event) => setName(event.target.value)} />
                ) : account.name}
              </FormField>
              <FormField label="Código padre" width="lg">
                {parent ? `${parent}${parentName ? ` - ${parentName}` : ""}` : "—"}
              </FormField>
              <FormField label="Tipo" width="md">
                {editing && account.type !== "FORMULADO" ? (imputable ? "IMPUTABLE" : "MAYORIZADOR") : account.type}
              </FormField>
              <FormField label="Imputable" width="xs">
                {editing && account.type !== "FORMULADO" ? (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={imputable} onChange={(event) => setImputable(event.target.checked)} /> Sí
                  </label>
                ) : account.type === "IMPUTABLE" ? "Sí" : "No"}
              </FormField>
              <FormField label="Requiere auxiliar (persona)" width="md">
                {editing ? (
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={requiresAuxiliary}
                      onChange={(e) => setRequiresAuxiliary(e.target.checked)}
                      disabled={!imputable}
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
                {editing && imputable ? (
                  <CurrencySelect aria-label="Moneda de origen" className="m-0 w-full" emptyLabel="Sin asignar" value={originCurrency}
                    onChange={(event) => {
                      const currency = event.target.value;
                      setOriginCurrency(currency);
                      if (currency.length !== 3 || currency === "PYG") setRevalueBalance(false);
                    }} />
                ) : account.originCurrency || "Sin asignar"}
              </FormField>
              <FormField label="Revaluar por saldo de cuenta" width="md">
                {editing ? (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={revalueBalance} disabled={!imputable || originCurrency.length !== 3 || originCurrency === "PYG"}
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
  const { openWindow, closeWindow } = useWindowManager();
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

  function reload() {
    if (!companyId) return;
    void fetch(`/api/accounts?companyId=${companyId}`).then((res) => res.json()).then((data) => setAccounts(data.accounts || []));
  }

  function openNew(parent?: Account, source?: Account) {
    if (!companyId) return;
    const id = source ? `cuenta-copia-${source.id}` : "cuenta-nueva";
    const parentCode = source ? resolveParentCode(source) : parent?.code;
    const draft: Account = {
      ...(source ?? { name: "", type: "IMPUTABLE" }),
      id: "", code: parentCode ? `${parentCode}.` : "", parentCode: null,
    };
    openWindow({
      id, title: source ? `Copiar cuenta · ${source.code}` : parent ? `Nueva subcuenta de ${parent.code}` : "Nueva subcuenta", kind: "form",
      content: <AccountFormView account={draft}
        companyId={companyId} accounts={accounts} onOpenAccount={openAccount} onNewAccount={openNew}
        onCopyAccount={(account) => openNew(undefined, account)}
        onBack={() => closeWindow(id)} onChanged={reload} />,
    });
  }

  function openAccount(row: Account) {
    if (!companyId) return;
    openWindow({
      id: `cuenta-${row.id}`,
      title: `Plan de cuentas - ${row.code}`,
      kind: "form",
      content: (
        <AccountFormView
          account={row}
          accounts={accounts}
          onOpenAccount={openAccount}
          companyId={companyId}
          onNewAccount={openNew}
          onCopyAccount={(account) => openNew(undefined, account)}
          onChanged={reload}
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
      onNew={() => openNew()}
      paginated={view === "general"}
    >
      <RecordsHint>
        RG 49/14 · {accounts.length} cuentas. Las subcuentas se crean debajo de una cuenta mayorizadora.
      </RecordsHint>

      {view === "general" ? (
        <RecordsTable
          columns={columns}
          rows={visible}
          onView={openAccount}
          canDelete={() => false}
        />
      ) : (
        <>
          <RecordsColumnsExport columns={columns} rows={visible} />
          <AccountTreeView
            accounts={treeAccounts}
            onSelect={(row) => openAccount(row as Account)}
          />
        </>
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
