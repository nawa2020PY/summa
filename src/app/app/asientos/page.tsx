"use client";

import { useEffect, useMemo, useState } from "react";
import { ModuleBackdrop } from "@/components/summa/module-backdrop";
import { useWindowManager } from "@/components/summa/window-manager";
import {
  RecordsChrome,
  RecordsSearch,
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
import {
  DEFAULT_JOURNAL_KIND,
  DEFAULT_JOURNAL_ORIGIN,
  JOURNAL_KINDS,
  journalKindLabel,
  journalOriginLabel,
  journalStatusLabel,
  type JournalKindValue,
} from "@/lib/journal-kinds";
import { useActiveCompany } from "@/hooks/use-active-company";
import { cn } from "@/lib/utils";

type Account = {
  id: string;
  code: string;
  name: string;
  requiresAuxiliary?: boolean;
};
type Party = {
  id: string;
  name: string;
  document: string;
  docType: string;
};
type JournalLine = {
  id?: string;
  accountId: string;
  partyId?: string | null;
  memo?: string | null;
  debit: string | number;
  credit: string | number;
  account: { id?: string; code: string; name: string; requiresAuxiliary?: boolean };
  party?: Party | null;
};
type Journal = {
  id: string;
  number: number | null;
  date: string;
  memo: string | null;
  kind?: string;
  origin?: string;
  status: string;
  partyId?: string | null;
  party?: Party | null;
  voucherId?: string | null;
  lines: JournalLine[];
};

type DraftLine = {
  accountId: string;
  partyId: string;
  memo: string;
  debit: string;
  credit: string;
};

function journalDebit(j: { lines: { debit: string | number }[] }) {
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
    key: "kind",
    header: "Tipo",
    cell: (j) => journalKindLabel(j.kind),
    sortValue: (j) => journalKindLabel(j.kind),
    filterValue: (j) => journalKindLabel(j.kind),
  },
  {
    key: "origin",
    header: "Origen",
    cell: (j) => journalOriginLabel(j.origin),
    sortValue: (j) => journalOriginLabel(j.origin),
    filterValue: (j) => journalOriginLabel(j.origin),
  },
  {
    key: "memo",
    header: "Detalle",
    cell: (j) => j.memo || "—",
    sortValue: (j) => j.memo || "",
    filterValue: (j) => j.memo || "",
  },
  {
    key: "status",
    header: "Estado",
    cell: (j) => journalStatusLabel(j.status),
    sortValue: (j) => journalStatusLabel(j.status),
    filterValue: (j) => journalStatusLabel(j.status),
  },
  {
    key: "importe",
    header: "Total",
    cell: (j) => formatPyg(journalDebit(j)),
    sortValue: (j) => journalDebit(j),
    filterValue: (j) => String(journalDebit(j)),
  },
];

function PartyPicker({
  parties,
  value,
  onChange,
  required,
  disabled,
}: {
  parties: Party[];
  value: string;
  onChange: (id: string) => void;
  required?: boolean;
  disabled?: boolean;
}) {
  const selected = parties.find((p) => p.id === value);
  return (
    <div className="flex min-w-[16rem] flex-wrap items-center gap-1">
      <Input
        className="h-7 w-28 font-mono text-[11px]"
        value={selected?.document || ""}
        readOnly
        placeholder="Documento"
        disabled={disabled}
      />
      <span className="rounded border border-black/10 bg-black/[0.03] px-1.5 py-1 text-[10px] text-black/50">
        {selected?.docType || "RUC"}
      </span>
      <select
        className="h-7 min-w-[10rem] flex-1 rounded-md border border-black/10 bg-white px-2 text-[11px]"
        value={value}
        disabled={disabled}
        required={required}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">— Persona —</option>
        {parties.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.document})
          </option>
        ))}
      </select>
    </div>
  );
}

