"use client";

import { useEffect, useState } from "react";
import { useWindowManager } from "@/components/summa/window-manager";
import { DataTable, FilterInput, RecordsChrome } from "@/components/summa/records-list";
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

  const q = filter.toLowerCase();
  const rows = parties
    .filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.document.includes(filter),
    )
    .map((p) => [
      p.name,
      p.document,
      kindLabel[p.kind] || p.kind,
      p.phone || "—",
    ]);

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
      newLabel="Nueva persona"
      toolbar={
        <FilterInput
          placeholder="Nombre o documento…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      }
    >
      <DataTable headers={["Nombre", "Documento", "Tipo", "Teléfono"]} rows={rows} />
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

  return (
    <div className="flex h-full items-center justify-center p-8 text-white/45">
      Ventana de personas
    </div>
  );
}
