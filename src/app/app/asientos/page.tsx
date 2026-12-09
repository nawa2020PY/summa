"use client";

import { useEffect, useMemo, useState } from "react";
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
import { formatPyg } from "@/lib/money";
import { useActiveCompany } from "@/hooks/use-active-company";

type Account = { id: string; code: string; name: string };
type Journal = {
  id: string;
  number: number | null;
  date: string;
  memo: string | null;
  status: string;
  lines: {
    debit: string | number;
    credit: string | number;
    account: { code: string; name: string };
  }[];
};

type DraftLine = {
  accountId: string;
  memo: string;
  debit: string;
  credit: string;
};

function statusLabel(status: string) {
  if (status === "POSTED") return "Contabilizado";
  if (status === "DRAFT") return "Borrador";
  return status;
}

function journalDebit(j: Journal) {
  return j.lines.reduce((s, l) => s + Number(l.debit), 0);
}

const columns: ColumnDef<Journal>[] = [
  {
    key: "number",
    header: "Nº",
    cell: (j) => j.number ?? "—",
    sortValue: (j) => j.number ?? 0,
    filterValue: (j) => String(j.number ?? ""),
  },
  {
    key: "date",
    header: "Fecha",
    cell: (j) => new Date(j.date).toLocaleDateString("es-PY"),
    sortValue: (j) => j.date,
    filterValue: (j) => new Date(j.date).toLocaleDateString("es-PY"),
  },
  {
    key: "memo",
    header: "Concepto",
    cell: (j) => j.memo || "—",
    sortValue: (j) => j.memo || "",
    filterValue: (j) => j.memo || "",
  },
  {
    key: "status",
    header: "Estado",
    cell: (j) => statusLabel(j.status),
    sortValue: (j) => statusLabel(j.status),
    filterValue: (j) => statusLabel(j.status),
  },
  {
    key: "importe",
    header: "Importe",
    cell: (j) => formatPyg(journalDebit(j)),
    sortValue: (j) => journalDebit(j),
    filterValue: (j) => String(journalDebit(j)),
  },
];

