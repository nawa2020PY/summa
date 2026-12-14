"use client";

import { useCallback, useEffect, useState } from "react";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useWindowManager } from "@/components/summa/window-manager";
import { RecordsChrome, RecordsSearch, RecordsTable, type ColumnDef } from "@/components/summa/records-list";
import { RecordFormShell } from "@/components/summa/record-form";
import { useConfirmDialog } from "@/components/summa/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ACCESS_GROUPS, ACCESS_LABELS, ACCESS_LEVELS, type AccessKey, type OperatorAccess,
} from "@/lib/operator-access";

type Company = { id: string; legalName: string; ruc: string; active: boolean };
type Operator = {
  id: string; name: string; email: string; active: boolean;
  access: OperatorAccess;
};
type Directory = { operators: Operator[]; companies: Company[] };

const columns: ColumnDef<Operator>[] = [
  { key: "name", header: "Nombre", cell: (operator) => operator.name, sortValue: (operator) => operator.name },
  { key: "email", header: "Correo", cell: (operator) => operator.email, sortValue: (operator) => operator.email },
  { key: "level", header: "Acceso", cell: (operator) => ACCESS_LABELS[operator.access.level] },
  { key: "companies", header: "Empresas", cell: ({ access }) => access.allCompanies ? "Todas" : access.companyIds.length },
  { key: "active", header: "Estado", cell: (operator) => operator.active ? "Activo" : "Inactivo" },
];

const initialAccess: OperatorAccess = { level: "RESTRICTED", allCompanies: false, companyIds: [], grants: {} };
const selectStyle = "h-9 w-full rounded-md border bg-white px-2 text-sm";

function OperatorForm({ initial, companies, onClose, onSaved }: {
  initial?: Operator;
  companies: Company[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [password, setPassword] = useState("");
  const [active, setActive] = useState(initial?.active ?? true);
  const [access, setAccess] = useState(initial?.access ?? initialAccess);
  const [tab, setTab] = useState("datos");
  const [selected, setSelected] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { confirm, dialog } = useConfirmDialog();

  const available = companies.filter((company) => access.allCompanies || access.companyIds.includes(company.id));
  const companyId = available.some((company) => company.id === selected) ? selected : available[0]?.id;
  const admin = access.level === "ADMIN";

  function setCompany(id: string, checked: boolean) {
    setAccess((previous) => ({
      ...previous, companyIds: checked ? [...previous.companyIds, id] : previous.companyIds.filter((item) => item !== id),
    }));
  }

  function setPermission(id: string, key: AccessKey, checked: boolean) {
    setAccess((previous) => {
      const keys = previous.grants[id] ?? [];
      return { ...previous, grants: { ...previous.grants, [id]: checked ? [...keys, key] : keys.filter((item) => item !== key) } };
    });
  }

  async function save() {
    if (initial?.active && !active && !await confirm(
      "Inactivar operador", "Se cerrarán sus sesiones abiertas y se conservarán sus permisos.",
    )) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/operators", {
        method: initial ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: initial?.id, name, email, password: password || undefined, active, access }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "No se pudo guardar el operador.");
      onSaved();
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "No se pudo guardar el operador.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <RecordFormShell onBack={saving ? undefined : onClose}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "empresas", label: "Empresas" },
        { id: "permisos", label: "Permisos" },
      ]}
      activeTab={tab} onTabChange={setTab}
      actions={<Button type="button" disabled={saving} onClick={() => void save()}>Guardar</Button>}
    >
      <fieldset disabled={saving} className="m-4 space-y-4 rounded-xl border bg-white p-4 text-sm">
        {tab === "datos" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Label className="grid gap-2">Nombre<Input value={name} onChange={(event) => setName(event.target.value)} /></Label>
            <Label className="grid gap-2">Correo<Input type="email" value={email} onChange={(event) => setEmail(event.target.value)} /></Label>
            <Label className="grid gap-2">
              {initial ? "Nueva contraseña (opcional)" : "Contraseña"}
              <Input type="password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} />
            </Label>
            <Label className="grid gap-2">
              Tipo de acceso
              <select className={selectStyle} value={access.level} onChange={(event) => setAccess((previous) => ({
                ...previous, level: event.target.value as OperatorAccess["level"],
              }))}>
                {ACCESS_LEVELS.map((level) => <option value={level} key={level}>{ACCESS_LABELS[level]}</option>)}
              </select>
            </Label>
            <Label><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} /> Operador activo</Label>
          </div>
        )}
        {tab === "empresas" && (admin ? <p>El administrador tiene acceso a todas las empresas de la suscripción.</p> : (
          <>
            <Label className="grid max-w-sm gap-2">
              Empresas asignadas
              <select className={selectStyle} value={access.allCompanies ? "all" : "selected"}
                onChange={(event) => setAccess((previous) => ({ ...previous, allCompanies: event.target.value === "all" }))}>
                <option value="selected">Empresas seleccionadas</option>
                <option value="all">Todas las empresas</option>
              </select>
            </Label>
            {!access.allCompanies && <div className="space-y-2">
              {companies.map((company) => <Label key={company.id}>
                <input type="checkbox" checked={access.companyIds.includes(company.id)}
                  onChange={(event) => setCompany(company.id, event.target.checked)} />
                {company.legalName} · {company.ruc}{company.active ? "" : " (Inactiva)"}
              </Label>)}
              {!companies.length && <p>No hay empresas para asignar.</p>}
            </div>}
          </>
        ))}
        {tab === "permisos" && access.level !== "RESTRICTED" && (
          <p>{admin ? "El administrador tiene los permisos del suscriptor." : "Acceso completo dentro de las empresas asignadas."}</p>
        )}
        {tab === "permisos" && access.level === "RESTRICTED" && (
          companyId ? <>
            <Label className="grid max-w-sm gap-2">
              Empresa
              <select className={selectStyle} value={companyId} onChange={(event) => setSelected(event.target.value)}>
                {available.map((company) => <option value={company.id} key={company.id}>{company.legalName}</option>)}
              </select>
            </Label>
            <div className="grid gap-4 sm:grid-cols-2">
              {ACCESS_GROUPS.map(({ label, options }) => (
                <fieldset key={label} className="space-y-2 rounded-md border p-3">
                  <legend className="px-1 font-semibold">{label}</legend>
                  {options.map(([key, option]) => <Label key={key}>
                    <input type="checkbox" checked={access.grants[companyId]?.includes(key) ?? false}
                      onChange={(event) => setPermission(companyId, key, event.target.checked)} />
                    {option}
                  </Label>)}
                </fieldset>
              ))}
            </div>
          </> : <p>Asigná empresas en la pestaña Empresas para configurar sus permisos.</p>
        )}
        {error && <p role="alert" className="text-red-700">{error}</p>}
      </fieldset>
      {dialog}
    </RecordFormShell>
  );
}

