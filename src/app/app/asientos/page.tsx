"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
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
import { JournalStatusChecks } from "@/components/summa/status-checks";
import { SearchableSelect } from "@/components/summa/searchable-select";
import {
  ACCOUNT_ONLY_IMPUTABLE_TOGGLE,
  LookupButton,
  RecordFinderModal,
} from "@/components/summa/record-finder-modal";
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

type Account = {
  id: string;
  code: string;
  name: string;
  type?: string | null;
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
    exportValue: (j) => journalDebit(j),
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
  const options = useMemo(
    () =>
      parties.map((p) => ({
        value: p.id,
        label: `${p.name} (${p.document})`,
        keywords: `${p.document} ${p.docType} ${p.name}`,
      })),
    [parties],
  );

  return (
    <div className="flex min-w-[14rem] items-center gap-1">
      <Input
        className="h-7 w-24 shrink-0 font-mono text-[11px]"
        value={selected?.document || ""}
        readOnly
        placeholder="Documento"
        disabled={disabled}
      />
      <span className="shrink-0 rounded border border-black/10 bg-black/[0.03] px-1.5 py-1 text-[10px] text-black/50">
        {selected?.docType || "RUC"}
      </span>
      <SearchableSelect
        className="min-w-0 flex-1"
        options={options}
        value={value}
        onChange={onChange}
        placeholder="— Persona —"
        disabled={disabled}
        required={required}
      />
    </div>
  );
}

