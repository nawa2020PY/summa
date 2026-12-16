"use client";

import { CurrencySelect } from "@/components/summa/currency-select";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RecordFormShell } from "@/components/summa/record-form";
import { RecordsChrome, RecordsSearch, RecordsTable, type ColumnDef } from "@/components/summa/records-list";
import { JournalStatusChecks } from "@/components/summa/status-checks";
import { useConfirmDialog } from "@/components/summa/confirm-dialog";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useWindowManager } from "@/components/summa/window-manager";
import { useActiveCompany } from "@/hooks/use-active-company";
import { formatBookDate } from "@/lib/purchase-vat-book";
import { formatCurrencyReportAmount, formatMoneyDisplay, parseMoneyInput } from "@/lib/money";
import { journalStatusLabel } from "@/lib/journal-kinds";
import { valuationPosting } from "@/lib/currency-revaluation";
import { parseIsoDate } from "@/lib/exchange-rate-lookup";
import { QUOTE_CURRENCIES } from "@/lib/currencies";

const title = "Revalúo de moneda extranjera";
const endpoint = "/api/currency-revaluations";
const selectClass = "h-8 min-w-0 rounded-md border border-black/15 bg-white px-2 text-sm";
const format = (value: number, decimals = 0) => formatMoneyDisplay(value, { decimals });

type Account = { id: string; code: string; name: string; originCurrency: string; requiresAuxiliary: boolean };
type Party = { id: string; name: string; document: string };
type Line = {
  kind: "PURCHASE" | "SALE" | "CASH" | "OTHER";
  invoiceId: string | null;
  accountId: string;
  partyId: string | null;
  reference: string;
  foreignBalance: number;
  previousRate: number | null;
  carryingAmount: number;
  rate: number;
  targetAmount: number;
  account?: { code: string; name: string };
};
type Journal = { number: number | null; status: string; lines: {
  id: string; account: { code: string; name: string }; debit: string; credit: string; memo: string | null;
}[] };
type RecordRow = {
  id: string; date: string; currency: string; buyRate: number; sellRate: number; journal: Journal | null; lines: Line[];
};
type AccountInput = { key: number; accountId: string; partyId: string; reference: string; foreignBalance: string };
type Catalog = { accounts: Account[]; parties: Party[] };
type Quote = { rate: number | null; asOfDate: string | null; fallback: boolean };

const columns: ColumnDef<RecordRow>[] = [
  { key: "date", header: "Fecha", cell: (row) => formatBookDate(row.date), sortValue: (row) => row.date },
  { key: "currency", header: "Moneda", cell: (row) => row.currency, sortValue: (row) => row.currency },
  { key: "buyRate", header: "Tasa compra", cell: (row) => format(row.buyRate, 6) },
  { key: "sellRate", header: "Tasa venta", cell: (row) => format(row.sellRate, 6) },
  { key: "status", header: "Estado", cell: (row) => journalStatusLabel(row.journal?.status ?? "DRAFT"), filterValue: (row) => journalStatusLabel(row.journal?.status ?? "DRAFT") },
  { key: "journal", header: "Asiento", cell: (row) => row.journal?.number ?? "—" },
];

async function call<T>(url: string, body?: object): Promise<T> {
  const response = await fetch(url, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : undefined);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "No se pudo completar la operación.");
  return data as T;
}

