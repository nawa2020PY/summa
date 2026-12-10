"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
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
import { RecordFinderModal } from "@/components/summa/record-finder-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatPyg } from "@/lib/money";
import { journalStatusLabel } from "@/lib/journal-kinds";
import { normalizeInvoiceNumber } from "@/lib/purchases";
import { useActiveCompany } from "@/hooks/use-active-company";

type PartyOpt = {
  id: string;
  name: string;
  document: string;
  docType?: string;
  kind: string;
};

type PurchaseLine = {
  id?: string;
  accountId: string;
  partyId: string | null;
  debit: number;
  credit: number;
  memo: string | null;
  account: { code: string; name: string };
  party?: { name: string; document: string } | null;
};

type PurchaseRow = {
  id: string;
  date: string;
  partyId: string | null;
  party: PartyOpt | null;
  timbrado: string | null;
  number: string | null;
  currency: string;
  exchangeRate: number;
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
  total: number;
  cash: boolean;
  observation: string | null;
  status: string;
  journalId: string | null;
  journalNumber: number | null;
  lines: PurchaseLine[];
};

const columns: ColumnDef<PurchaseRow>[] = [
  {
    key: "date",
    header: "Fecha",
    cell: (r) => r.date.split("-").reverse().join("/"),
    sortValue: (r) => r.date,
    filterValue: (r) => r.date.split("-").reverse().join("/"),
  },
  {
    key: "number",
    header: "Número",
    cell: (r) => r.number || "—",
    sortValue: (r) => r.number || "",
    filterValue: (r) => r.number || "",
  },
  {
    key: "timbrado",
    header: "Timbrado",
    cell: (r) => r.timbrado || "—",
    sortValue: (r) => r.timbrado || "",
    filterValue: (r) => r.timbrado || "",
  },
  {
    key: "party",
    header: "Proveedor",
    cell: (r) => r.party?.name || "—",
    sortValue: (r) => r.party?.name || "",
    filterValue: (r) =>
      `${r.party?.name || ""} ${r.party?.document || ""}`.trim(),
  },
  {
    key: "total",
    header: "Total",
    cell: (r) => formatPyg(r.total),
    sortValue: (r) => r.total,
    filterValue: (r) => String(r.total),
  },
  {
    key: "cash",
    header: "Condición",
    cell: (r) => (r.cash ? "Contado" : "Crédito"),
    sortValue: (r) => (r.cash ? 0 : 1),
    filterValue: (r) => (r.cash ? "Contado" : "Crédito"),
  },
  {
    key: "status",
    header: "Estado",
    cell: (r) => journalStatusLabel(r.status),
    sortValue: (r) => r.status,
    filterValue: (r) => journalStatusLabel(r.status),
  },
];

