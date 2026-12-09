"use client";

import { useEffect, useState } from "react";
import { ModuleBackdrop } from "@/components/summa/module-backdrop";
import { useWindowManager } from "@/components/summa/window-manager";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveCompany } from "@/hooks/use-active-company";

type Party = {
  id: string;
  kind: string;
  docType: string;
  document: string;
  name: string;
  address: string | null;
  phone: string | null;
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

function PartyFormView({
  party,
  onNew,
}: {
  party: Party;
  onNew: () => void;
}) {
  const { closeWindow } = useWindowManager();
  const [tab, setTab] = useState("datos");

  return (
    <RecordFormShell
      badge={`Persona - ${party.name}`}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "auditoria", label: "Auditoría" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      onBack={() => closeWindow(`persona-${party.id}`)}
      onNew={onNew}
      onEdit={() => undefined}
      onDelete={() => undefined}
      deleteDisabled
    >
      {tab === "datos" && (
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
      )}
      {tab === "auditoria" && (
        <p className="text-sm text-black/50">Historial de cambios: próximo avance.</p>
      )}
    </RecordFormShell>
  );
}

function PartyForm({
  companyId,
  onSaved,
}: {
  companyId: string;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    kind: "BOTH",
    document: "",
    name: "",
    address: "",
    phone: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await fetch("/api/parties", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId,
        kind: form.kind,
        docType: "RUC",
        document: form.document,
        name: form.name,
        address: form.address || undefined,
        phone: form.phone || undefined,
      }),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Error");
      return;
    }
    onSaved();
  }

  return (
    <form onSubmit={save} className="mx-auto max-w-lg space-y-4 p-6">
      <div>
        <Label>Tipo</Label>
        <select
          className="mt-1 w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm"
          value={form.kind}
          onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}
        >
          <option value="CUSTOMER">Cliente</option>
          <option value="SUPPLIER">Proveedor</option>
          <option value="BOTH">Cliente y proveedor</option>
        </select>
      </div>
      <div>
        <Label>RUC / documento</Label>
        <Input
          className="mt-1"
          value={form.document}
          onChange={(e) => setForm((f) => ({ ...f, document: e.target.value }))}
          required
        />
      </div>
      <div>
        <Label>Nombre</Label>
        <Input
          className="mt-1"
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          required
        />
      </div>
      <div>
        <Label>Dirección</Label>
        <Input
          className="mt-1"
          value={form.address}
          onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
        />
      </div>
      <div>
        <Label>Teléfono</Label>
        <Input
          className="mt-1"
          value={form.phone}
          onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
        />
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <Button type="submit" disabled={saving} className="bg-teal-700 text-white hover:bg-teal-600">
        {saving ? "Guardando…" : "Guardar persona"}
      </Button>
    </form>
  );
}

function PersonasWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [parties, setParties] = useState<Party[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!companyId) return;
    setBusy(true);
    const res = await fetch(`/api/parties?companyId=${companyId}`);
    const data = await res.json();
    setParties(data.parties || []);
    setBusy(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  function openForm() {
    if (!companyId) return;
    openWindow({
      id: "persona-nueva",
      title: "Nueva persona",
      kind: "form",
      content: (
        <PartyForm
          companyId={companyId}
          onSaved={() => {
            closeWindow("persona-nueva");
            void load();
          }}
        />
      ),
    });
  }

  function openView(party: Party) {
    openWindow({
      id: `persona-${party.id}`,
      title: `Persona - ${party.name}`,
      kind: "form",
      content: <PartyFormView party={party} onNew={openForm} />,
    });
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
        <FilterInput
          placeholder="Nombre o documento…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      }
    >
      <p className="mb-3 text-sm text-black/50">
        Clientes y proveedores de la empresa activa. Eliminar: solo sin movimientos
        (próximo avance).
      </p>
      <RecordsTable columns={columns} rows={visible} onView={openView} canDelete={() => false} />
    </RecordsChrome>
  );
}

export default function PersonasPage() {
  const { openWindow } = useWindowManager();

  useEffect(() => {
    openWindow({
      id: "personas-list",
      title: "Personas",
      kind: "list",
      content: <PersonasWorkspace />,
    });
  }, [openWindow]);

  return <ModuleBackdrop title="Personas" />;
}