function Editor({ companyId, initial, catalog, onBack, onChanged }: {
  companyId: string; initial?: RecordRow; catalog: Catalog; onBack: () => void; onChanged: () => void;
}) {
  const [record, setRecord] = useState(initial);
  const [tab, setTab] = useState("datos");
  const [editing, setEditing] = useState(!initial);
  const [date, setDate] = useState(initial?.date ?? new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Asuncion" }).format(new Date()));
  const [currency, setCurrency] = useState(initial?.currency ?? "USD");
  const [buy, setBuy] = useState(initial ? String(initial.buyRate).replace(".", ",") : "");
  const [sell, setSell] = useState(initial ? String(initial.sellRate).replace(".", ",") : "");
  const [inputs, setInputs] = useState<AccountInput[]>((initial?.lines ?? []).filter((line) => !line.invoiceId)
    .map((line, key) => ({ ...line, key, foreignBalance: String(line.foreignBalance).replace(".", ","), partyId: line.partyId ?? "" })));
  const [lines, setLines] = useState<Line[]>(initial?.lines ?? []);
  const [preview, setPreview] = useState(Boolean(initial));
  const [issues, setIssues] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lookup, setLookup] = useState<{ key: string; message: string }>();
  const { confirm, dialog } = useConfirmDialog();
  const status = record?.journal?.status ?? "DRAFT";
  const accounts = catalog.accounts.filter(({ originCurrency }) => originCurrency === currency);
  const savedContext = record?.date === date && record?.currency === currency;
  const quoteKey = editing && !savedContext && parseIsoDate(date) &&
    QUOTE_CURRENCIES.some(({ code }) => code === currency) ? `${date}:${currency}` : "";
  const lookingUp = Boolean(quoteKey && lookup?.key !== quoteKey);

  useEffect(() => {
    if (!quoteKey) return;
    const controller = new AbortController();
    async function getQuote(side: "buy" | "sell"): Promise<Quote | null> {
      const params = new URLSearchParams({ companyId, currency, date, side });
      const response = await fetch(`/api/exchange-rates/lookup?${params}`, { signal: controller.signal });
      return response.ok ? response.json() : null;
    }
    void Promise.allSettled([getQuote("buy"), getQuote("sell")]).then(([purchase, sale]) => {
      if (controller.signal.aborted) return;
      const quotes = [purchase, sale].map((result) => result.status === "fulfilled" ? result.value : null);
      const [buyQuote, sellQuote] = quotes;
      setBuy(buyQuote?.rate == null ? "" : String(buyQuote.rate).replace(".", ","));
      setSell(sellQuote?.rate == null ? "" : String(sellQuote.rate).replace(".", ","));
      const labels = ["Compra", "Venta"];
      const message = quotes.map((quote, index) => quote?.rate != null && quote.asOfDate
        ? `${labels[index]} del ${formatBookDate(quote.asOfDate)}${quote.fallback ? " (anterior)" : ""}`
        : `Sin cotización de ${labels[index].toLowerCase()} disponible. Ingresá la tasa.`).join(" · ");
      setLookup({ key: quoteKey, message });
    });
    return () => controller.abort();
  }, [companyId, currency, date, quoteKey]);

  function changeQuoteContext(nextDate: string, nextCurrency: string) {
    const original = record?.date === nextDate && record?.currency === nextCurrency ? record : null;
    setDate(nextDate);
    setCurrency(nextCurrency);
    setLookup(undefined);
    setBuy(original ? String(original.buyRate).replace(".", ",") : "");
    setSell(original ? String(original.sellRate).replace(".", ",") : "");
    dirty();
  }

  function dirty() {
    setPreview(false);
    setIssues([]);
    setLines([]);
  }

  function editInput(key: number, field: Partial<AccountInput>) {
    setInputs((rows) => rows.map((row) => row.key === key ? { ...row, ...field } : row));
    dirty();
  }

  async function run(action: "preview" | "save" | "post" | "unpost" | "void") {
    if (action === "unpost" || action === "void") {
      if (!await confirm("Revalúo de moneda extranjera", action === "void"
        ? "¿Anular el revalúo y su asiento?" : "¿Descontabilizar el revalúo y volver a borrador?")) return;
    }
    setBusy(true);
    setError("");
    try {
      if (action === "unpost" || action === "void") {
        await call(endpoint, { action, companyId, id: record?.id });
        onChanged();
        onBack();
        return;
      }
      const buyRate = parseMoneyInput(buy);
      const sellRate = parseMoneyInput(sell);
      if (!buyRate || !sellRate || buyRate <= 0 || sellRate <= 0 || currency.length !== 3 || !date) {
        throw new Error("Completá fecha, moneda y ambas tasas positivas.");
      }
      const accounts = inputs.map((row) => {
        const foreignBalance = parseMoneyInput(row.foreignBalance);
        if (!row.accountId || !row.reference.trim() || foreignBalance === null) {
          throw new Error("Completá la cuenta, el saldo en divisas y su referencia de respaldo.");
        }
        return { accountId: row.accountId, partyId: row.partyId || null, reference: row.reference, foreignBalance };
      });
      const data = await call<{ record?: RecordRow; lines?: Line[]; issues?: string[] }>(endpoint, {
        action, companyId, id: record?.id, date, currency, buyRate, sellRate, accounts,
      });
      if (data.record) {
        setRecord(data.record);
        setLines(data.record.lines);
        setEditing(false);
        onChanged();
      } else {
        setLines(data.lines ?? []);
        setIssues(data.issues ?? []);
      }
      setPreview(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo completar la operación.");
    } finally {
      setBusy(false);
    }
  }

  const group = lines.filter((line) => tab === "cuentas" ? !line.invoiceId : line.kind === tab);
  const editable = editing && status === "DRAFT" && !busy;
  return <RecordFormShell
    tabs={[{ id: "datos", label: "Datos" }, { id: "PURCHASE", label: "Facturas de compra" },
      { id: "SALE", label: "Facturas de venta" }, { id: "cuentas", label: "Cuentas por saldo" }, { id: "asiento", label: "Asiento" }]}
    activeTab={tab} onTabChange={setTab} tabExtras={<JournalStatusChecks status={status} />}
    onBack={onBack} onEdit={!editing && status === "DRAFT" ? () => setEditing(true) : undefined}
    actions={<>
      {editing && <Button disabled={busy || !preview || issues.length > 0} onClick={() => void run("save")}>Guardar</Button>}
      {record && !editing && status === "DRAFT" && <Button disabled={busy} onClick={() => void run("post")}>Contabilizar</Button>}
      {status === "POSTED" && <>
        <Button variant="outline" disabled={busy} onClick={() => void run("unpost")}>Descontabilizar</Button>
        <Button variant="outline" disabled={busy} onClick={() => void run("void")}>Anular</Button>
      </>}
    </>}>
    {dialog}
    <div className="min-h-0 flex-1 space-y-3 overflow-auto">
      {error && <p role="alert" className="whitespace-pre-line text-sm text-rose-700">{error}</p>}
      {issues.length > 0 && <ul role="alert" className="list-inside list-disc text-sm text-rose-700">{issues.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
      {tab === "datos" && <>
        <div className="grid gap-3 rounded-md border bg-white p-3 sm:grid-cols-4">
          <label className="grid gap-1 text-sm">Fecha de corte
            <Input type="date" value={date} disabled={!editable} onChange={(event) => changeQuoteContext(event.target.value, currency)} /></label>
          <label className="grid gap-1 text-sm">Moneda
            <CurrencySelect value={currency} foreignOnly disabled={!editable} className="m-0 w-full" onChange={(event) => {
              changeQuoteContext(date, event.target.value);
              setInputs([]);
            }} /></label>
          <label className="grid gap-1 text-sm">Tasa compra
            <Input inputMode="decimal" value={buy} disabled={!editable || lookingUp} onChange={(event) => { setBuy(event.target.value); setLookup({ key: quoteKey, message: "" }); dirty(); }} /></label>
          <label className="grid gap-1 text-sm">Tasa venta
            <Input inputMode="decimal" value={sell} disabled={!editable || lookingUp} onChange={(event) => { setSell(event.target.value); setLookup({ key: quoteKey, message: "" }); dirty(); }} /></label>
        </div>
        {quoteKey && (lookingUp || lookup?.message) && <p role="status" className="text-sm">{lookingUp ? "Buscando cotizaciones…" : lookup?.message}</p>}
        {editing && <Button variant="outline" disabled={busy || lookingUp} onClick={() => void run("preview")}>Calcular</Button>}
        {preview && <p className="text-sm">Compras {lines.filter((line) => line.kind === "PURCHASE").length} · Ventas {lines.filter((line) => line.kind === "SALE").length} · Cuentas {lines.filter((line) => !line.invoiceId).length}</p>}
      </>}
      {tab === "cuentas" && <>
        <p className="text-sm">Ingresá el saldo firmado en divisas al corte y la referencia del respaldo. Los saldos acreedores se cargan en negativo.</p>
        {inputs.map((row) => <div key={row.key} className="grid items-end gap-2 rounded-md border bg-white p-2 lg:grid-cols-[minmax(180px,2fr)_minmax(140px,1fr)_120px_minmax(160px,1fr)_auto]">
          <label className="grid gap-1 text-xs">Cuenta
            <select className={selectClass} value={row.accountId} disabled={!editable}
              onChange={(event) => editInput(row.key, { accountId: event.target.value, partyId: "" })}>
              <option value="">Seleccionar</option>
              {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} · {account.name}</option>)}
              {!accounts.some((account) => account.id === row.accountId) && row.accountId && <option value={row.accountId}>Cuenta del registro</option>}
            </select></label>
          <label className="grid gap-1 text-xs">Auxiliar
            <select className={selectClass} value={row.partyId} onChange={(event) => editInput(row.key, { partyId: event.target.value })}
              disabled={!editable || !accounts.find(({ id }) => id === row.accountId)?.requiresAuxiliary}>
              <option value="">Seleccionar</option>
              {catalog.parties.map((party) => <option value={party.id} key={party.id}>{party.name} · {party.document}</option>)}
            </select></label>
          <label className="grid gap-1 text-xs">Saldo en {currency}
            <Input value={row.foreignBalance} disabled={!editable} inputMode="decimal" onChange={(event) => editInput(row.key, { foreignBalance: event.target.value })} /></label>
          <label className="grid gap-1 text-xs">Referencia del respaldo
            <Input value={row.reference} disabled={!editable} maxLength={200} onChange={(event) => editInput(row.key, { reference: event.target.value })} /></label>
          {editable && <Button variant="outline" onClick={() => { setInputs((rows) => rows.filter(({ key }) => key !== row.key)); dirty(); }}>Quitar</Button>}
        </div>)}
        {editable && <Button variant="outline" disabled={!accounts.length} onClick={() => {
          setInputs((rows) => [...rows, { key: (rows.at(-1)?.key ?? -1) + 1, accountId: "", partyId: "", reference: "", foreignBalance: "" }]); dirty();
        }}>Agregar cuenta</Button>}
        {!accounts.length && editing && <p className="text-sm">Habilitá cuentas de esta moneda para revaluar por saldo en Plan de cuentas.</p>}
      </>}
      {["PURCHASE", "SALE", "cuentas"].includes(tab) && preview && <div className="overflow-auto rounded-md border bg-white">
        <table className="w-full border-collapse whitespace-nowrap text-xs">
          <thead className="bg-sky-100 text-left"><tr>{["Referencia", "Cuenta", "Saldo en divisas", "Tasa anterior", "Tasa aplicada", "Saldo Gs.", "Revaluado Gs.", "Ajuste Gs."]
            .map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead>
          <tbody>{group.map((line, index) => <tr key={index} className="border-t">
            <td className="p-2">{line.reference}</td><td className="p-2">{line.account?.code}</td>
            {[
              formatCurrencyReportAmount(line.foreignBalance, currency), line.previousRate === null ? "—" : format(line.previousRate, 6), format(line.rate, 6),
              format(line.carryingAmount), format(line.targetAmount), format(line.targetAmount - line.carryingAmount),
            ].map((value, col) => <td className="p-2 text-right tabular-nums" key={col}>{value}</td>)}</tr>)}</tbody>
        </table>
        {group.length === 0 && <p className="p-2 text-sm">Sin partidas para este corte.</p>}
      </div>}
      {tab === "asiento" && preview && (
        <div className="overflow-auto rounded-md border bg-white">
          {record?.journal?.number && <p className="p-2 text-sm">Asiento Nº {record.journal.number}</p>}
          <table className="w-full border-collapse text-xs">
            <thead className="bg-sky-100 text-left"><tr>{["Cuenta", "Referencia", "Debe", "Haber"].map((label) => <th className="p-2" key={label}>{label}</th>)}</tr></thead>
            <tbody>{(record?.journal ? record.journal.lines.map((line) => ({
              account: `${line.account.code} · ${line.account.name}`, ref: line.memo ?? "", debit: Number(line.debit), credit: Number(line.credit),
            })) : lines.flatMap((line) => {
              const adjustment = Math.round((line.targetAmount - line.carryingAmount) * 100) / 100;
              if (!adjustment) return [];
              const { debit, credit, exchangeCode } = valuationPosting(adjustment);
              return [
                { account: `${line.account?.code ?? ""} · ${line.account?.name ?? ""}`, ref: line.reference, debit, credit },
                { account: exchangeCode, ref: line.reference, debit: credit, credit: debit },
              ];
            })).map((line, index) => <tr className="border-t" key={index}><td className="p-2">{line.account}</td>
              <td className="p-2">{line.ref}</td><td className="p-2 text-right">{format(line.debit)}</td>
              <td className="p-2 text-right">{format(line.credit)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  </RecordFormShell>;
}

function Workspace({ companyId }: { companyId: string }) {
  const { openWindow, closeWindow } = useWindowManager();
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [catalog, setCatalog] = useState<Catalog>({ accounts: [], parties: [] });
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const { confirm, dialog } = useConfirmDialog();

  async function reload() {
    try {
      const data = await call<Catalog & { records: RecordRow[] }>(`${endpoint}?companyId=${encodeURIComponent(companyId)}`);
      setRecords(data.records);
      setCatalog(data);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo abrir el registro.");
    } finally { setLoading(false); }
  }
  useEffect(() => {
    const timer = window.setTimeout(() => void reload(), 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  function open(record?: RecordRow) {
    const id = `revaluo-moneda-${record?.id ?? "nuevo"}`;
    openWindow({ id, title: record ? `${title} · ${record.currency} · ${formatBookDate(record.date)}` : `Nuevo · ${title}`,
      kind: "form", height: "92%", content: <Editor companyId={companyId} catalog={catalog} initial={record}
        onBack={() => closeWindow(id)} onChanged={() => void reload()} /> });
  }

  async function remove(row: RecordRow) {
    if (!await confirm("Eliminar borrador", "¿Eliminar el registro de revalúo?")) return;
    try {
      await call(endpoint, { action: "delete", companyId, id: row.id });
      await reload();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo eliminar el borrador."); }
  }

  return <>{dialog}<RecordsChrome title={title} onNew={loading ? undefined : () => open()}
    toolbar={<RecordsSearch placeholder="Buscar por fecha, moneda, asiento o estado…" onSearch={setQuery} />}>
    {error && <p role="alert" className="p-2 text-sm text-rose-700">{error}</p>}
    <RecordsTable columns={columns} rows={records.filter((row) =>
      [row.date, formatBookDate(row.date), row.currency, row.journal?.number, journalStatusLabel(row.journal?.status ?? "DRAFT")]
        .join(" ").toLowerCase().includes(query.trim().toLowerCase()))}
      onView={open} onDelete={remove} canDelete={(row) => !row.journal} />
  </RecordsChrome></>;
}

export default function Page() {
  const { companyId, loading } = useActiveCompany();
  useLaunchModule(() => ({ id: "revaluo-moneda-extranjera", title, kind: "list", maximized: true,
    content: companyId ? <Workspace key={companyId} companyId={companyId} /> : null,
  }), !loading && Boolean(companyId));
  return null;
}
