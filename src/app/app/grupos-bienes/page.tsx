"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useWindowManager } from "@/components/summa/window-manager";
import {
  RecordsChrome,
  RecordsHint,
  RecordsSearch,
  RecordsTable,
  type ColumnDef,
} from "@/components/summa/records-list";
import { RecordFormShell } from "@/components/summa/record-form";
import {
  ACCOUNT_ONLY_IMPUTABLE_TOGGLE,
  RecordFinderModal,
} from "@/components/summa/record-finder-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveCompany } from "@/hooks/use-active-company";
import {
  emptyFiscalRules,
  type AssetGroupFiscalRuleInput,
} from "@/lib/asset-groups";
import {
  DEFAULT_FIXED_ASSETS_BRANCH_CODE,
  DEFAULT_FIXED_ASSETS_BRANCH_LABEL,
  filterFixedAssetAccounts,
  isAccumulatedDepreciationAccount,
  isUnderAccountBranch,
  resolveFixedAssetsBranchCode,
} from "@/lib/fixed-assets-branch";

type AccountOpt = {
  id: string;
  code: string;
  name: string;
  type?: string | null;
};

type GroupRow = {
  id: string;
  code: string;
  name: string;
  active: boolean;
  accountId: string | null;
  account: { id: string; code: string; name: string } | null;
  fiscalRules: AssetGroupFiscalRuleInput[];
};

function accountLabel(account: { code: string; name: string } | null | undefined) {
  if (!account) return "—";
  return `${account.code} · ${account.name}`;
}

const columns: ColumnDef<GroupRow>[] = [
  {
    key: "code",
    header: "Código",
    cell: (g) => <span className="font-mono text-[12px]">{g.code}</span>,
    sortValue: (g) => g.code,
    filterValue: (g) => g.code,
  },
  {
    key: "name",
    header: "Nombre",
    cell: (g) => g.name,
    sortValue: (g) => g.name,
    filterValue: (g) => g.name,
  },
  {
    key: "account",
    header: "Cuenta contable",
    cell: (g) => accountLabel(g.account),
    sortValue: (g) => accountLabel(g.account),
    filterValue: (g) => accountLabel(g.account),
  },
  {
    key: "active",
    header: "Activo",
    cell: (g) => (g.active ? "Sí" : "No"),
    sortValue: (g) => (g.active ? 1 : 0),
    filterValue: (g) => (g.active ? "Sí" : "No"),
  },
];

function mergeRules(
  stored: AssetGroupFiscalRuleInput[] | undefined,
): AssetGroupFiscalRuleInput[] {
  const base = emptyFiscalRules();
  const map = new Map((stored || []).map((r) => [r.activity, r]));
  return base.map((row) => {
    const found = map.get(row.activity);
    if (!found) return row;
    return {
      activity: row.activity,
      enabled: Boolean(found.enabled),
      usefulLifeYears: found.usefulLifeYears ?? null,
      residualPercent: found.residualPercent ?? null,
      norma: found.norma ?? null,
      validFrom: found.validFrom ?? null,
      validTo: found.validTo ?? null,
    };
  });
}

