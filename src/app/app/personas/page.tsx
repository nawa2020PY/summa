"use client";

import { useEffect, useMemo, useState } from "react";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useWindowManager } from "@/components/summa/window-manager";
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
import { PartyPresetGrid } from "@/components/summa/party-preset-grid";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveCompany } from "@/hooks/use-active-company";
import {
  presetsForMode,
  resolvePresetTemplates,
  type PartyPresetModeValue,
  type PartyPresetRoleValue,
  type ResolvedPresetLine,
} from "@/lib/party-presets";

type AccountOpt = { id: string; code: string; name: string };

type Party = {
  id: string;
  kind: string;
  docType: string;
  document: string;
  name: string;
  address: string | null;
  phone: string | null;
  presetLines?: Array<{
    mode: PartyPresetModeValue;
    role: PartyPresetRoleValue;
    accountId: string;
    locked: boolean;
    sortOrder: number;
    sampleDebit: string | number;
    sampleCredit: string | number;
    account: AccountOpt;
  }>;
};

const kindLabel: Record<string, string> = {
  CUSTOMER: "Cliente",
  SUPPLIER: "Proveedor",
  BOTH: "Ambos",
};

const columns: ColumnDef<Party>[] = [
  {
    key: "name",
    header: "Nombre",
    cell: (p) => p.name,
    sortValue: (p) => p.name,
    filterValue: (p) => p.name,
  },
  {
    key: "document",
    header: "Documento",
    cell: (p) => <span className="font-mono text-xs">{p.document}</span>,
    sortValue: (p) => p.document,
    filterValue: (p) => p.document,
  },
  {
    key: "kind",
    header: "Tipo",
    cell: (p) => kindLabel[p.kind] || p.kind,
    sortValue: (p) => kindLabel[p.kind] || p.kind,
    filterValue: (p) => kindLabel[p.kind] || p.kind,
  },
  {
    key: "phone",
    header: "Teléfono",
    cell: (p) => p.phone || "—",
    sortValue: (p) => p.phone || "",
    filterValue: (p) => p.phone || "",
  },
];

function partyPresetsToResolved(party: Party): ResolvedPresetLine[] {
  if (!party.presetLines?.length) return [];
  return party.presetLines.map((l) => ({
    mode: l.mode,
    role: l.role,
    label: l.role,
    accountId: l.accountId,
    account: l.account,
    locked: l.locked,
    sortOrder: l.sortOrder,
    sampleDebit: Number(l.sampleDebit) || 0,
    sampleCredit: Number(l.sampleCredit) || 0,
  }));
}

function presetsPayload(lines: ResolvedPresetLine[]) {
  return lines
    .filter((l) => l.accountId)
    .map((l) => ({
      mode: l.mode,
      role: l.role,
      accountId: l.accountId,
      locked: l.locked,
      sortOrder: l.sortOrder,
      sampleDebit: l.sampleDebit,
      sampleCredit: l.sampleCredit,
    }));
}