function JournalForm({
  companyId,
  accounts,
  onSaved,
}: {
  companyId: string;
  accounts: Account[];
  onSaved: () => void;
}) {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [memo, setMemo] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([
    { accountId: "", memo: "", debit: "", credit: "" },
    { accountId: "", memo: "", debit: "", credit: "" },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const totals = useMemo(() => {
    const debit = lines.reduce((s, l) => s + Number(l.debit || 0), 0);
    const credit = lines.reduce((s, l) => s + Number(l.credit || 0), 0);
    return { debit, credit, balanced: Math.abs(debit - credit) < 0.01 };
  }, [lines]);

  function updateLine(i: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  async function save(post: boolean) {
    setSaving(true);
    setError(null);
    const res = await fetch("/api/journals", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId,
        date,
        memo,
        post,
        lines: lines
          .filter((l) => l.accountId && (Number(l.debit) > 0 || Number(l.credit) > 0))
          .map((l) => ({
            accountId: l.accountId,
            memo: l.memo || undefined,
            debit: Number(l.debit || 0),
            credit: Number(l.credit || 0),
          })),
      }),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "No se pudo guardar");
      return;
    }
    onSaved();
  }

  return (
    <div className="space-y-4 p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label>Fecha</Label>
          <Input type="date" className="mt-1" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <Label>Concepto</Label>
          <Input className="mt-1" value={memo} onChange={(e) => setMemo(e.target.value)} />
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-black/10">
        <table className="w-full text-[12px] leading-tight">
          <thead className="bg-[oklch(0.94_0.02_210)]">
            <tr>
              <th className="px-2 py-1.5 text-left font-medium">Cuenta</th>
              <th className="px-2 py-1.5 text-left font-medium">Detalle</th>
              <th className="px-2 py-1.5 text-right font-medium">Debe</th>
              <th className="px-2 py-1.5 text-right font-medium">Haber</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, i) => (
              <tr key={i} className="border-t border-black/5">
                <td className="px-2 py-1">
                  <select
                    className="w-full max-w-[280px] rounded-md border border-black/10 bg-white px-2 py-1 text-xs"
                    value={line.accountId}
                    onChange={(e) => updateLine(i, { accountId: e.target.value })}
                  >
                    <option value="">Seleccionar…</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} · {a.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-2 py-1">
                  <Input
                    className="h-7"
                    value={line.memo}
                    onChange={(e) => updateLine(i, { memo: e.target.value })}
                  />
                </td>
                <td className="px-2 py-1">
                  <Input
                    className="h-7 text-right"
                    inputMode="decimal"
                    value={line.debit}
                    onChange={(e) =>
                      updateLine(i, { debit: e.target.value, credit: e.target.value ? "" : line.credit })
                    }
                  />
                </td>
                <td className="px-2 py-1">
                  <Input
                    className="h-7 text-right"
                    inputMode="decimal"
                    value={line.credit}
                    onChange={(e) =>
                      updateLine(i, { credit: e.target.value, debit: e.target.value ? "" : line.debit })
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-black/10 bg-black/[0.02] font-medium">
              <td colSpan={2} className="px-2 py-1.5 text-right">
                Totales
              </td>
              <td className="px-2 py-1.5 text-right">{formatPyg(totals.debit)}</td>
              <td className="px-2 py-1.5 text-right">{formatPyg(totals.credit)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            setLines((prev) => [
              ...prev,
              { accountId: "", memo: "", debit: "", credit: "" },
            ])
          }
        >
          + Línea
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={saving}
          onClick={() => void save(false)}
        >
          Guardar borrador
        </Button>
        <Button
          type="button"
          disabled={saving || !totals.balanced}
          className="bg-teal-700 text-white hover:bg-teal-600"
          onClick={() => void save(true)}
        >
          Contabilizar
        </Button>
      </div>
      {!totals.balanced && (
        <p className="text-sm text-amber-700">El asiento debe cuadrar (Debe = Haber).</p>
      )}
      {error && <p className="text-sm text-rose-600">{error}</p>}
    </div>
  );
}

function JournalFormView({
  journal,
  onNew,
}: {
  journal: Journal;
  onNew: () => void;
}) {
  const { closeWindow } = useWindowManager();
  const [tab, setTab] = useState("datos");
  const isDraft = journal.status === "DRAFT";

  return (
    <RecordFormShell
      badge={`Asiento - ${journal.number ?? "borrador"}`}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "lineas", label: "Líneas" },
        { id: "auditoria", label: "Auditoría" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      onBack={() => closeWindow(`asiento-${journal.id}`)}
      onNew={onNew}
      onEdit={() => undefined}
      onDelete={() => undefined}
      deleteDisabled={!isDraft}
    >
      {tab === "datos" && (
        <FormFieldGrid>
          <FormField label="Número" width="xs">
            {journal.number ?? "—"}
          </FormField>
          <FormField label="Fecha" width="sm">
            {new Date(journal.date).toLocaleDateString("es-PY")}
          </FormField>
          <FormField label="Estado" width="sm">
            {statusLabel(journal.status)}
          </FormField>
          <FormField label="Concepto" width="xl">
            {journal.memo || "—"}
          </FormField>
          <FormField label="Importe" width="sm">
            {formatPyg(journalDebit(journal))}
          </FormField>
        </FormFieldGrid>
      )}
      {tab === "lineas" && (
        <div className="overflow-hidden rounded-xl border border-black/8">
          <table className="w-full text-left text-[12px] leading-tight">
            <thead className="bg-[oklch(0.94_0.02_210)]">
              <tr>
                <th className="px-2 py-1.5 font-medium">Cuenta</th>
                <th className="px-2 py-1.5 text-right font-medium">Debe</th>
                <th className="px-2 py-1.5 text-right font-medium">Haber</th>
              </tr>
            </thead>
            <tbody>
              {journal.lines.map((l, i) => (
                <tr key={i} className="border-t border-black/5">
                  <td className="px-2 py-1">
                    {l.account.code} · {l.account.name}
                  </td>
                  <td className="px-2 py-1 text-right">{formatPyg(Number(l.debit))}</td>
                  <td className="px-2 py-1 text-right">{formatPyg(Number(l.credit))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tab === "auditoria" && (
        <p className="text-sm text-black/50">Historial de cambios: próximo avance.</p>
      )}
    </RecordFormShell>
  );
}

function AsientosWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [journals, setJournals] = useState<Journal[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!companyId) return;
    setBusy(true);
    const [jRes, aRes] = await Promise.all([
      fetch(`/api/journals?companyId=${companyId}`),
      fetch(`/api/accounts?companyId=${companyId}&imputable=1`),
    ]);
    const jData = await jRes.json();
    const aData = await aRes.json();
    setJournals(jData.journals || []);
    setAccounts(aData.accounts || []);
    setBusy(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  function openNew() {
    if (!companyId) return;
    openWindow({
      id: "asiento-nuevo",
      title: "Nuevo asiento",
      kind: "form",
      content: (
        <JournalForm
          companyId={companyId}
          accounts={accounts}
          onSaved={() => {
            closeWindow("asiento-nuevo");
            void load();
          }}
        />
      ),
    });
  }

  function openView(j: Journal) {
    openWindow({
      id: `asiento-${j.id}`,
      title: `Asiento ${j.number ?? "borrador"}`,
      kind: "form",
      content: <JournalFormView journal={j} onNew={openNew} />,
    });
  }

  const q = filter.toLowerCase();
  const visible = journals.filter(
    (j) =>
      !q ||
      (j.memo || "").toLowerCase().includes(q) ||
      String(j.number || "").includes(filter),
  );

  if (loading || busy) {
    return <div className="p-8 text-sm text-black/50">Cargando asientos…</div>;
  }
  if (!companyId) {
    return <div className="p-8 text-sm text-black/50">Activá una empresa primero.</div>;
  }

  return (
    <RecordsChrome
      title="Asientos"
      onNew={openNew}
      newLabel="+ Nuevo"
      toolbar={
        <FilterInput
          placeholder="Nº o concepto…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      }
    >
      <p className="mb-3 text-sm text-black/50">
        Asientos de la empresa activa. Eliminar: solo borradores (próximo avance).
      </p>
      <RecordsTable
        columns={columns}
        rows={visible}
        onView={openView}
        canDelete={(row) => row.status === "DRAFT"}
      />
    </RecordsChrome>
  );
}

export default function AsientosPage() {
  const { openWindow } = useWindowManager();

  useEffect(() => {
    openWindow({
      id: "asientos-list",
      title: "Asientos",
      kind: "list",
      content: <AsientosWorkspace />,
    });
  }, [openWindow]);

  return <ModuleBackdrop title="Asientos" />;
}