function Fieldset({
  legend,
  children,
}: {
  legend: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="min-w-0 rounded-lg border border-black/8 p-3">
      <legend className="px-1 text-[12px] font-semibold text-[oklch(0.35_0.03_250)]">
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}

function PurchaseEditor({
  companyId,
  parties,
  initial,
  onSaved,
  onCancel,
}: {
  companyId: string;
  parties: PartyOpt[];
  initial?: PurchaseRow | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const isExisting = Boolean(initial?.id);
  const readOnly = isExisting && initial?.status !== "DRAFT";
  const suppliers = parties.filter(
    (p) => p.kind === "SUPPLIER" || p.kind === "BOTH",
  );

  const [date, setDate] = useState(
    initial?.date || new Date().toISOString().slice(0, 10),
  );
  const [partyId, setPartyId] = useState(initial?.partyId || "");
  const [timbrado, setTimbrado] = useState(initial?.timbrado || "");
  const [number, setNumber] = useState(initial?.number || "");
  const [cash, setCash] = useState(initial?.cash ?? true);
  const [currency, setCurrency] = useState(initial?.currency || "PYG");
  const [exchangeRate, setExchangeRate] = useState(
    String(initial?.exchangeRate ?? 1),
  );
  const [base10, setBase10] = useState(String(initial?.base10 ?? 0));
  const [vat10, setVat10] = useState(String(initial?.vat10 ?? 0));
  const [base5, setBase5] = useState(String(initial?.base5 ?? 0));
  const [vat5, setVat5] = useState(String(initial?.vat5 ?? 0));
  const [exempt, setExempt] = useState(String(initial?.exempt ?? 0));
  const [observation, setObservation] = useState(initial?.observation || "");
  const [partyFinder, setPartyFinder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<PurchaseLine[]>(initial?.lines || []);
  const [status, setStatus] = useState(initial?.status || "DRAFT");
  const [journalNumber, setJournalNumber] = useState(initial?.journalNumber);

  const selectedParty =
    suppliers.find((p) => p.id === partyId) ||
    (initial?.party && initial.party.id === partyId ? initial.party : null);

  const total =
    Number(base10 || 0) +
    Number(vat10 || 0) +
    Number(base5 || 0) +
    Number(vat5 || 0) +
    Number(exempt || 0);

  function payload() {
    const normalized = normalizeInvoiceNumber(number) || number.trim();
    return {
      companyId,
      date,
      partyId,
      timbrado: timbrado.trim(),
      number: normalized,
      currency: currency.trim().toUpperCase() || "PYG",
      exchangeRate: Number(exchangeRate || 1),
      base10: Number(base10 || 0),
      vat10: Number(vat10 || 0),
      base5: Number(base5 || 0),
      vat5: Number(vat5 || 0),
      exempt: Number(exempt || 0),
      cash,
      observation: observation.trim() || null,
    };
  }

  async function save(andPost = false) {
    setSaving(true);
    setError(null);
    const body = { ...payload(), ...(andPost && !isExisting ? { post: true } : {}) };
    const res = await fetch(
      isExisting ? `/api/purchases/${initial!.id}` : "/api/purchases",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExisting
            ? {
                date: body.date,
                partyId: body.partyId,
                timbrado: body.timbrado,
                number: body.number,
                currency: body.currency,
                exchangeRate: body.exchangeRate,
                base10: body.base10,
                vat10: body.vat10,
                base5: body.base5,
                vat5: body.vat5,
                exempt: body.exempt,
                cash: body.cash,
                observation: body.observation,
              }
            : body,
        ),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "No se pudo guardar la compra.");
      return;
    }
    setLines(data.purchase.lines || []);
    setStatus(data.purchase.status);
    setJournalNumber(data.purchase.journalNumber);
    if (andPost && isExisting) {
      await runAction("post", data.purchase.id);
      return;
    }
    onSaved();
  }

  async function runAction(action: "post" | "void", id = initial?.id) {
    if (!id) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/purchases/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "No se pudo completar la acción.");
      return;
    }
    setLines(data.purchase.lines || []);
    setStatus(data.purchase.status);
    setJournalNumber(data.purchase.journalNumber);
    onSaved();
  }

  return (
    <>
      <RecordFormShell
        badge={
          isExisting
            ? `Compra · ${journalStatusLabel(status)}${
                journalNumber != null ? ` · Asiento ${journalNumber}` : ""
              }`
            : "Compra · Nueva"
        }
        onBack={onCancel}
        actions={
          <>
            {!readOnly && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving || busy}
                  onClick={onCancel}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  disabled={saving || busy}
                  className="bg-teal-700 text-white hover:bg-teal-600"
                  onClick={() => save(false)}
                >
                  {saving ? "Guardando…" : "Guardar borrador"}
                </Button>
                {!isExisting && (
                  <Button
                    type="button"
                    disabled={saving || busy}
                    className="bg-teal-800 text-white hover:bg-teal-700"
                    onClick={() => save(true)}
                  >
                    Guardar y contabilizar
                  </Button>
                )}
                {isExisting && status === "DRAFT" && (
                  <Button
                    type="button"
                    disabled={saving || busy}
                    className="bg-teal-800 text-white hover:bg-teal-700"
                    onClick={() => save(true)}
                  >
                    Contabilizar
                  </Button>
                )}
              </>
            )}
            {readOnly && status === "POSTED" && (
              <Button
                type="button"
                disabled={busy}
                className="bg-amber-600 text-white hover:bg-amber-500"
                onClick={() => runAction("void")}
              >
                Anular
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-3 overflow-auto">
          <Fieldset legend="Cabecera">
            <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
              <div>
                <Label>Fecha</Label>
                <Input
                  className="mt-1 w-36"
                  type="date"
                  disabled={readOnly}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <div>
                <Label>Condición</Label>
                <select
                  className="mt-1 w-32 rounded-md border border-black/10 bg-white px-2 py-2 text-sm"
                  disabled={readOnly}
                  value={cash ? "cash" : "credit"}
                  onChange={(e) => setCash(e.target.value === "cash")}
                >
                  <option value="cash">Contado</option>
                  <option value="credit">Crédito</option>
                </select>
              </div>
              <div>
                <Label>Timbrado</Label>
                <Input
                  className="mt-1 w-28 font-mono text-[12px]"
                  disabled={readOnly}
                  inputMode="numeric"
                  maxLength={8}
                  value={timbrado}
                  onChange={(e) => setTimbrado(e.target.value)}
                  placeholder="8 dígitos"
                />
              </div>
              <div>
                <Label>Número</Label>
                <Input
                  className="mt-1 w-44 font-mono text-[12px]"
                  disabled={readOnly}
                  value={number}
                  onChange={(e) => setNumber(e.target.value)}
                  onBlur={() => {
                    const n = normalizeInvoiceNumber(number);
                    if (n) setNumber(n);
                  }}
                  placeholder="001-001-0000001"
                />
              </div>
              <div>
                <Label>Moneda</Label>
                <Input
                  className="mt-1 w-20 uppercase"
                  disabled={readOnly}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                />
              </div>
              {currency.toUpperCase() !== "PYG" && (
                <div>
                  <Label>Tipo de cambio</Label>
                  <Input
                    className="mt-1 w-28"
                    disabled={readOnly}
                    inputMode="decimal"
                    value={exchangeRate}
                    onChange={(e) => setExchangeRate(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-end gap-x-2 gap-y-2">
              <div className="min-w-0 flex-1 basis-[28rem]">
                <Label>Proveedor</Label>
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
                  <Input
                    className="w-32 shrink-0 font-mono text-[12px]"
                    readOnly
                    value={selectedParty?.document || ""}
                    placeholder="Documento"
                  />
                  <Input
                    className="min-w-[16rem] flex-1"
                    readOnly
                    value={selectedParty?.name || ""}
                    placeholder="Nombre del proveedor"
                  />
                  {!readOnly && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-9 shrink-0"
                        onClick={() => setPartyFinder(true)}
                      >
                        <Search className="mr-1 h-4 w-4" />
                        Buscar
                      </Button>
                      {partyId && (
                        <Button
                          type="button"
                          variant="ghost"
                          className="h-9 shrink-0 text-sm"
                          onClick={() => setPartyId("")}
                        >
                          Quitar
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </Fieldset>

          <Fieldset legend="Importes IVA">
            <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
              {(
                [
                  ["Base 10%", base10, setBase10],
                  ["IVA 10%", vat10, setVat10],
                  ["Base 5%", base5, setBase5],
                  ["IVA 5%", vat5, setVat5],
                  ["Exento", exempt, setExempt],
                ] as const
              ).map(([label, value, setter]) => (
                <div key={label}>
                  <Label>{label}</Label>
                  <Input
                    className="mt-1 w-28 text-right font-mono text-[12px]"
                    disabled={readOnly}
                    inputMode="decimal"
                    value={value}
                    onChange={(e) => setter(e.target.value)}
                  />
                </div>
              ))}
              <div>
                <Label>Total</Label>
                <div className="mt-1 flex h-9 w-36 items-center justify-end rounded-md border border-black/10 bg-black/[0.03] px-2 font-mono text-[12px]">
                  {formatPyg(total)}
                </div>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-black/45">
              El asiento se arma con las cuentas predefinidas del proveedor
              (contado o crédito) en Personas.
            </p>
          </Fieldset>

          <Fieldset legend="Observación">
            <Input
              className="w-full max-w-xl"
              disabled={readOnly}
              value={observation}
              onChange={(e) => setObservation(e.target.value)}
              placeholder="Opcional"
            />
          </Fieldset>

          {lines.length > 0 && (
            <Fieldset legend="Asiento propuesto">
              <div className="overflow-auto">
                <table className="w-full min-w-[36rem] text-left text-[12px]">
                  <thead className="text-black/45">
                    <tr>
                      <th className="py-1 pr-2 font-medium">Cuenta</th>
                      <th className="py-1 pr-2 font-medium">Debe</th>
                      <th className="py-1 pr-2 font-medium">Haber</th>
                      <th className="py-1 font-medium">Auxiliar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={l.id || i} className="border-t border-black/5">
                        <td className="py-1.5 pr-2 font-mono">
                          {l.account.code} · {l.account.name}
                        </td>
                        <td className="py-1.5 pr-2 text-right font-mono">
                          {l.debit ? formatPyg(l.debit) : ""}
                        </td>
                        <td className="py-1.5 pr-2 text-right font-mono">
                          {l.credit ? formatPyg(l.credit) : ""}
                        </td>
                        <td className="py-1.5">
                          {l.party
                            ? `${l.party.document} · ${l.party.name}`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Fieldset>
          )}

          {error && <p className="text-sm text-rose-600">{error}</p>}
        </div>
      </RecordFormShell>

      <RecordFinderModal
        open={partyFinder}
        onOpenChange={setPartyFinder}
        title="Buscar proveedor"
        filterPlaceholder="Documento o nombre…"
        rows={suppliers}
        getRowId={(p) => p.id}
        columns={[
          {
            key: "document",
            header: "Documento",
            value: (p) => p.document,
            sortValue: (p) => p.document,
          },
          {
            key: "name",
            header: "Nombre",
            value: (p) => p.name,
            sortValue: (p) => p.name,
          },
        ]}
        onSelect={(r) => {
          setPartyId(r.id);
          setPartyFinder(false);
        }}
      />
    </>
  );
}

function PurchaseView({
  row,
  onBack,
  onEdit,
  onRefresh,
}: {
  row: PurchaseRow;
  onBack: () => void;
  onEdit: () => void;
  onRefresh: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function runAction(action: "post" | "void") {
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/purchases/${row.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "No se pudo completar la acción.");
      return;
    }
    onRefresh();
  }

  return (
    <RecordFormShell
      badge={`Compra · ${journalStatusLabel(row.status)}${
        row.journalNumber != null ? ` · Asiento ${row.journalNumber}` : ""
      }`}
      onBack={onBack}
      onEdit={row.status === "DRAFT" ? onEdit : undefined}
      actions={
        <>
          {row.status === "DRAFT" && (
            <Button
              type="button"
              disabled={busy}
              className="bg-teal-800 text-white hover:bg-teal-700"
              onClick={() => runAction("post")}
            >
              Contabilizar
            </Button>
          )}
          {row.status === "POSTED" && (
            <Button
              type="button"
              disabled={busy}
              className="bg-amber-600 text-white hover:bg-amber-500"
              onClick={() => runAction("void")}
            >
              Anular
            </Button>
          )}
        </>
      }
    >
      <FormFieldGrid>
        <FormField label="Fecha" width="sm">
          {row.date.split("-").reverse().join("/")}
        </FormField>
        <FormField label="Condición" width="sm">
          {row.cash ? "Contado" : "Crédito"}
        </FormField>
        <FormField label="Timbrado" width="sm">
          {row.timbrado || "—"}
        </FormField>
        <FormField label="Número" width="md">
          {row.number || "—"}
        </FormField>
        <FormField label="Proveedor" width="lg">
          {row.party
            ? `${row.party.document} · ${row.party.name}`
            : "—"}
        </FormField>
        <FormField label="Base 10%" width="sm">
          {formatPyg(row.base10)}
        </FormField>
        <FormField label="IVA 10%" width="sm">
          {formatPyg(row.vat10)}
        </FormField>
        <FormField label="Base 5%" width="sm">
          {formatPyg(row.base5)}
        </FormField>
        <FormField label="IVA 5%" width="sm">
          {formatPyg(row.vat5)}
        </FormField>
        <FormField label="Exento" width="sm">
          {formatPyg(row.exempt)}
        </FormField>
        <FormField label="Total" width="sm">
          {formatPyg(row.total)}
        </FormField>
        <FormField label="Estado" width="sm">
          {journalStatusLabel(row.status)}
        </FormField>
      </FormFieldGrid>

      {row.lines?.length > 0 && (
        <div className="mt-4 overflow-auto">
          <p className="mb-2 text-[12px] font-semibold text-black/55">Asiento</p>
          <table className="w-full min-w-[36rem] text-left text-[12px]">
            <thead className="text-black/45">
              <tr>
                <th className="py-1 pr-2 font-medium">Cuenta</th>
                <th className="py-1 pr-2 font-medium">Debe</th>
                <th className="py-1 pr-2 font-medium">Haber</th>
              </tr>
            </thead>
            <tbody>
              {row.lines.map((l) => (
                <tr key={l.id} className="border-t border-black/5">
                  <td className="py-1.5 pr-2 font-mono">
                    {l.account.code} · {l.account.name}
                  </td>
                  <td className="py-1.5 pr-2 text-right font-mono">
                    {l.debit ? formatPyg(l.debit) : ""}
                  </td>
                  <td className="py-1.5 pr-2 text-right font-mono">
                    {l.credit ? formatPyg(l.credit) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <p className="mt-3 text-sm text-rose-600">{error}</p>}
    </RecordFormShell>
  );
}

function PurchasesWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [rows, setRows] = useState<PurchaseRow[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [query, setQuery] = useState("");

  async function reload() {
    if (!companyId) return;
    const [pRes, partyRes] = await Promise.all([
      fetch(`/api/purchases?companyId=${companyId}`),
      fetch(`/api/parties?companyId=${companyId}`),
    ]);
    const pData = await pRes.json();
    const partyData = await partyRes.json();
    setRows(pData.purchases || []);
    setParties(partyData.parties || []);
  }

  useEffect(() => {
    if (!loading && companyId) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, loading]);

  function openNew() {
    openWindow({
      id: "compra-nueva",
      title: "Compra · Nueva",
      kind: "form",
      content: (
        <PurchaseEditor
          companyId={companyId!}
          parties={parties}
          onCancel={() => closeWindow("compra-nueva")}
          onSaved={() => {
            closeWindow("compra-nueva");
            void reload();
          }}
        />
      ),
    });
  }

  function openRow(row: PurchaseRow, edit = false) {
    const id = `compra-${row.id}`;
    if (edit && row.status === "DRAFT") {
      openWindow({
        id,
        title: `Compra · ${row.number || "borrador"}`,
        kind: "form",
        content: (
          <PurchaseEditor
            companyId={companyId!}
            parties={parties}
            initial={row}
            onCancel={() => closeWindow(id)}
            onSaved={() => {
              closeWindow(id);
              void reload();
            }}
          />
        ),
      });
      return;
    }
    openWindow({
      id,
      title: `Compra · ${row.number || "borrador"}`,
      kind: "form",
      content: (
        <PurchaseView
          row={row}
          onBack={() => closeWindow(id)}
          onEdit={() => {
            closeWindow(id);
            openRow(row, true);
          }}
          onRefresh={() => {
            closeWindow(id);
            void reload();
          }}
        />
      ),
    });
  }

  async function removeRow(row: PurchaseRow) {
    if (row.status !== "DRAFT") return;
    if (!confirm("¿Eliminar esta compra en borrador?")) return;
    const res = await fetch(`/api/purchases/${row.id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      alert(data.error || "No se pudo eliminar.");
      return;
    }
    void reload();
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => {
      const hay = [
        r.number,
        r.timbrado,
        r.party?.name,
        r.party?.document,
        journalStatusLabel(r.status),
        r.cash ? "contado" : "crédito",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, query]);

  return (
    <RecordsChrome
      title="Facturas · Compras"
      onNew={openNew}
      toolbar={
        <RecordsSearch placeholder="Buscar compras…" onSearch={setQuery} />
      }
    >
      <RecordsHint>
        Alta de facturas de compra. El asiento se genera con las cuentas
        predefinidas del proveedor (contado/crédito). Contabilizá para
        aprobar; solo se anula lo contabilizado.
      </RecordsHint>
      <RecordsTable
        columns={columns}
        rows={filtered}
        onView={(row) => openRow(row, false)}
        onDelete={removeRow}
        canDelete={(row) => row.status === "DRAFT"}
      />
    </RecordsChrome>
  );
}

export default function Page() {
  const { companyId, loading } = useActiveCompany();
  useLaunchModule(
    () => ({
      id: "facturas-compras",
      title: "Facturas · Compras",
      kind: "list",
      maximized: true,
      content: <PurchasesWorkspace />,
    }),
    !loading && Boolean(companyId),
  );
  return null;
}