function PartyEditor({
  companyId,
  accounts,
  initial,
  onSaved,
  onCancel,
}: {
  companyId: string;
  accounts: AccountOpt[];
  initial?: Party | null;
  onSaved: (party: Party) => void;
  onCancel: () => void;
}) {
  const isExisting = Boolean(initial?.id);
  const [tab, setTab] = useState("encabezado");
  const [kind, setKind] = useState(initial?.kind || "BOTH");
  const [document, setDocument] = useState(initial?.document || "");
  const [name, setName] = useState(initial?.name || "");
  const [address, setAddress] = useState(initial?.address || "");
  const [phone, setPhone] = useState(initial?.phone || "");
  const [presets, setPresets] = useState<ResolvedPresetLine[]>(() => {
    if (initial?.presetLines?.length) return partyPresetsToResolved(initial);
    return resolvePresetTemplates(accounts);
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // P3: al elegir tipo (o al montar alta), proponer plantillas editables.
  useEffect(() => {
    if (isExisting) return;
    setPresets(resolvePresetTemplates(accounts));
  }, [kind, accounts, isExisting]);

  const cashLines = useMemo(
    () => presetsForMode(presets, "PURCHASE_CASH"),
    [presets],
  );
  const creditLines = useMemo(
    () => presetsForMode(presets, "PURCHASE_CREDIT"),
    [presets],
  );

  function changeAccount(
    mode: PartyPresetModeValue,
    role: PartyPresetRoleValue,
    accountId: string,
  ) {
    const acc = accounts.find((a) => a.id === accountId) || null;
    setPresets((prev) =>
      prev.map((l) =>
        l.mode === mode && l.role === role
          ? { ...l, accountId, account: acc }
          : l,
      ),
    );
  }

  async function save() {
    setSaving(true);
    setError(null);
    const payload = {
      kind,
      docType: "RUC",
      document,
      name,
      address: address || undefined,
      phone: phone || undefined,
      presets: presetsPayload(presets),
    };
    const res = await fetch(
      isExisting ? `/api/parties/${initial!.id}` : "/api/parties",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExisting ? payload : { companyId, ...payload },
        ),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "No se pudo guardar");
      return;
    }
    onSaved(data.party as Party);
  }

  return (
    <RecordFormShell
      badge={isExisting ? `Persona - ${initial?.name}` : "Nueva persona"}
      tabs={[
        { id: "encabezado", label: "Encabezado" },
        { id: "contado", label: "Asientos Compra - Contado" },
        { id: "credito", label: "Asientos Compra - Crédito" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={saving}
            className="bg-teal-700 text-white hover:bg-teal-600"
            onClick={() => void save()}
          >
            Guardar
          </Button>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {error && (
          <p className="mb-3 shrink-0 text-sm text-rose-600">{error}</p>
        )}

        {tab === "encabezado" && (
          <div className="space-y-4 overflow-auto">
            <div className="space-y-1">
              <div className="flex w-full flex-nowrap items-end gap-x-3">
                <div className="shrink-0">
                  <Label>Tipo</Label>
                  <select
                    className="mt-1 w-48 rounded-lg border border-black/10 bg-white px-3 py-2 text-sm"
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    <option value="CUSTOMER">Cliente</option>
                    <option value="SUPPLIER">Proveedor</option>
                    <option value="BOTH">Cliente y proveedor</option>
                  </select>
                </div>
                <div className="shrink-0">
                  <Label>RUC / documento</Label>
                  <Input
                    className="mt-1 w-40"
                    value={document}
                    onChange={(e) => setDocument(e.target.value)}
                    required
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <Label>Nombre</Label>
                  <Input
                    className="mt-1 w-full"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
              </div>
              <p className="text-[11px] text-black/45">
                Al elegir el tipo se proponen los asientos de compra Contado y
                Crédito (editables).
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 basis-[16rem]">
                <Label>Dirección</Label>
                <Input
                  className="mt-1 w-full"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>
              <div className="shrink-0">
                <Label>Teléfono</Label>
                <Input
                  className="mt-1 w-40"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
            </div>
          </div>
        )}

        {tab === "contado" && (
          <PartyPresetGrid
            title="Asientos Predefinidos para Compras al Contado"
            description="Configura las cuentas predefinidas para agilizar el proceso de carga de documentos."
            mode="PURCHASE_CASH"
            lines={cashLines}
            accounts={accounts}
            editable
            onChangeAccount={(role, accountId) =>
              changeAccount("PURCHASE_CASH", role, accountId)
            }
          />
        )}

        {tab === "credito" && (
          <PartyPresetGrid
            title="Asientos Predefinidos para Compras a Crédito"
            description="Configura las cuentas predefinidas para agilizar el proceso de carga de documentos."
            mode="PURCHASE_CREDIT"
            lines={creditLines}
            accounts={accounts}
            editable
            onChangeAccount={(role, accountId) =>
              changeAccount("PURCHASE_CREDIT", role, accountId)
            }
          />
        )}
      </div>
    </RecordFormShell>
  );
}

function PartyFormView({
  party: initial,
  accounts,
  companyId,
  onChanged,
  onNew,
}: {
  party: Party;
  accounts: AccountOpt[];
  companyId: string;
  onChanged: () => void;
  onNew: () => void;
}) {
  const { closeWindow } = useWindowManager();
  const [party, setParty] = useState(initial);
  const [tab, setTab] = useState("datos");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const presets = useMemo(() => partyPresetsToResolved(party), [party]);
  const cashLines = useMemo(
    () => presetsForMode(presets, "PURCHASE_CASH"),
    [presets],
  );
  const creditLines = useMemo(
    () => presetsForMode(presets, "PURCHASE_CREDIT"),
    [presets],
  );

  async function reload() {
    const res = await fetch(`/api/parties/${party.id}`);
    const data = await res.json();
    if (res.ok && data.party) setParty(data.party);
  }

  async function remove() {
    if (!window.confirm(`¿Eliminar a ${party.name}?`)) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/parties/${party.id}`, { method: "DELETE" });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "No se pudo eliminar");
      return;
    }
    closeWindow(`persona-${party.id}`);
    onChanged();
  }

  if (editing) {
    return (
      <PartyEditor
        companyId={companyId}
        accounts={accounts}
        initial={party}
        onCancel={() => {
          void reload().then(() => setEditing(false));
        }}
        onSaved={(saved) => {
          setParty(saved);
          setEditing(false);
          onChanged();
        }}
      />
    );
  }

  return (
    <RecordFormShell
      badge={`Persona - ${party.name}`}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "contado", label: "Asientos Compra - Contado" },
        { id: "credito", label: "Asientos Compra - Crédito" },
        { id: "auditoria", label: "Auditoría" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      onBack={() => closeWindow(`persona-${party.id}`)}
      onNew={onNew}
      onEdit={() => setEditing(true)}
      onDelete={() => void remove()}
      deleteDisabled={busy}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {error && (
          <p className="mb-3 shrink-0 text-sm text-rose-600">{error}</p>
        )}
        {tab === "datos" && (
          <div className="overflow-auto">
            <FormFieldGrid>
              <FormField label="Nombre" width="xl">
                {party.name}
              </FormField>
              <FormField label="Tipo" width="sm">
                {kindLabel[party.kind] || party.kind}
              </FormField>
              <FormField label="Tipo doc." width="xs">
                {party.docType}
              </FormField>
              <FormField label="Documento" width="sm">
                {party.document}
              </FormField>
              <FormField label="Dirección" width="xl">
                {party.address || "—"}
              </FormField>
              <FormField label="Teléfono" width="sm">
                {party.phone || "—"}
              </FormField>
            </FormFieldGrid>
          </div>
        )}
        {tab === "contado" && (
          <PartyPresetGrid
            title="Asientos Predefinidos para Compras al Contado"
            description="Configura las cuentas predefinidas para agilizar el proceso de carga de documentos."
            mode="PURCHASE_CASH"
            lines={cashLines}
            accounts={accounts}
            editable={false}
            onChangeAccount={() => undefined}
          />
        )}
        {tab === "credito" && (
          <PartyPresetGrid
            title="Asientos Predefinidos para Compras a Crédito"
            description="Configura las cuentas predefinidas para agilizar el proceso de carga de documentos."
            mode="PURCHASE_CREDIT"
            lines={creditLines}
            accounts={accounts}
            editable={false}
            onChangeAccount={() => undefined}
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

function PersonasWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [parties, setParties] = useState<Party[]>([]);
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!companyId) return;
    setBusy(true);
    const [pRes, aRes] = await Promise.all([
      fetch(`/api/parties?companyId=${companyId}`),
      fetch(`/api/accounts?companyId=${companyId}`),
    ]);
    const pData = await pRes.json();
    const aData = await aRes.json();
    setParties(pData.parties || []);
    setAccounts(aData.accounts || []);
    setBusy(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  function openView(party: Party) {
    if (!companyId) return;
    openWindow({
      id: `persona-${party.id}`,
      title: `Persona - ${party.name}`,
      kind: "form",
      content: (
        <PartyFormView
          party={party}
          accounts={accounts}
          companyId={companyId}
          onChanged={() => void load()}
          onNew={openForm}
        />
      ),
    });
  }

  function openForm() {
    if (!companyId) return;
    openWindow({
      id: "persona-nueva",
      title: "Nueva persona",
      kind: "form",
      content: (
        <PartyEditor
          companyId={companyId}
          accounts={accounts}
          onCancel={() => closeWindow("persona-nueva")}
          onSaved={(saved) => {
            closeWindow("persona-nueva");
            void load().then(() => openView(saved));
          }}
        />
      ),
    });
  }

  async function openViewFresh(party: Party) {
    const res = await fetch(`/api/parties/${party.id}`);
    const data = await res.json();
    openView(data.party || party);
  }

  const q = filter.toLowerCase();
  const visible = parties.filter(
    (p) =>
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.document.toLowerCase().includes(q),
  );

  if (loading || busy) {
    return <div className="p-8 text-sm text-black/50">Cargando personas…</div>;
  }
  if (!companyId) {
    return <div className="p-8 text-sm text-black/50">Activá una empresa primero.</div>;
  }

  return (
    <RecordsChrome
      title="Personas (clientes / proveedores)"
      onNew={openForm}
      newLabel="+ Nuevo"
      toolbar={
        <RecordsSearch
          placeholder="Nombre o documento…"
          onSearch={setFilter}
        />
      }
    >
      <RecordsHint>
        Incluye asientos propuestos de compra Contado/Crédito. Eliminar solo si no
        tiene movimientos.
      </RecordsHint>
      <RecordsTable
        columns={columns}
        rows={visible}
        onView={(p) => void openViewFresh(p)}
        canDelete={() => true}
        onDelete={(p) => {
          void (async () => {
            if (!window.confirm(`¿Eliminar a ${p.name}?`)) return;
            const res = await fetch(`/api/parties/${p.id}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok) {
              window.alert(data.error || "No se pudo eliminar");
              return;
            }
            closeWindow(`persona-${p.id}`);
            void load();
          })();
        }}
      />
    </RecordsChrome>
  );
}

export default function PersonasPage() {
  useLaunchModule(() => ({
    id: "personas-list",
    title: "Personas",
    kind: "list",
    content: <PersonasWorkspace />,
  }));
  return null;
}