function GroupEditor({
  companyId,
  accounts,
  branchCode,
  initial,
  onSaved,
  onCancel,
}: {
  companyId: string;
  accounts: Array<{ id: string; code: string; name: string }>;
  branchCode: string;
  initial?: GroupRow | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const isExisting = Boolean(initial?.id);
  const [code, setCode] = useState(initial?.code || "");
  const [name, setName] = useState(initial?.name || "");
  const [active, setActive] = useState(initial?.active ?? true);
  const [accountId, setAccountId] = useState(initial?.accountId || "");
  const [rules, setRules] = useState(() => mergeRules(initial?.fiscalRules));
  const [accountFinder, setAccountFinder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const branchAccounts = useMemo(() => {
    const branch = resolveFixedAssetsBranchCode(branchCode);
    return accounts.filter(
      (a) =>
        isUnderAccountBranch(a.code, branch) &&
        !isAccumulatedDepreciationAccount(a),
    );
  }, [accounts, branchCode]);
  const assetAccounts = useMemo(
    () => filterFixedAssetAccounts(accounts, branchCode),
    [accounts, branchCode],
  );
  const selectedAccount =
    branchAccounts.find((a) => a.id === accountId) ||
    assetAccounts.find((a) => a.id === accountId) ||
    null;

  function patchRule(activity: string, patch: Partial<AssetGroupFiscalRuleInput>) {
    setRules((prev) =>
      prev.map((r) => (r.activity === activity ? { ...r, ...patch } : r)),
    );
  }

  async function save() {
    setSaving(true);
    setError(null);
    const payload = {
      companyId,
      code: code.trim().toLowerCase(),
      name: name.trim(),
      active,
      accountId: accountId || null,
      fiscalRules: rules.map((r) => ({
        activity: r.activity,
        enabled: r.enabled,
        usefulLifeYears: r.usefulLifeYears,
        residualPercent: r.residualPercent,
        norma: r.norma,
        validFrom: r.validFrom,
        validTo: r.validTo,
      })),
    };
    const res = await fetch(
      isExisting ? `/api/asset-groups/${initial!.id}` : "/api/asset-groups",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExisting
            ? {
                code: payload.code,
                name: payload.name,
                active: payload.active,
                accountId: payload.accountId,
                fiscalRules: payload.fiscalRules,
              }
            : payload,
        ),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "No se pudo guardar");
      return;
    }
    onSaved();
  }

  return (
    <>
      <RecordFormShell
        badge={
          isExisting
            ? `Grupo de bienes de uso - ${initial?.name || initial?.code}`
            : "Grupo de bienes de uso - nuevo"
        }
        onBack={onCancel}
        actions={
          <>
            <Button
              type="button"
              disabled={saving}
              className="bg-teal-700 text-white hover:bg-teal-600"
              onClick={() => void save()}
            >
              Guardar
            </Button>
            <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
              Cancelar
            </Button>
          </>
        }
      >
        <div className="min-h-0 flex-1 space-y-4 overflow-auto">
          {error && <p className="text-sm text-rose-600">{error}</p>}

          <div className="rounded-xl border border-black/10 bg-white p-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <Label>Código</Label>
                <Input
                  className="mt-1 w-44 font-mono text-[12px]"
                  value={code}
                  disabled={isExisting}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>
              <div>
                <Label>Nombre</Label>
                <Input
                  className="mt-1 w-72"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <label className="mb-1 flex items-center gap-2 text-sm font-medium text-[oklch(0.22_0.02_250)]">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                Activo
              </label>
            </div>

            <div className="mt-3 flex flex-wrap items-end gap-2">
              <div>
                <Label>Cuenta contable</Label>
                <select
                  className="mt-1 h-9 w-80 max-w-full rounded-lg border border-black/10 bg-white px-2 text-sm"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                >
                  <option value="">Sin cuenta asignada</option>
                  {assetAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} · {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                type="button"
                variant="outline"
                className="h-9 w-9 px-0"
                title="Buscar cuenta"
                onClick={() => setAccountFinder(true)}
              >
                <Search className="size-4" />
              </Button>
              <p className="mb-1 max-w-sm text-[11px] text-black/50">
                Solo imputables bajo {branchCode}
                {branchCode === DEFAULT_FIXED_ASSETS_BRANCH_CODE
                  ? ` (${DEFAULT_FIXED_ASSETS_BRANCH_LABEL})`
                  : ""}
                .
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-black/10 bg-white p-3">
            <h3 className="text-sm font-semibold text-[oklch(0.2_0.03_230)]">
              Regla fiscal por actividad
            </h3>
            <p className="mt-1 text-[12px] leading-snug text-[oklch(0.35_0.02_250)]">
              Norma, vigencia y valores documentan la regla. SUMMA propone vida útil y residual
              según la fecha de factura (o incorporación). «Vigente desde» es obligatorio al
              habilitar; «Vigente hasta» vacío deja la regla sin fin.
            </p>

            <div className="mt-3 space-y-2">
              {rules.map((rule) => (
                <div
                  key={rule.activity}
                  className="flex flex-wrap items-end gap-x-3 gap-y-2 rounded-lg border border-black/8 bg-[oklch(0.98_0.005_210)] px-2.5 py-2"
                >
                  <label className="mb-1 flex min-w-[11rem] items-center gap-2 text-[12px] font-semibold text-[oklch(0.2_0.02_250)]">
                    <input
                      type="checkbox"
                      checked={rule.enabled}
                      onChange={(e) =>
                        patchRule(rule.activity, { enabled: e.target.checked })
                      }
                    />
                    {rule.activity}
                  </label>
                  <div>
                    <Label className="text-[11px]">Vida útil (años)</Label>
                    <Input
                      className="mt-0.5 h-8 w-20"
                      type="number"
                      min={0}
                      disabled={!rule.enabled}
                      value={rule.usefulLifeYears ?? ""}
                      onChange={(e) =>
                        patchRule(rule.activity, {
                          usefulLifeYears:
                            e.target.value === "" ? null : Number(e.target.value),
                        })
                      }
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">Valor residual fiscal (%)</Label>
                    <Input
                      className="mt-0.5 h-8 w-24"
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      disabled={!rule.enabled}
                      value={rule.residualPercent ?? ""}
                      onChange={(e) =>
                        patchRule(rule.activity, {
                          residualPercent:
                            e.target.value === "" ? null : Number(e.target.value),
                        })
                      }
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">Norma</Label>
                    <Input
                      className="mt-0.5 h-8 w-44"
                      disabled={!rule.enabled}
                      placeholder="Decreto / resolución / art."
                      value={rule.norma || ""}
                      onChange={(e) =>
                        patchRule(rule.activity, { norma: e.target.value || null })
                      }
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">Vigente desde</Label>
                    <Input
                      className="mt-0.5 h-8 w-36"
                      type="date"
                      disabled={!rule.enabled}
                      value={rule.validFrom || ""}
                      onChange={(e) =>
                        patchRule(rule.activity, {
                          validFrom: e.target.value || null,
                        })
                      }
                    />
                  </div>
                  <div>
                    <Label className="text-[11px]">Vigente hasta</Label>
                    <Input
                      className="mt-0.5 h-8 w-36"
                      type="date"
                      disabled={!rule.enabled}
                      value={rule.validTo || ""}
                      onChange={(e) =>
                        patchRule(rule.activity, {
                          validTo: e.target.value || null,
                        })
                      }
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </RecordFormShell>

      <RecordFinderModal
        open={accountFinder}
        onOpenChange={setAccountFinder}
        title="Buscar cuenta contable"
        filterPlaceholder="Código o nombre…"
        rows={branchAccounts}
        getRowId={(a) => a.id}
        onlyImputableToggle={ACCOUNT_ONLY_IMPUTABLE_TOGGLE}
        columns={[
          { key: "code", header: "Código", value: (a) => a.code, sortValue: (a) => a.code },
          { key: "name", header: "Nombre", value: (a) => a.name, sortValue: (a) => a.name },
        ]}
        onSelect={(a) => setAccountId(a.id)}
      />
    </>
  );
}

function GruposBienesWorkspace() {
  const { companyId, companies, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const branchCode = resolveFixedAssetsBranchCode(
    companies.find((c) => c.id === companyId)?.fixedAssetsBranchCode,
  );

  async function load() {
    if (!companyId) return;
    setBusy(true);
    const [gRes, aRes] = await Promise.all([
      fetch(`/api/asset-groups?companyId=${companyId}`),
      fetch(`/api/accounts?companyId=${companyId}&reference=1`),
    ]);
    const gData = await gRes.json();
    const aData = await aRes.json();
    setGroups(gData.groups || []);
    setAccounts(
      (aData.accounts || []).map((a: AccountOpt) => ({
        id: a.id,
        code: a.code,
        name: String(a.name),
        type: a.type || null,
      })),
    );
    setBusy(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  function openNew() {
    if (!companyId) return;
    openWindow({
      id: "grupo-bien-nuevo",
      title: "Nuevo grupo de bienes",
      kind: "form",
      content: (
        <GroupEditor
          companyId={companyId}
          accounts={accounts}
          branchCode={branchCode}
          onCancel={() => closeWindow("grupo-bien-nuevo")}
          onSaved={() => {
            closeWindow("grupo-bien-nuevo");
            void load();
          }}
        />
      ),
    });
  }

  function openEdit(row: GroupRow) {
    openWindow({
      id: `grupo-bien-${row.id}`,
      title: `Grupo de bienes - ${row.name}`,
      kind: "form",
      content: (
        <GroupEditor
          companyId={companyId!}
          accounts={accounts}
          branchCode={branchCode}
          initial={row}
          onCancel={() => closeWindow(`grupo-bien-${row.id}`)}
          onSaved={() => {
            closeWindow(`grupo-bien-${row.id}`);
            void load();
          }}
        />
      ),
    });
  }

  const q = filter.toLowerCase();
  const visible = useMemo(
    () =>
      groups.filter(
        (g) =>
          !q ||
          g.code.toLowerCase().includes(q) ||
          g.name.toLowerCase().includes(q) ||
          accountLabel(g.account).toLowerCase().includes(q),
      ),
    [groups, q],
  );

  if (loading || busy) {
    return <div className="p-8 text-sm font-medium text-[oklch(0.35_0.02_250)]">Cargando…</div>;
  }
  if (!companyId) {
    return (
      <div className="p-8 text-sm font-medium text-[oklch(0.35_0.02_250)]">
        Activá una empresa primero.
      </div>
    );
  }

  return (
    <RecordsChrome title="Grupos de bienes de uso" onNew={openNew} newLabel="+ Nuevo" toolbar={
      <RecordsSearch placeholder="Buscar grupos…" onSearch={setFilter} />
    }>
      <RecordsHint>
        Maestro de grupos de bienes de uso. La lista incluye la cuenta contable asignada. Las
        reglas fiscales (norma y vigencia) documentan vida útil y residual por actividad.
      </RecordsHint>
      <RecordsTable
        columns={columns}
        rows={visible}
        onView={openEdit}
        canDelete={() => true}
        onDelete={(row) => {
          void (async () => {
            if (!window.confirm(`¿Eliminar el grupo «${row.name}»?`)) return;
            const res = await fetch(`/api/asset-groups/${row.id}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok) {
              window.alert(data.error || "No se pudo eliminar");
              return;
            }
            closeWindow(`grupo-bien-${row.id}`);
            void load();
          })();
        }}
      />
    </RecordsChrome>
  );
}

export default function GruposBienesPage() {
  useLaunchModule(() => ({
    id: "grupos-bienes-list",
    title: "Grupos de bienes de uso",
    kind: "list",
    content: <GruposBienesWorkspace />,
  }));
  return null;
}
