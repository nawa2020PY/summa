"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ModuleBackdrop } from "@/components/summa/module-backdrop";
import { useWindowManager } from "@/components/summa/window-manager";
import { DataTable, FilterInput, RecordsChrome } from "@/components/summa/records-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveCompany, type CompanyRow } from "@/hooks/use-active-company";
import {
  COMPANY_ACTIVITIES,
  DEFAULT_COMPANY_ACTIVITY,
} from "@/lib/company-activities";

function EmpresasWorkspace() {
  const { companies, reload, setCompanyId, loading, error } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [filter, setFilter] = useState("");

  function openForm() {
    openWindow({
      id: "empresa-nueva",
      title: "Nueva empresa",
      kind: "form",
      content: (
        <CompanyForm
          onSaved={() => {
            closeWindow("empresa-nueva");
            void reload();
          }}
        />
      ),
    });
  }

  const rows = companies
    .filter(
      (c) =>
        !filter ||
        c.legalName.toLowerCase().includes(filter.toLowerCase()) ||
        c.ruc.includes(filter),
    )
    .map((c: CompanyRow) => [
      <button
        key="name"
        type="button"
        className="text-left font-medium text-teal-800 hover:underline"
        onClick={() => void setCompanyId(c.id)}
      >
        {c.legalName}
      </button>,
      c.ruc,
      c.activity || "—",
      String(c._count?.accounts ?? 0),
      String(c._count?.journals ?? 0),
      <Button key="act" size="sm" variant="outline" onClick={() => void setCompanyId(c.id)}>
        Activar
      </Button>,
    ]);

  if (loading) {
    return <div className="p-8 text-sm text-black/50">Cargando empresas…</div>;
  }

  return (
    <RecordsChrome
      title="Empresas"
      onNew={openForm}
      newLabel="Nueva empresa"
      toolbar={
        <FilterInput
          placeholder="Buscar razón social o RUC…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      }
    >
      {error && <p className="mb-3 text-sm text-rose-600">{error}</p>}
      <DataTable
        headers={["Razón social", "RUC", "Actividad", "Cuentas", "Asientos", ""]}
        rows={rows}
      />
    </RecordsChrome>
  );
}

function CompanyForm({ onSaved }: { onSaved: () => void }) {
  const [form, setForm] = useState({
    legalName: "",
    tradeName: "",
    ruc: "",
    address: "",
    city: "Asunción",
    activity: DEFAULT_COMPANY_ACTIVITY,
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const res = await fetch("/api/companies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(form),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Error al crear");
      return;
    }
    onSaved();
  }

  return (
    <form onSubmit={save} className="mx-auto max-w-lg space-y-4 p-6">
      <p className="text-sm text-black/55">
        Al crear la empresa se importa el plan de cuentas RG 49/14 (TODAS). La
        actividad es un perfil fiscal y no cambia el plan importado.
      </p>
      {(
        [
          ["legalName", "Razón social"],
          ["tradeName", "Nombre comercial"],
          ["ruc", "RUC"],
          ["address", "Dirección"],
          ["city", "Ciudad"],
        ] as const
      ).map(([key, label]) => (
        <div key={key}>
          <Label htmlFor={`empresa-${key}`}>{label}</Label>
          <Input
            id={`empresa-${key}`}
            value={form[key]}
            onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
            required={key === "legalName" || key === "ruc"}
            className="mt-1"
          />
        </div>
      ))}
      <div>
        <Label htmlFor="empresa-activity">Actividad / régimen</Label>
        <select
          id="empresa-activity"
          value={form.activity}
          onChange={(e) =>
            setForm((f) => ({
              ...f,
              activity: e.target.value as typeof DEFAULT_COMPANY_ACTIVITY,
            }))
          }
          required
          className="mt-1 flex h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {COMPANY_ACTIVITIES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <Button type="submit" disabled={saving} className="bg-teal-700 text-white hover:bg-teal-600">
        {saving ? "Guardando…" : "Crear empresa"}
      </Button>
    </form>
  );
}

export default function EmpresasPage() {
  const { openWindow } = useWindowManager();
  const router = useRouter();

  useEffect(() => {
    void fetch("/api/account")
      .then((r) => r.json())
      .then((d) => {
        if (d.account?.kind === "OPERATOR") {
          router.replace("/app");
          return;
        }
        openWindow({
          id: "empresas-list",
          title: "Empresas",
          kind: "list",
          content: <EmpresasWorkspace />,
        });
      });
  }, [openWindow, router]);

  return <ModuleBackdrop title="Empresas" hint="Gestión de empresas · solo Suscriptor." />;
}
