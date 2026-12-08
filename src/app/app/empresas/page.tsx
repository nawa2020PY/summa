"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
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
import { useActiveCompany, type CompanyRow } from "@/hooks/use-active-company";
import {
  COMPANY_ACTIVITIES,
  DEFAULT_COMPANY_ACTIVITY,
  type CompanyActivity,
} from "@/lib/company-activities";

const columns: ColumnDef<CompanyRow>[] = [
  {
    key: "legalName",
    header: "Razón social",
    cell: (c) => c.legalName,
    sortValue: (c) => c.legalName,
    filterValue: (c) => c.legalName,
  },
  {
    key: "ruc",
    header: "RUC",
    cell: (c) => <span className="font-mono text-xs">{c.ruc}</span>,
    sortValue: (c) => c.ruc,
    filterValue: (c) => c.ruc,
  },
  {
    key: "activity",
    header: "Actividad",
    cell: (c) => c.activity || "—",
    sortValue: (c) => c.activity || "",
    filterValue: (c) => c.activity || "",
  },
  {
    key: "accounts",
    header: "Cuentas",
    cell: (c) => String(c._count?.accounts ?? 0),
    sortValue: (c) => c._count?.accounts ?? 0,
    filterValue: (c) => String(c._count?.accounts ?? 0),
  },
  {
    key: "journals",
    header: "Asientos",
    cell: (c) => String(c._count?.journals ?? 0),
    sortValue: (c) => c._count?.journals ?? 0,
    filterValue: (c) => String(c._count?.journals ?? 0),
  },
];

function CompanyFormView({
  company,
  onActivate,
  onNew,
}: {
  company: CompanyRow;
  onActivate: (id: string) => void;
  onNew: () => void;
}) {
  const { closeWindow } = useWindowManager();
  const [tab, setTab] = useState("datos");
  const journals = company._count?.journals ?? 0;
  const accounts = company._count?.accounts ?? 0;
  const canDelete = journals === 0;

  return (
    <RecordFormShell
      badge={`Empresa - ${company.legalName}`}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "resumen", label: "Resumen" },
        { id: "auditoria", label: "Auditoría" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      onBack={() => closeWindow(`empresa-${company.id}`)}
      onNew={onNew}
      onEdit={() => undefined}
      onDelete={() => undefined}
      deleteDisabled={!canDelete}
      actions={
        <Button
          type="button"
          onClick={() => void onActivate(company.id)}
          className="bg-teal-700 text-white hover:bg-teal-600"
        >
          Activar empresa
        </Button>
      }
    >
      {tab === "datos" && (
        <FormFieldGrid>
          <FormField label="Razón social" width="xl">
            {company.legalName}
          </FormField>
          <FormField label="Nombre comercial" width="lg">
            {company.tradeName || "—"}
          </FormField>
          <FormField label="RUC" width="sm">
            {company.ruc}
          </FormField>
          <FormField label="Actividad / régimen" width="md">
            {company.activity || "—"}
          </FormField>
          <FormField label="Dirección" width="xl">
            {company.address || "—"}
          </FormField>
          <FormField label="Ciudad" width="md">
            {company.city || "—"}
          </FormField>
          <FormField label="Teléfono" width="sm">
            {company.phone || "—"}
          </FormField>
          <FormField label="Correo" width="lg">
            {company.email || "—"}
          </FormField>
          <FormField label="Activo" width="xs">
            {company.active === false ? "No" : "Sí"}
          </FormField>
        </FormFieldGrid>
      )}
      {tab === "resumen" && (
        <FormFieldGrid>
          <FormField label="Cuentas del plan" width="sm">
            {accounts}
          </FormField>
          <FormField label="Asientos" width="sm">
            {journals}
          </FormField>
        </FormFieldGrid>
      )}
      {tab === "auditoria" && (
        <p className="text-sm text-black/50">
          Historial de cambios: próximo avance.
        </p>
      )}
    </RecordFormShell>
  );
}

function CompanyCreateForm({ onSaved }: { onSaved: () => void }) {
  const [form, setForm] = useState({
    legalName: "",
    tradeName: "",
    ruc: "",
    address: "",
    city: "Asunción",
    activity: DEFAULT_COMPANY_ACTIVITY as CompanyActivity,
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
              activity: e.target.value as CompanyActivity,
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

function EmpresasWorkspace() {
  const { companies, reload, setCompanyId, loading, error } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [filter, setFilter] = useState("");

  function openCreate() {
    openWindow({
      id: "empresa-nueva",
      title: "Nueva empresa",
      kind: "form",
      content: (
        <CompanyCreateForm
          onSaved={() => {
            closeWindow("empresa-nueva");
            void reload();
          }}
        />
      ),
    });
  }

  function openView(company: CompanyRow) {
    openWindow({
      id: `empresa-${company.id}`,
      title: `Empresa - ${company.legalName}`,
      kind: "form",
      content: (
        <CompanyFormView
          company={company}
          onActivate={setCompanyId}
          onNew={openCreate}
        />
      ),
    });
  }

  const q = filter.toLowerCase();
  const visible = companies.filter(
    (c) =>
      !q ||
      c.legalName.toLowerCase().includes(q) ||
      c.ruc.toLowerCase().includes(q) ||
      (c.activity || "").toLowerCase().includes(q),
  );

  if (loading) {
    return <div className="p-8 text-sm text-black/50">Cargando empresas…</div>;
  }

  return (
    <RecordsChrome
      title="Empresas"
      onNew={openCreate}
      newLabel="+ Nuevo"
      toolbar={
        <FilterInput
          placeholder="Razón social o RUC…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      }
    >
      {error && <p className="mb-3 text-sm text-rose-600">{error}</p>}
      <p className="mb-3 text-sm text-black/50">
        Solo el suscriptor gestiona empresas. Activá una desde la ficha o con
        Cambiar empresa. Eliminar: solo sin asientos (próximo avance).
      </p>
      <RecordsTable
        columns={columns}
        rows={visible}
        onView={openView}
        canDelete={(row) => (row._count?.journals ?? 0) === 0}
      />
    </RecordsChrome>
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
