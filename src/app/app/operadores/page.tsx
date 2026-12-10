"use client";

import { useEffect, useState } from "react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Operator = {
  id: string;
  name: string;
  email: string;
  active: boolean;
  permissions: Record<string, boolean> | null;
};

const LABELS: Record<string, string> = {
  empresas: "Empresas",
  personas: "Personas",
  plan_cuentas: "Plan de cuentas",
  cotizaciones: "Cotizaciones",
  grupos_bienes: "Grupos de bienes",
  coeficientes_revaluo: "Coeficiente de revalúo",
  bienes_uso: "Bienes de uso",
  timbrados: "Timbrados",
  asientos: "Asientos",
  libros_iva: "Libros IVA",
};

function permissionsText(permissions: Record<string, boolean> | null) {
  return (
    Object.entries(permissions || {})
      .filter(([, v]) => v)
      .map(([k]) => LABELS[k] || k)
      .join(", ") || "—"
  );
}

const columns: ColumnDef<Operator>[] = [
  {
    key: "name",
    header: "Nombre",
    cell: (o) => o.name,
    sortValue: (o) => o.name,
    filterValue: (o) => o.name,
  },
  {
    key: "email",
    header: "Correo",
    cell: (o) => o.email,
    sortValue: (o) => o.email,
    filterValue: (o) => o.email,
  },
  {
    key: "active",
    header: "Estado",
    cell: (o) => (o.active ? "Activo" : "Inactivo"),
    sortValue: (o) => (o.active ? "Activo" : "Inactivo"),
    filterValue: (o) => (o.active ? "Activo" : "Inactivo"),
  },
  {
    key: "permissions",
    header: "Permisos",
    cell: (o) => permissionsText(o.permissions),
    sortValue: (o) => permissionsText(o.permissions),
    filterValue: (o) => permissionsText(o.permissions),
  },
];

function OperatorFormView({
  operator,
  onNew,
}: {
  operator: Operator;
  onNew: () => void;
}) {
  const { closeWindow } = useWindowManager();
  const [tab, setTab] = useState("datos");

  return (
    <RecordFormShell
      badge={`Operador - ${operator.name}`}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "permisos", label: "Permisos" },
        { id: "auditoria", label: "Auditoría" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      onBack={() => closeWindow(`operador-${operator.id}`)}
      onNew={onNew}
      onEdit={() => undefined}
      onDelete={() => undefined}
      deleteDisabled
    >
      {tab === "datos" && (
        <FormFieldGrid>
          <FormField label="Nombre" width="lg">
            {operator.name}
          </FormField>
          <FormField label="Correo" width="lg">
            {operator.email}
          </FormField>
          <FormField label="Estado" width="sm">
            {operator.active ? "Activo" : "Inactivo"}
          </FormField>
        </FormFieldGrid>
      )}
      {tab === "permisos" && (
        <FormFieldGrid>
          {Object.keys(LABELS).map((key) => (
            <FormField key={key} label={LABELS[key]} width="sm">
              {operator.permissions?.[key] ? "Sí" : "No"}
            </FormField>
          ))}
        </FormFieldGrid>
      )}
      {tab === "auditoria" && (
        <p className="text-sm text-black/50">Historial de cambios: próximo avance.</p>
      )}
    </RecordFormShell>
  );
}

function OperatorForm({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [permissions, setPermissions] = useState<Record<string, boolean>>({
    empresas: false,
    personas: true,
    plan_cuentas: true,
    cotizaciones: true,
    grupos_bienes: true,
    coeficientes_revaluo: true,
    bienes_uso: true,
    timbrados: true,
    asientos: true,
    libros_iva: true,
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await fetch("/api/operators", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, email, password, permissions }),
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
      <p className="text-sm text-black/55">
        El operador entra con su correo y solo ve los módulos marcados.
      </p>
      <div>
        <Label>Nombre</Label>
        <Input className="mt-1" value={name} onChange={(e) => setName(e.target.value)} required />
      </div>
      <div>
        <Label>Correo</Label>
        <Input
          className="mt-1"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <div>
        <Label>Clave (mín. 10)</Label>
        <Input
          className="mt-1"
          type="password"
          minLength={10}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </div>
      <div className="space-y-2">
        <Label>Permisos</Label>
        {Object.keys(LABELS).map((key) => (
          <label key={key} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={Boolean(permissions[key])}
              onChange={(e) =>
                setPermissions((p) => ({ ...p, [key]: e.target.checked }))
              }
            />
            {LABELS[key]}
          </label>
        ))}
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <Button type="submit" disabled={saving} className="bg-teal-700 text-white hover:bg-teal-600">
        {saving ? "Guardando…" : "Crear operador"}
      </Button>
    </form>
  );
}

function OperadoresWorkspace() {
  const { openWindow, closeWindow } = useWindowManager();
  const [operators, setOperators] = useState<Operator[]>([]);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  async function load() {
    setBusy(true);
    const res = await fetch("/api/operators");
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "No se pudieron cargar operadores");
      return;
    }
    setError(null);
    setOperators(data.operators || []);
  }

  useEffect(() => {
    void load();
  }, []);

  function openForm() {
    openWindow({
      id: "operador-nuevo",
      title: "Nuevo operador",
      kind: "form",
      content: (
        <OperatorForm
          onSaved={() => {
            closeWindow("operador-nuevo");
            void load();
          }}
        />
      ),
    });
  }

  function openView(operator: Operator) {
    openWindow({
      id: `operador-${operator.id}`,
      title: `Operador - ${operator.name}`,
      kind: "form",
      content: <OperatorFormView operator={operator} onNew={openForm} />,
    });
  }

  const q = filter.toLowerCase();
  const visible = operators.filter(
    (o) =>
      !q ||
      o.name.toLowerCase().includes(q) ||
      o.email.toLowerCase().includes(q),
  );

  if (busy) return <div className="p-8 text-sm text-black/50">Cargando…</div>;

  return (
    <RecordsChrome
      title="Operadores"
      onNew={openForm}
      newLabel="+ Nuevo"
      toolbar={
        <RecordsSearch
          placeholder="Nombre o correo…"
          onSearch={setFilter}
        />
      }
    >
      {error && <p className="mb-3 text-sm text-rose-600">{error}</p>}
      <RecordsHint>
        Usuarios operadores de la suscripción. Solo el suscriptor gestiona este
        listado.
      </RecordsHint>
      <RecordsTable columns={columns} rows={visible} onView={openView} canDelete={() => false} />
    </RecordsChrome>
  );
}

export default function OperadoresPage() {
  useLaunchModule(() => ({
    id: "operadores-list",
    title: "Operadores",
    kind: "list",
    content: <OperadoresWorkspace />,
  }));
  return null;
}