function AccountPicker({
  accounts,
  value,
  onChange,
  disabled,
}: {
  accounts: Account[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = accounts.find((a) => a.id === value);
  const label = selected
    ? `${selected.code} · ${selected.name}${selected.requiresAuxiliary ? " *" : ""}`
    : "";

  return (
    <>
      <div className="flex min-w-0 items-center gap-1">
        <div
          className="flex h-7 min-w-0 flex-1 items-center rounded-md border border-black/10 bg-white px-2 text-[11px] text-[oklch(0.28_0.02_250)]"
          title={label || undefined}
        >
          <span className="truncate">{label || "Seleccionar…"}</span>
        </div>
        <LookupButton
          disabled={disabled}
          title="Buscar cuenta"
          onClick={() => setOpen(true)}
        />
      </div>
      <RecordFinderModal
        open={open}
        onOpenChange={setOpen}
        title="Buscar cuenta contable"
        filterPlaceholder="Código o nombre…"
        rows={accounts}
        getRowId={(a) => a.id}
        initialSelectedId={value}
        onlyImputableToggle={ACCOUNT_ONLY_IMPUTABLE_TOGGLE}
        onSelect={(a) => onChange(a.id)}
        columns={[
          {
            key: "code",
            header: "Código",
            value: (a) => a.code,
            className: "font-mono whitespace-nowrap",
            sortValue: (a) => a.code,
          },
          {
            key: "name",
            header: "Cuenta",
            value: (a) =>
              a.requiresAuxiliary ? `${a.name} *` : a.name,
            sortValue: (a) => a.name,
          },
        ]}
      />
    </>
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
  onSaved: (journal: Journal) => void;
  onCancel: () => void;
}) {
  const isExisting = Boolean(initial?.id);
  const [tab, setTab] = useState<"encabezado" | "cuentas">("encabezado");
  const [kind, setKind] = useState<JournalKindValue>(
    (initial?.kind as JournalKindValue) || DEFAULT_JOURNAL_KIND,
  );
  const origin = initial?.origin || DEFAULT_JOURNAL_ORIGIN;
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

  async function save() {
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
      partyId: null,
      lines: linesPayload,
    };

    const res = await fetch(
      isExisting ? `/api/journals/${initial!.id}` : "/api/journals",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExisting
            ? {
                date: body.date,
                memo: body.memo,
                kind: body.kind,
                partyId: null,
                lines: body.lines,
              }
            : { ...body, post: false },
        ),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "No se pudo guardar");
      return;
    }
    onSaved(data.journal as Journal);
  }

  async function contabilizar() {
    if (!isExisting || !initial?.id) return;
    setSaving(true);
    setError(null);
    // Guardar cambios pendientes antes de contabilizar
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
    const patchRes = await fetch(`/api/journals/${initial.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        date,
        memo,
        kind,
        partyId: null,
        lines: linesPayload,
      }),
    });
    const patchData = await patchRes.json();
    if (!patchRes.ok) {
      setSaving(false);
      setError(patchData.error || "No se pudo guardar antes de contabilizar");
      return;
    }
    const postRes = await fetch(`/api/journals/${initial.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "post" }),
    });
    const postData = await postRes.json();
    setSaving(false);
    if (!postRes.ok) {
      setError(postData.error || "No se pudo contabilizar");
      return;
    }
    onSaved(postData.journal as Journal);
  }

  return (
    <RecordFormShell
      badge={
        isExisting
          ? `Asiento - ${initial?.number ?? "borrador"}`
          : "Registrar asiento contable"
      }
      tabs={[
        { id: "encabezado", label: "Encabezado" },
        { id: "cuentas", label: "Cuentas" },
      ]}
      activeTab={tab}
      onTabChange={(id) => setTab(id as "encabezado" | "cuentas")}
      tabExtras={
        <JournalStatusChecks status={initial?.status || "DRAFT"} />
      }
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={() => void save()}
          >
            Guardar
          </Button>
          {isExisting && (
            <Button
              type="button"
              disabled={saving || !totals.balanced}
              className="bg-teal-700 text-white hover:bg-teal-600"
              onClick={() => void contabilizar()}
            >
              Contabilizar
            </Button>
          )}
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {error && (
          <p className="mb-3 shrink-0 text-sm text-rose-600">{error}</p>
        )}
        {isExisting && !totals.balanced && (
          <p className="mb-3 shrink-0 text-sm text-amber-700">
            Debe = Haber para contabilizar.
          </p>
        )}

        {tab === "encabezado" && (
          <div className="max-w-3xl space-y-4 overflow-auto">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <Label>Tipo de asiento</Label>
                <select
                  className="mt-1 h-9 w-44 rounded-lg border border-black/10 bg-white px-2.5 text-sm"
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
                <div className="mt-1 flex h-9 w-36 items-center rounded-md border border-black/10 bg-[oklch(0.96_0.005_95)] px-2.5 text-sm text-black/70">
                  {journalOriginLabel(origin)}
                </div>
              </div>
              <div>
                <Label>Fecha</Label>
                <Input
                  type="date"
                  className="mt-1 h-9 w-36"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <div>
                <Label>Total</Label>
                <div className="mt-1 flex h-9 w-36 items-center rounded-md border border-black/10 bg-[oklch(0.96_0.005_95)] px-2.5 text-sm tabular-nums">
                  {formatPyg(totals.debit)}
                </div>
              </div>
            </div>
            <div>
              <Label>Detalle</Label>
              <textarea
                className="mt-1 min-h-24 w-full max-w-3xl rounded-lg border border-black/10 bg-white px-3 py-2 text-sm"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
              />
            </div>
          </div>
        )}

        {tab === "cuentas" && (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-black/10">
              <table className="w-full min-w-[52rem] table-fixed text-[12px] leading-tight">
                <colgroup>
                  <col className="w-[22%]" />
                  <col className="w-[30%]" />
                  <col className="w-[28%]" />
                  <col className="w-[10%]" />
                  <col className="w-[10%]" />
                </colgroup>
                <thead className="sticky top-0 z-[1] bg-[oklch(0.94_0.02_210)]">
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
                          <AccountPicker
                            accounts={accounts}
                            value={line.accountId}
                            onChange={(id) =>
                              updateLine(i, { accountId: id, partyId: "" })
                            }
                          />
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
                            className="h-7 w-full"
                            value={line.memo}
                            onChange={(e) =>
                              updateLine(i, { memo: e.target.value })
                            }
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Input
                            className="h-7 w-full min-w-[6.5rem] px-1 text-right font-mono text-[11px]"
                            inputMode="decimal"
                            title="Hasta 999.999.999.999"
                            value={line.debit}
                            onChange={(e) =>
                              updateLine(i, {
                                debit: e.target.value,
                                credit: e.target.value ? "" : line.credit,
                              })
                            }
                          />
                        </td>
                        <td className="px-1 py-1">
                          <Input
                            className="h-7 w-full min-w-[6.5rem] px-1 text-right font-mono text-[11px]"
                            inputMode="decimal"
                            title="Hasta 999.999.999.999"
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
                    <td className="px-1 py-1.5 text-right font-mono text-[11px]">
                      {formatPyg(totals.debit)}
                    </td>
                    <td className="px-1 py-1.5 text-right font-mono text-[11px]">
                      {formatPyg(totals.credit)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <Button
              type="button"
              variant="outline"
              className="h-8 w-fit shrink-0"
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
    </RecordFormShell>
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

  async function reloadJournal() {
    const res = await fetch(`/api/journals/${journal.id}`);
    const data = await res.json();
    if (res.ok && data.journal) setJournal(data.journal);
  }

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
        onCancel={() => {
          void reloadJournal().then(() => setEditing(false));
        }}
        onSaved={(saved) => {
          setJournal(saved);
          setEditing(false);
          onChanged();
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
      tabExtras={<JournalStatusChecks status={journal.status} />}
      onBack={() => closeWindow(`asiento-${journal.id}`)}
      onNew={onNew}
      onEdit={journal.status === "DRAFT" ? () => setEditing(true) : undefined}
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
          {journal.status === "POSTED" && journal.origin !== "CIERRE_EJERCICIO" && (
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
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {error && (
          <p className="mb-3 shrink-0 text-sm text-rose-600">{error}</p>
        )}
        {tab === "datos" && (
          <div className="overflow-auto">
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
              <FormField label="Detalle" width="xl">
                {journal.memo || "—"}
              </FormField>
              <FormField label="Total" width="sm">
                {formatPyg(journalDebit(journal))}
              </FormField>
            </FormFieldGrid>
          </div>
        )}
        {tab === "cuentas" && (
          <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-black/8">
            <table className="w-full text-left text-[12px] leading-tight">
              <thead className="sticky top-0 z-[1] bg-[oklch(0.94_0.02_210)]">
                <tr>
                  <th className="px-2 py-1.5 font-medium">Cuenta</th>
                  <th className="px-2 py-1.5 font-medium">Persona</th>
                  <th className="px-2 py-1.5 font-medium">Detalle</th>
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
                    <td className="px-2 py-1">{l.memo || "—"}</td>
                    <td className="px-2 py-1 text-right">
                      {formatPyg(Number(l.debit))}
                    </td>
                    <td className="px-2 py-1 text-right">
                      {formatPyg(Number(l.credit))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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

function AsientosWorkspace({ query, title }: { query: string; title: string }) {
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
    const params = new URLSearchParams(query);
    params.set("companyId", companyId);
    params.set("list", "all");
    const [jRes, aRes, pRes] = await Promise.all([
      fetch(`/api/journals?${params}`),
      fetch(`/api/accounts?companyId=${companyId}&reference=1`),
      fetch(`/api/parties?companyId=${companyId}&reference=1`),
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
  }, [companyId, query]);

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
          onCancel={() => closeWindow("asiento-nuevo")}
          onSaved={(saved) => {
            closeWindow("asiento-nuevo");
            void load().then(() => openView(saved));
          }}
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
      title={title}
      onNew={openNew}
      newLabel="+ Nuevo"
      toolbar={
        <RecordsSearch placeholder="Nº, tipo o detalle…" onSearch={setFilter} />
      }
    >
      <RecordsHint>
        Guardá el asiento primero; Contabilizar aparece en borradores guardados.
        Cuentas con * exigen Persona (auxiliar).
      </RecordsHint>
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
  const search = useSearchParams();
  const origin = search.get("origen");
  const params = new URLSearchParams();
  const title = origin === "manuales" ? "Asientos manuales" : origin === "generados" ? "Asientos generados" : "Asientos";
  if (origin === "manuales" || origin === "generados") {
    params.set("origen", origin);
    for (const key of ["desde", "hasta"]) {
      const value = search.get(key);
      if (value) params.set(key, value);
    }
  }
  const query = params.toString();
  useLaunchModule(() => ({
    id: origin === "manuales" || origin === "generados" ? `asientos-list-${origin}` : "asientos-list",
    title,
    kind: "list",
    content: <AsientosWorkspace key={query} query={query} title={title} />,
  }));
  return null;
}