function OperatorsWorkspace() {
  const { openWindow, closeWindow } = useWindowManager();
  const [directory, setDirectory] = useState<Directory>();
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/operators", { signal });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "No se pudieron cargar los operadores.");
      if (signal?.aborted) return;
      setDirectory(body);
      setError("");
    } catch (failure) {
      if (!signal?.aborted) setError(failure instanceof Error ? failure.message : "No se pudieron cargar los operadores.");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => load(controller.signal));
    return () => controller.abort();
  }, [load]);

  function open(operator?: Operator) {
    if (!directory) return;
    const id = `operador-${operator?.id ?? "nuevo"}`;
    openWindow({
      id, title: operator?.name ?? "Nuevo operador", kind: "form",
      content: <OperatorForm initial={operator} companies={directory.companies}
        onClose={() => closeWindow(id)} onSaved={() => void load()} />,
    });
  }

  const query = search.trim().toLowerCase();
  const rows = (directory?.operators ?? []).filter((operator) =>
    `${operator.name} ${operator.email}`.toLowerCase().includes(query),
  );
  return (
    <RecordsChrome title="Operadores" newLabel="+ Nuevo" onNew={directory ? () => open() : undefined}
      toolbar={<RecordsSearch placeholder="Nombre o correo…" onSearch={setSearch} />}>
      {error && <p role="alert" className="p-3 text-sm text-red-700">{error}</p>}
      <RecordsTable columns={columns} rows={rows} onView={open} />
    </RecordsChrome>
  );
}

export default function OperatorsPage() {
  useLaunchModule(() => ({
    id: "operadores-list", title: "Operadores", kind: "list", content: <OperatorsWorkspace />,
  }));
  return null;
}