function JournalEditor({
  companyId,
  accounts,
  parties,
  initial,
  onSaved,
  onCancel,
}: {
  companyId: string;
  accounts: Account[];
  parties: Party[];
  initial?: Journal | null;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const editing = Boolean(initial?.id);
  const [tab, setTab] = useState<"encabezado" | "cuentas">("encabezado");
  const [kind, setKind] = useState<JournalKindValue>(
    (initial?.kind as JournalKindValue) || DEFAULT_JOURNAL_KIND,
  );
  const origin = initial?.origin || DEFAULT_JOURNAL_ORIGIN;
  const [partyId, setPartyId] = useState(initial?.partyId || "");
  const [date, setDate] = useState(
    () =>
      (initial?.date ? new Date(initial.date).toISOString().slice(0, 10) : null) ||
      new Date().toISOString().slice(0, 10),
  );
  const [memo, setMemo] = useState(initial?.memo || "");
  const [lines, setLines] = useState<DraftLine[]>(() => {
    if (initial?.lines?.length) {
      return initial.lines.map((l) => ({
        accountId: l.accountId || l.account?.id || "",
        partyId: l.partyId || "",
        memo: l.memo || "",
        debit: String(Number(l.debit) || ""),
        credit: String(Number(l.credit) || ""),
      }));
    }
    return [
      { accountId: "", partyId: "", memo: "", debit: "", credit: "" },
      { accountId: "", partyId: "", memo: "", debit: "", credit: "" },
    ];
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const totals = useMemo(() => {
    const debit = lines.reduce((s, l) => s + Number(l.debit || 0), 0);
    const credit = lines.reduce((s, l) => s + Number(l.credit || 0), 0);
    return { debit, credit, balanced: Math.abs(debit - credit) < 0.01 };
  }, [lines]);

  const accountById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts],
  );

  function updateLine(i: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  function payloadLines() {
    return lines
      .filter((l) => l.accountId && (Number(l.debit) > 0 || Number(l.credit) > 0))
      .map((l) => ({
        accountId: l.accountId,
        partyId: l.partyId || null,
        memo: l.memo || undefined,
        debit: Number(l.debit || 0),
        credit: Number(l.credit || 0),
      }));
  }

  async function save(post: boolean) {
    setSaving(true);
    setError(null);
    const linesPayload = payloadLines();
    for (const line of linesPayload) {
      const acc = accountById.get(line.accountId);
      if (acc?.requiresAuxiliary && !line.partyId) {
        setSaving(false);
        setError(`La cuenta ${acc.code} exige Persona (auxiliar).`);
        setTab("cuentas");
        return;
      }
    }

    const body = {
      companyId,
      date,
      memo,
      kind,
      origin: DEFAULT_JOURNAL_ORIGIN,
      partyId: partyId || null,
      post,
      lines: linesPayload,
    };

    const res = await fetch(
      editing ? `/api/journals/${initial!.id}` : "/api/journals",
      {
        method: editing ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          editing
            ? {
                date: body.date,
                memo: body.memo,
                kind: body.kind,
                partyId: body.partyId,
                lines: body.lines,
              }
            : body,
        ),
      },
    );
    const data = await res.json();
    if (!res.ok) {
      setSaving(false);
      setError(data.error || "No se pudo guardar");
      return;
    }

    if (editing && post) {
      const postRes = await fetch(`/api/journals/${initial!.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "post" }),
      });
      const postData = await postRes.json();
      setSaving(false);
      if (!postRes.ok) {
        setError(postData.error || "Guardado, pero no se pudo contabilizar");
        return;
      }
      onSaved();
      return;
    }

    setSaving(false);
    onSaved();
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex gap-1 border-b border-black/8 bg-white px-4 pt-3">
        {(
          [
            ["encabezado", "Encabezado"],
            ["cuentas", "Cuentas"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn(
              "rounded-t-md px-3 py-1.5 text-sm font-medium",
              tab === id
                ? "bg-[oklch(0.55_0.1_230)] text-white"
                : "bg-[oklch(0.92_0.01_95)] text-black/55 hover:bg-[oklch(0.9_0.01_95)]",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-4">
        {tab === "encabezado" && (
          <div className="mx-auto max-w-2xl space-y-4">
            <div className="flex flex-wrap gap-4">
              <div>
                <Label>Tipo de asiento</Label>
                <select
                  className="mt-1 w-56 rounded-lg border border-black/10 bg-white px-3 py-2 text-sm"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as JournalKindValue)}
                >
                  {JOURNAL_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>
                      {k.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>Origen</Label>
                <div className="mt-1 min-h-9 w-56 rounded-md border border-black/10 bg-[oklch(0.96_0.005_95)] px-2.5 py-2 text-sm text-black/70">
                  {journalOriginLabel(origin)}
                </div>
              </div>
            </div>
            <div>
              <Label>Persona (encabezado)</Label>
              <div className="mt-1">
                <PartyPicker parties={parties} value={partyId} onChange={setPartyId} />
              </div>
            </div>
            <div className="flex flex-wrap gap-4">
              <div>
                <Label>Fecha</Label>
                <Input
                  type="date"
                  className="mt-1 w-44"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <div>
                <Label>Total</Label>
                <div className="mt-1 min-h-9 w-48 rounded-md border border-black/10 bg-[oklch(0.96_0.005_95)] px-2.5 py-2 text-sm">
                  {formatPyg(totals.debit)}
                </div>
              </div>
            </div>
            <div>
              <Label>Detalle</Label>
              <textarea
                className="mt-1 min-h-24 w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
              />
            </div>
          </div>
        )}

        {tab === "cuentas" && (
          <div className="space-y-3">
            <div className="overflow-hidden rounded-xl border border-black/10">
              <table className="w-full text-[12px] leading-tight">
                <thead className="bg-[oklch(0.94_0.02_210)]">
                  <tr>
                    <th className="px-2 py-1.5 text-left font-medium">Cuenta</th>
                    <th className="px-2 py-1.5 text-left font-medium">Persona</th>
                    <th className="px-2 py-1.5 text-left font-medium">Detalle</th>
                    <th className="px-2 py-1.5 text-right font-medium">Debe</th>
                    <th className="px-2 py-1.5 text-right font-medium">Haber</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, i) => {
                    const acc = accountById.get(line.accountId);
                    const needsParty = Boolean(acc?.requiresAuxiliary);
                    return (
                      <tr key={i} className="border-t border-black/5 align-top">
                        <td className="px-2 py-1">
                          <select
                            className="w-full max-w-[240px] rounded-md border border-black/10 bg-white px-2 py-1 text-xs"
                            value={line.accountId}
                            onChange={(e) =>
                              updateLine(i, { accountId: e.target.value, partyId: "" })
                            }
                          >
                            <option value="">Seleccionar…</option>
                            {accounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.code} · {a.name}
                                {a.requiresAuxiliary ? " *" : ""}
                              </option>
                            ))}
                          </select>
                          {needsParty && (
                            <div className="mt-0.5 text-[10px] text-amber-700">
                              Exige auxiliar
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-1">
                          <PartyPicker
                            parties={parties}
                            value={line.partyId}
                            onChange={(id) => updateLine(i, { partyId: id })}
                            required={needsParty}
                          />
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
                              updateLine(i, {
                                debit: e.target.value,
                                credit: e.target.value ? "" : line.credit,
                              })
                            }
                          />
                        </td>
                        <td className="px-2 py-1">
                          <Input
                            className="h-7 text-right"
                            inputMode="decimal"
                            value={line.credit}
                            onChange={(e) =>
                              updateLine(i, {
                                credit: e.target.value,
                                debit: e.target.value ? "" : line.debit,
                              })
                            }
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-black/10 bg-black/[0.02] font-medium">
                    <td colSpan={3} className="px-2 py-1.5 text-right">
                      Totales
                    </td>
                    <td className="px-2 py-1.5 text-right">{formatPyg(totals.debit)}</td>
                    <td className="px-2 py-1.5 text-right">{formatPyg(totals.credit)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <Button
              type="button"
              variant="outline"
              className="h-8"
              onClick={() =>
                setLines((prev) => [
                  ...prev,
                  { accountId: "", partyId: "", memo: "", debit: "", credit: "" },
                ])
              }
            >
              + Línea
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-black/8 bg-white px-4 py-3">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancelar
          </Button>
        )}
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
        {!totals.balanced && (
          <span className="text-sm text-amber-700">Debe = Haber para contabilizar.</span>
        )}
        {error && <span className="text-sm text-rose-600">{error}</span>}
      </div>
    </div>
  );
}

function JournalFormView({
  journal: initial,
  accounts,
  parties,
  companyId,
  onChanged,
  onNew,
}: {
  journal: Journal;
  accounts: Account[];
  parties: Party[];
  companyId: string;
  onChanged: () => void;
  onNew: () => void;
}) {
  const { closeWindow } = useWindowManager();
  const [journal, setJournal] = useState(initial);
  const [tab, setTab] = useState("datos");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runAction(action: "post" | "unpost" | "void") {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/journals/${journal.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "No se pudo completar la acción");
      return;
    }
    setJournal(data.journal);
    onChanged();
  }

  if (editing && journal.status === "DRAFT") {
    return (
      <JournalEditor
        companyId={companyId}
        accounts={accounts}
        parties={parties}
        initial={journal}
        onCancel={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          onChanged();
          closeWindow(`asiento-${journal.id}`);
        }}
      />
    );
  }

  return (
    <RecordFormShell
      badge={`Asiento - ${journal.number ?? "borrador"}`}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "cuentas", label: "Cuentas" },
        { id: "auditoria", label: "Auditoría" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      onBack={() => closeWindow(`asiento-${journal.id}`)}
      onNew={onNew}
      onEdit={
        journal.status === "DRAFT" ? () => setEditing(true) : undefined
      }
      actions={
        <>
          {journal.status === "DRAFT" && (
            <Button
              type="button"
              disabled={busy}
              className="bg-teal-700 text-white hover:bg-teal-600"
              onClick={() => void runAction("post")}
            >
              Contabilizar
            </Button>
          )}
          {journal.status === "POSTED" && (
            <>
              <Button
                type="button"
                disabled={busy}
                className="bg-amber-200 text-amber-950 hover:bg-amber-300"
                onClick={() => void runAction("unpost")}
              >
                Descontabilizar
              </Button>
              <Button
                type="button"
                disabled={busy}
                className="bg-amber-500 text-white hover:bg-amber-400"
                onClick={() => void runAction("void")}
              >
                Anular
              </Button>
            </>
          )}
        </>
      }
    >
      {error && <p className="mb-3 text-sm text-rose-600">{error}</p>}
      {tab === "datos" && (
        <FormFieldGrid>
          <FormField label="Número" width="xs">
            {journal.number ?? "—"}
          </FormField>
          <FormField label="Fecha" width="sm">
            {new Date(journal.date).toLocaleDateString("es-PY")}
          </FormField>
          <FormField label="Tipo de asiento" width="sm">
            {journalKindLabel(journal.kind)}
          </FormField>
          <FormField label="Origen" width="sm">
            {journalOriginLabel(journal.origin)}
          </FormField>
          <FormField label="Estado" width="sm">
            {journalStatusLabel(journal.status)}
          </FormField>
          <FormField label="Contabilizado" width="xs">
            {journal.status === "POSTED" ? "Sí" : "No"}
          </FormField>
          <FormField label="Anulado" width="xs">
            {journal.status === "VOID" ? "Sí" : "No"}
          </FormField>
          <FormField label="Persona" width="xl">
            {journal.party
              ? `${journal.party.name} (${journal.party.document})`
              : "—"}
          </FormField>
          <FormField label="Detalle" width="xl">
            {journal.memo || "—"}
          </FormField>
          <FormField label="Total" width="sm">
            {formatPyg(journalDebit(journal))}
          </FormField>
        </FormFieldGrid>
      )}
      {tab === "cuentas" && (
        <div className="overflow-hidden rounded-xl border border-black/8">
          <table className="w-full text-left text-[12px] leading-tight">
            <thead className="bg-[oklch(0.94_0.02_210)]">
              <tr>
                <th className="px-2 py-1.5 font-medium">Cuenta</th>
                <th className="px-2 py-1.5 font-medium">Persona</th>
                <th className="px-2 py-1.5 text-right font-medium">Debe</th>
                <th className="px-2 py-1.5 text-right font-medium">Haber</th>
              </tr>
            </thead>
            <tbody>
              {journal.lines.map((l, i) => (
                <tr key={l.id || i} className="border-t border-black/5">
                  <td className="px-2 py-1">
                    {l.account.code} · {l.account.name}
                  </td>
                  <td className="px-2 py-1">
                    {l.party ? `${l.party.name} (${l.party.document})` : "—"}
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
  const [parties, setParties] = useState<Party[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!companyId) return;
    setBusy(true);
    const [jRes, aRes, pRes] = await Promise.all([
      fetch(`/api/journals?companyId=${companyId}`),
      fetch(`/api/accounts?companyId=${companyId}&imputable=1`),
      fetch(`/api/parties?companyId=${companyId}`),
    ]);
    const jData = await jRes.json();
    const aData = await aRes.json();
    const pData = await pRes.json();
    setJournals(jData.journals || []);
    setAccounts(aData.accounts || []);
    setParties(pData.parties || []);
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
      title: "Registrar asiento contable",
      kind: "form",
      content: (
        <JournalEditor
          companyId={companyId}
          accounts={accounts}
          parties={parties}
          onSaved={() => {
            closeWindow("asiento-nuevo");
            void load();
          }}
        />
      ),
    });
  }

  function openView(j: Journal) {
    if (!companyId) return;
    openWindow({
      id: `asiento-${j.id}`,
      title: `Asiento ${j.number ?? "borrador"}`,
      kind: "form",
      content: (
        <JournalFormView
          journal={j}
          accounts={accounts}
          parties={parties}
          companyId={companyId}
          onChanged={() => void load()}
          onNew={openNew}
        />
      ),
    });
  }

  const q = filter.toLowerCase();
  const visible = journals.filter(
    (j) =>
      !q ||
      (j.memo || "").toLowerCase().includes(q) ||
      String(j.number || "").includes(filter) ||
      journalKindLabel(j.kind).toLowerCase().includes(q) ||
      journalStatusLabel(j.status).toLowerCase().includes(q),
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
        <RecordsSearch placeholder="Nº, tipo o detalle…" onSearch={setFilter} />
      }
    >
      <p className="mb-3 text-sm text-black/50">
        Borrador editable · Contabilizar / Descontabilizar / Anular desde la ficha.
        Cuentas con * exigen Persona (auxiliar).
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
