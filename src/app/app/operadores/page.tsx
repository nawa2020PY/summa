"use client";

import { useEffect, useState } from "react";
import { useWindowManager } from "@/components/summa/window-manager";
import { DataTable, RecordsChrome } from "@/components/summa/records-list";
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
  asientos: "Asientos",
  libros_iva: "Libros IVA",
};

function OperatorForm({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [permissions, setPermissions] = useState<Record<string, boolean>>({
    empresas: false,
    personas: true,
    plan_cuentas: true,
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

  const rows = operators.map((o) => [
    o.name,
    o.email,
    o.active ? "Activo" : "Inactivo",
    Object.entries(o.permissions || {})
      .filter(([, v]) => v)
      .map(([k]) => LABELS[k] || k)
      .join(", ") || "—",
  ]);

  if (busy) return <div className="p-8 text-sm text-black/50">Cargando…</div>;

  return (
    <RecordsChrome title="Operadores" onNew={openForm} newLabel="Nuevo operador">
      {error && <p className="mb-3 text-sm text-rose-600">{error}</p>}
      <DataTable headers={["Nombre", "Correo", "Estado", "Permisos"]} rows={rows} />
    </RecordsChrome>
  );
}

export default function OperadoresPage() {
  const { openWindow } = useWindowManager();

  useEffect(() => {
    openWindow({
      id: "operadores-list",
      title: "Operadores",
      kind: "list",
      content: <OperadoresWorkspace />,
    });
  }, [openWindow]);

  return (
    <div className="flex h-full flex-col justify-end p-8 pb-20">
      <div className="max-w-md rounded-2xl border border-white/10 bg-black/20 p-5 text-white/70 backdrop-blur-sm">
        <p className="text-xs uppercase tracking-[0.16em] text-teal-200/60">Módulo</p>
        <h2 className="mt-1 font-[family-name:var(--font-display)] text-2xl text-white/90">
          Operadores
        </h2>
      </div>
    </div>
  );
}
