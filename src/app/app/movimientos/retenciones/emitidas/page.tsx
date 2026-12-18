"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useInvoiceExchangeRate } from "@/hooks/use-invoice-exchange-rate";
import { Minus, Pencil, Plus, Trash2 } from "lucide-react";
import { showAppAlert, useAppAlert } from "@/components/summa/app-alert";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useWindowManager } from "@/components/summa/window-manager";
import {
  RecordsChrome,
  RecordsSearch,
  RecordsHint,
  RecordsTable,
  type ColumnDef,
} from "@/components/summa/records-list";
import { RecordFormShell } from "@/components/summa/record-form";
import { JournalStatusChecks } from "@/components/summa/status-checks";
import {
  ACCOUNT_ONLY_IMPUTABLE_TOGGLE,
  AddRecordButton,
  LookupButton,
  RecordFinderModal,
} from "@/components/summa/record-finder-modal";
import { PartyEditor } from "@/components/summa/party-editor";
import { MoneyInput } from "@/components/summa/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  formatInvoiceListAmount,
  formatMoneyDisplay,
  formatPyg,
  moneyDecimalsForCurrency,
  parseMoneyInput,
} from "@/lib/money";
import { journalStatusLabel } from "@/lib/journal-kinds";
import {
  notifyInvoicesChanged,
  useOnInvoicesChanged,
} from "@/lib/invoice-events";
import { withholdingTotals } from "@/lib/issued-withholdings";
import { formatStampChoice, padStampPart } from "@/lib/stamps";
import { FORM_145_OPTIONS } from "@/lib/purchases";
import { useActiveCompany } from "@/hooks/use-active-company";

type PartyOpt = {
  id: string;
  name: string;
  document: string;
  docType?: string;
  kind: string;
};

type AccountOpt = {
  id: string;
  code: string;
  name: string;
  type?: string | null;
  requiresAuxiliary?: boolean;
};

type StampOpt = {
  id: string;
  number: string;
  documentTypeCode: string;
  establishmentNumber: string;
  expeditionPointCode: string;
  validFrom: string;
  validTo: string | null;
  decommissioned?: boolean;
};

type InvoiceOpt = {
  id: string;
  date: string;
  number: string | null;
  partyId: string | null;
  currency: string;
  cash: boolean;
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
  total: number;
  balance: number;
};

type JournalRowLine = {
  id?: string;
  accountId: string;
  partyId: string | null;
  debit: number;
  credit: number;
  memo: string | null;
  account: { code: string; name: string } | null;
};

type InvoiceRow = {
  invoiceId: string;
  number: string | null;
  date: string;
  currency: string;
  cash: boolean;
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
  total: number;
  amount: number;
};

type WithholdingRow = {
  id: string;
  date: string;
  partyId: string | null;
  party: PartyOpt | null;
  timbrado: string | null;
  stampType: string | null;
  dueDate: string | null;
  series: string | null;
  form145: string | null;
  number: string | null;
  currency: string;
  exchangeRate: number;
  retentionPercent: number;
  observation: string | null;
  withheldAmount: number;
  invoices: InvoiceRow[];
  status: string;
  lines: JournalRowLine[];
};

type DraftLine = {
  key: string;
  accountId: string;
  debit: number;
  credit: number;
  memo: string;
};

const columns: ColumnDef<WithholdingRow>[] = [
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
    key: "party",
    header: "Proveedor",
    cell: (r) => r.party?.name || "—",
    sortValue: (r) => r.party?.name || "",
    filterValue: (r) =>
      `${r.party?.name || ""} ${r.party?.document || ""}`.trim(),
  },
  {
    key: "invoices",
    header: "Comprobantes",
    cell: (r) =>
      r.invoices
        .map((a) => a.number)
        .filter(Boolean)
        .join(", ") || "—",
    sortValue: (r) => r.invoices.length,
    filterValue: (r) =>
      r.invoices
        .map((a) => a.number)
        .filter(Boolean)
        .join(" "),
  },
  {
    key: "withheld",
    header: "Importe Retenido",
    cell: (r) => formatInvoiceListAmount(r.withheldAmount, r.currency),
    sortValue: (r) => r.withheldAmount,
    exportValue: (r) =>
      !r.currency || r.currency === "PYG" ? r.withheldAmount : formatInvoiceListAmount(r.withheldAmount, r.currency),
    filterValue: (r) => formatInvoiceListAmount(r.withheldAmount, r.currency),
  },
  {
    key: "status",
    header: "Estado",
    cell: (r) =>
      r.status === "POSTED"
        ? "Contabilizado"
        : r.status === "VOID"
          ? "Anulado"
          : journalStatusLabel(r.status),
    sortValue: (r) => r.status,
    filterValue: (r) => r.status,
  },
];

function newKey() {
  return `k-${Math.random().toString(36).slice(2, 9)}`;
}

function linesToDraft(lines: JournalRowLine[]): DraftLine[] {
  return lines
    .filter((l) => l.debit > 0 || l.credit > 0)
    .map((l) => ({
      key: l.id || newKey(),
      accountId: l.accountId,
      debit: l.debit,
      credit: l.credit,
      memo: l.memo || "",
    }));
}

function WithholdingDetail({
  companyId,
  parties,
  accounts,
  initial,
  onSaved,
  onCancel,
  onPartiesChanged,
}: {
  companyId: string;
  parties: PartyOpt[];
  accounts: AccountOpt[];
  initial?: WithholdingRow | null;
  onSaved: () => void;
  onCancel: () => void;
  onPartiesChanged?: () => void;
}) {
  const isNew = !initial?.id;
  const [mode, setMode] = useState<"view" | "edit">(isNew ? "edit" : "view");
  const [row, setRow] = useState<WithholdingRow | null>(initial ?? null);

  async function reloadRow() {
    if (!row?.id) return null;
    const res = await fetch(`/api/issued-withholdings/${row.id}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.withholding) return null;
    setRow(data.withholding as WithholdingRow);
    return data.withholding as WithholdingRow;
  }

  useOnInvoicesChanged(() => {
    if (mode === "view") void reloadRow();
  });

  return (
    <WithholdingEditor
      key={`${row?.id || "new"}-${mode}`}
      companyId={companyId}
      parties={parties}
      accounts={accounts}
      initial={row}
      viewMode={!isNew && mode === "view"}
      onRequestEdit={() => setMode("edit")}
      onCancel={() => {
        if (!isNew && mode === "edit") {
          void reloadRow().then(() => setMode("view"));
          return;
        }
        onCancel();
      }}
      onSaved={onSaved}
      onPartiesChanged={onPartiesChanged}
    />
  );
}

function WithholdingEditor({
  companyId,
  parties,
  accounts,
  initial,
  viewMode = false,
  onRequestEdit,
  onSaved,
  onCancel,
  onPartiesChanged,
}: {
  companyId: string;
  parties: PartyOpt[];
  accounts: AccountOpt[];
  initial?: WithholdingRow | null;
  viewMode?: boolean;
  onRequestEdit?: () => void;
  onSaved: () => void;
  onCancel: () => void;
  onPartiesChanged?: () => void;
}) {
  const { openWindow, closeWindow } = useWindowManager();
  const { showAlert } = useAppAlert();
  const isExisting = Boolean(initial?.id);
  const [extraParties, setExtraParties] = useState<PartyOpt[]>([]);
  const allParties = useMemo(() => {
    const map = new Map<string, PartyOpt>();
    for (const p of parties) map.set(p.id, p);
    for (const p of extraParties) map.set(p.id, p);
    return [...map.values()];
  }, [parties, extraParties]);
  const customers = allParties.filter(
    (p) =>
      p.kind === "SUPPLIER" ||
      p.kind === "BOTH" ||
      extraParties.some((extra) => extra.id === p.id),
  );

  const [tab, setTab] = useState("encabezado");
  const [date, setDate] = useState(
    initial?.date || new Date().toISOString().slice(0, 10),
  );
  const [partyId, setPartyId] = useState(initial?.partyId || "");
  const [partyDoc, setPartyDoc] = useState(initial?.party?.document || "");
  const [partySuggestOpen, setPartySuggestOpen] = useState(false);
  const [partyFinder, setPartyFinder] = useState(false);
  const [stamps, setStamps] = useState<StampOpt[]>([]);
  const [timbrado, setTimbrado] = useState(initial?.timbrado || "");
  const [stampId, setStampId] = useState("");
  const stampType = initial?.stampType || "AUTOIMPRESO";
  const [dueDate, setDueDate] = useState(initial?.dueDate || "");
  const [validFrom, setValidFrom] = useState(initial?.series || "");
  const [establishment, setEstablishment] = useState(
    (initial?.number || "001-001-0000001").split("-")[0] || "001",
  );
  const [expedition, setExpedition] = useState(
    (initial?.number || "001-001-0000001").split("-")[1] || "001",
  );
  const [sequence, setSequence] = useState(
    (initial?.number || "").split("-")[2] || "",
  );
  const [form145, setForm145] = useState(initial?.form145 || "ORIGINAL");
  const [currency, setCurrency] = useState(initial?.currency || "PYG");
  const [exchangeRate, setExchangeRate] = useState(
    String(initial?.exchangeRate ?? 1),
  );
  const [rateTouched, setRateTouched] = useState(false);
  const openedCurrency = useRef(initial?.currency || "PYG");
  const openedDate = useRef(initial?.date || "");
  const keepSavedRate =
    Boolean(initial?.id) &&
    currency === openedCurrency.current &&
    date === openedDate.current;
  const amountDec = moneyDecimalsForCurrency(currency);
  const [percentText, setPercentText] = useState(
    String(initial?.retentionPercent ?? 30),
  );
  const [observation, setObservation] = useState(initial?.observation || "");
  const [invoices, setInvoices] = useState<InvoiceOpt[]>(
    (initial?.invoices || []).map((a) => ({
      id: a.invoiceId,
      date: a.date,
      number: a.number,
      partyId: initial?.partyId || null,
      currency: a.currency,
      cash: a.cash,
      base10: a.base10,
      vat10: a.vat10,
      base5: a.base5,
      vat5: a.vat5,
      exempt: a.exempt,
      total: a.total,
      balance: a.total,
    })),
  );
  const [invoiceFinder, setInvoiceFinder] = useState(false);
  const [finderInvoices, setFinderInvoices] = useState<InvoiceOpt[]>([]);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
    initial?.invoices?.[0]?.invoiceId || null,
  );

  const [journalDraft, setJournalDraft] = useState<DraftLine[]>(
    linesToDraft(initial?.lines || []),
  );
  const [asientoTouched, setAsientoTouched] = useState(
    Boolean(initial?.lines?.length),
  );
  const [proposeInfo, setProposeInfo] = useState<string | null>(null);
  const [accountFinder, setAccountFinder] = useState(false);
  const [draftAccountId, setDraftAccountId] = useState("");
  const [draftDebit, setDraftDebit] = useState("");
  const [draftCredit, setDraftCredit] = useState("");
  const [selectedLineKey, setSelectedLineKey] = useState<string | null>(null);
  const [editingLineKey, setEditingLineKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(initial?.status || "DRAFT");
  const readOnly = isExisting ? viewMode || status !== "DRAFT" : false;

  useInvoiceExchangeRate({
    companyId,
    currency,
    date,
    kind: "PURCHASE",
    readOnly,
    keepInitialRate: Boolean(initial?.id),
    skipLookup: rateTouched || keepSavedRate,
    setExchangeRate,
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch(
        `/api/stamps?companyId=${companyId}&forWithholding=1`,
      );
      const data = await res.json().catch(() => ({}));
      if (cancelled || !res.ok) return;
      const list = ((data.stamps || []) as StampOpt[]).filter(
        (s) =>
          !s.decommissioned &&
          ["8", "16", "24"].includes(String(s.documentTypeCode)),
      );
      setStamps(list);
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const selectedParty =
    customers.find((p) => p.id === partyId) || initial?.party;
  const partySuggestions = useMemo(() => {
    const q = partyDoc.trim().toLowerCase();
    if (!q || partyId) return [];
    const digits = q.replace(/\D/g, "");
    return customers
      .filter((p) => {
        const doc = p.document.toLowerCase();
        const docDigits = p.document.replace(/\D/g, "");
        return (
          doc.includes(q) ||
          p.name.toLowerCase().includes(q) ||
          (digits.length >= 2 && docDigits.includes(digits))
        );
      })
      .slice(0, 8);
  }, [partyDoc, partyId, customers]);

  function resetInvoices() {
    setInvoices([]);
    setSelectedInvoiceId(null);
    setAsientoTouched(false);
  }

  function applyParty(p: PartyOpt) {
    if (p.id !== partyId) resetInvoices();
    setPartyId(p.id);
    setPartyDoc(p.document);
    setPartySuggestOpen(false);
  }

  function onPartyDocChange(value: string) {
    setPartyDoc(value);
    setPartySuggestOpen(true);
    const trimmed = value.trim().toLowerCase();
    const digits = trimmed.replace(/\D/g, "");
    const exact = customers.find((p) => {
      const doc = p.document.toLowerCase();
      const docDigits = p.document.replace(/\D/g, "");
      return doc === trimmed || (digits.length >= 5 && docDigits === digits);
    });
    if (exact) {
      applyParty(exact);
      return;
    }
    if (partyId) {
      const current = customers.find((p) => p.id === partyId);
      if (current && current.document.toLowerCase() !== trimmed) {
        setPartyId("");
        resetInvoices();
      }
    }
  }

  async function openNewParty() {
    const winId = `persona-nueva-desde-retencion-emitida-${Date.now()}`;
    let chartAccounts = accounts;
    try {
      const res = await fetch(`/api/accounts?companyId=${companyId}&reference=1`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.accounts) && data.accounts.length) {
        chartAccounts = data.accounts;
      }
    } catch {
      // usa cuentas ya cargadas
    }
    openWindow({
      id: winId,
      title: "Nueva persona",
      kind: "form",
      content: (
        <PartyEditor
          companyId={companyId}
          accounts={chartAccounts}
          defaultKind="SUPPLIER"
          onCancel={() => closeWindow(winId)}
          onSaved={(saved) => {
            const opt: PartyOpt = {
              id: saved.id,
              name: saved.name,
              document: saved.document,
              docType: saved.docType,
              kind: saved.kind,
            };
            setExtraParties((xs) => [
              ...xs.filter((p) => p.id !== opt.id),
              opt,
            ]);
            applyParty(opt);
            closeWindow(winId);
            onPartiesChanged?.();
          }}
        />
      ),
    });
  }

  const rateNumber =
    currency === "PYG"
      ? 1
      : (parseMoneyInput(exchangeRate) ??
        Number(String(exchangeRate).replace(",", ".")) ??
        1);
  const percent =
    parseMoneyInput(percentText) ??
    Number(String(percentText).replace(",", ".")) ??
    0;
  const totals = withholdingTotals(invoices, percent || 0, currency);
  const selectedInvoice =
    invoices.find((i) => i.id === selectedInvoiceId) || invoices[0] || null;
  const selectedTotals = selectedInvoice
    ? withholdingTotals([selectedInvoice], percent || 0, currency)
    : null;

  const formatAmt = (n: number) =>
    formatMoneyDisplay(n, { decimals: amountDec });

  async function openInvoiceFinder() {
    if (!partyId) {
      void showAlert("Seleccioná el proveedor de la retención.", {
        title: "Falta el proveedor",
        tone: "error",
      });
      return;
    }
    setFinderInvoices([]);
    setInvoiceFinder(true);
    try {
      const exclude = initial?.id
        ? `&excludeId=${encodeURIComponent(initial.id)}`
        : "";
      const res = await fetch(
        `/api/issued-withholdings?companyId=${companyId}&invoicesFor=${encodeURIComponent(partyId)}&currency=${encodeURIComponent(currency)}${exclude}`,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) setFinderInvoices(data.invoices || []);
    } catch {
      setFinderInvoices([]);
    }
  }

  function addInvoices(picked: InvoiceOpt[]) {
    setInvoices((xs) => {
      const next = [...xs];
      for (const inv of picked) {
        if (inv.partyId && inv.partyId !== partyId) continue;
        if (inv.currency !== currency) continue;
        if (next.some((x) => x.id === inv.id)) continue;
        next.push(inv);
      }
      return next;
    });
    if (picked[0]) setSelectedInvoiceId(picked[0].id);
    setAsientoTouched(false);
    setTab("comprobantes");
  }

  const proposalKey = JSON.stringify({
    partyId,
    currency,
    rate: rateNumber,
    percent,
    invoices: invoices.map((i) => i.id),
  });

  useEffect(() => {
    if (readOnly || asientoTouched) return;
    if (!partyId || !invoices.length || !(totals.withheld > 0)) {
      const clear = window.setTimeout(() => {
        setJournalDraft([]);
        setProposeInfo(null);
      }, 0);
      return () => window.clearTimeout(clear);
    }
    const handle = window.setTimeout(() => {
      void fetch("/api/issued-withholdings/proposal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyId,
          partyId,
          currency,
          exchangeRate: rateNumber || 1,
          retentionPercent: percent || 30,
          invoiceIds: invoices.map((i) => i.id),
        }),
      })
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setProposeInfo(data.error || "No se pudo proponer el asiento.");
            return;
          }
          const lines = (data.lines || []) as Array<{
            accountId: string;
            debit: number;
            credit: number;
            memo: string;
          }>;
          setJournalDraft(
            lines.map((l) => ({
              key: newKey(),
              accountId: l.accountId,
              debit: l.debit,
              credit: l.credit,
              memo: l.memo || "",
            })),
          );
          setProposeInfo(
            "Asiento en guaraníes, a la tasa de cambio del registro. Debe: caja. Haber: retención de IVA débito.",
          );
        })
        .catch(() => setProposeInfo("No se pudo proponer el asiento."));
    }, 250);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposalKey, asientoTouched, readOnly, companyId]);

  const debeSum = journalDraft.reduce((s, l) => s + (l.debit || 0), 0);
  const haberSum = journalDraft.reduce((s, l) => s + (l.credit || 0), 0);
  const journalDiff = Math.round((debeSum - haberSum) * 100) / 100;

  function clearJournalDraftForm() {
    setDraftAccountId("");
    setDraftDebit("");
    setDraftCredit("");
    setEditingLineKey(null);
  }

  function beginEditJournalLine(line: DraftLine) {
    setSelectedLineKey(line.key);
    setEditingLineKey(line.key);
    setDraftAccountId(line.accountId);
    setDraftDebit(line.debit > 0 ? String(line.debit) : "");
    setDraftCredit(line.credit > 0 ? String(line.credit) : "");
  }

  function addJournalLine() {
    const debit = parseMoneyInput(draftDebit) ?? 0;
    const credit = parseMoneyInput(draftCredit) ?? 0;
    if (!draftAccountId || (!(debit > 0) && !(credit > 0))) return;
    if (debit > 0 && credit > 0) return;
    const side = debit > 0 ? "debit" : "credit";
    setAsientoTouched(true);
    const previous = editingLineKey
      ? journalDraft.find((l) => l.key === editingLineKey)
      : null;
    const nextLine: DraftLine = {
      key: editingLineKey || newKey(),
      accountId: draftAccountId,
      debit: side === "debit" ? debit : 0,
      credit: side === "credit" ? credit : 0,
      memo:
        previous?.memo ||
        (side === "debit" ? "RETENCION" : "CONTRAPARTIDA"),
    };
    if (editingLineKey) {
      setJournalDraft((xs) =>
        xs.map((l) => (l.key === editingLineKey ? nextLine : l)),
      );
    } else {
      setJournalDraft((xs) => [...xs, nextLine]);
    }
    clearJournalDraftForm();
    setSelectedLineKey(nextLine.key);
  }

  function removeSelectedLine() {
    if (!selectedLineKey) return;
    setAsientoTouched(true);
    setJournalDraft((xs) => xs.filter((l) => l.key !== selectedLineKey));
    if (editingLineKey === selectedLineKey) clearJournalDraftForm();
    setSelectedLineKey(null);
  }

  function payload() {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    return {
      companyId,
      date,
      partyId,
      timbrado: timbrado.trim(),
      series: validFrom || null,
      stampType,
      dueDate: dueDate || null,
      form145,
      number: `${establishment.padStart(3, "0")}-${expedition.padStart(3, "0")}-${(sequence || "0").padStart(7, "0")}`,
      currency: currency.trim().toUpperCase() || "PYG",
      exchangeRate: currency === "PYG" ? 1 : rateNumber || 1,
      retentionPercent: percent || 0,
      invoiceIds: invoices.map((i) => i.id),
      observation: observation.trim() || null,
      lines: journalDraft
        .filter((l) => l.accountId && (l.debit > 0 || l.credit > 0))
        .map((l) => ({
          accountId: l.accountId,
          partyId: byId.get(l.accountId)?.requiresAuxiliary ? partyId : null,
          debit: l.debit > 0 ? l.debit : 0,
          credit: l.credit > 0 ? l.credit : 0,
          memo: l.memo,
        })),
    };
  }

  async function save(andPost: boolean) {
    const body = payload();
    if (!body.partyId) {
      await showAlert("Seleccioná el proveedor de la retención.", {
        title: "Falta el proveedor",
        tone: "error",
      });
      return;
    }
    if (!body.invoiceIds.length) {
      setTab("comprobantes");
      await showAlert("Seleccioná el comprobante de la retención.", {
        title: "Falta el comprobante",
        tone: "error",
      });
      return;
    }
    setSaving(true);
    const res = await fetch(
      isExisting
        ? `/api/issued-withholdings/${initial!.id}`
        : "/api/issued-withholdings",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(isExisting ? body : { ...body, post: andPost }),
      },
    );
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      await showAlert(data.error || "No se pudo guardar la retención.", {
        title: "No se pudo guardar",
        tone: "error",
      });
      return;
    }
    setStatus(data.withholding.status);
    notifyInvoicesChanged();
    if (andPost && isExisting) {
      await runAction("post", data.withholding.id);
      return;
    }
    await showAlert(
      andPost
        ? "Retención contabilizada. Se generó el asiento y la factura quedó marcada como retenida."
        : "La retención se guardó correctamente.",
      {
        title: andPost ? "Contabilización confirmada" : "Guardado confirmado",
        tone: "success",
      },
    );
    onSaved();
  }

  async function runAction(
    action: "post" | "unpost" | "void",
    id = initial?.id,
  ) {
    if (!id) return;
    setBusy(true);
    const res = await fetch(`/api/issued-withholdings/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      await showAlert(data.error || "No se pudo completar la acción.", {
        title: "No se pudo completar",
        tone: "error",
      });
      return;
    }
    setStatus(data.withholding.status);
    notifyInvoicesChanged();
    if (action === "unpost") {
      setJournalDraft(linesToDraft(data.withholding.lines || []));
      setAsientoTouched(Boolean(data.withholding.lines?.length));
      await showAlert("La retención volvió a estado borrador.", {
        title: "Descontabilización confirmada",
        tone: "success",
      });
      return;
    }
    await showAlert(
      action === "post"
        ? "Retención contabilizada. Se generó el asiento y la factura quedó marcada como retenida."
        : "La retención fue anulada.",
      {
        title:
          action === "post"
            ? "Contabilización confirmada"
            : "Anulación confirmada",
        tone: "success",
      },
    );
    onSaved();
  }

  const readonlyBox =
    "mt-1 flex h-8 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]";

  function amountField(label: string, value: number) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <Label className="w-[7.25rem] shrink-0 text-[12px] font-medium text-black/70">
          {label}
        </Label>
        <div className={`${readonlyBox} mt-0 min-w-0 flex-1`}>{formatAmt(value)}</div>
      </div>
    );
  }

  function renderAsientoTab() {
    return (
      <div className="space-y-3">
        {!readOnly && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 basis-[20rem]">
              <Label>Cuenta Contable</Label>
              <div className="mt-1 flex gap-2">
                <Input
                  className="w-28 shrink-0 font-mono text-[12px]"
                  readOnly
                  value={
                    accounts.find((a) => a.id === draftAccountId)?.code || ""
                  }
                  placeholder="Código"
                />
                <Input
                  className="min-w-[12rem] flex-1"
                  readOnly
                  value={
                    accounts.find((a) => a.id === draftAccountId)?.name || ""
                  }
                  placeholder="Cuenta"
                />
                <LookupButton
                  title="Buscar cuenta"
                  onClick={() => setAccountFinder(true)}
                />
              </div>
            </div>
            <div>
              <Label>Debe</Label>
              <MoneyInput
                className="mt-1 w-28"
                decimals={0}
                value={draftDebit}
                onChange={(v) => {
                  setDraftDebit(v);
                  if (v) setDraftCredit("");
                }}
              />
            </div>
            <div>
              <Label>Haber</Label>
              <MoneyInput
                className="mt-1 w-28"
                decimals={0}
                value={draftCredit}
                onChange={(v) => {
                  setDraftCredit(v);
                  if (v) setDraftDebit("");
                }}
              />
            </div>
            <div className="flex gap-1 pb-0.5">
              <Button
                type="button"
                className="h-9 w-9 bg-sky-600 p-0 text-white hover:bg-sky-500"
                title={editingLineKey ? "Aplicar cambios" : "Agregar"}
                onClick={addJournalLine}
              >
                <Plus className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                className="h-9 w-9 bg-rose-600 p-0 text-white hover:bg-rose-500"
                title="Quitar"
                onClick={removeSelectedLine}
              >
                <Minus className="h-4 w-4" />
              </Button>
            </div>
            {editingLineKey && (
              <p className="w-full text-[11px] text-sky-800">
                Editando fila: cambiá cuenta/importes y pulsá + para aplicar.
              </p>
            )}
          </div>
        )}
        <div className="overflow-auto rounded-md border border-black/10">
          <table className="w-full min-w-[36rem] text-left text-[12px]">
            <thead className="bg-[oklch(0.93_0.02_230)] text-black/55">
              <tr>
                <th className="px-2 py-1.5 font-medium">Código</th>
                <th className="px-2 py-1.5 font-medium">Cuenta</th>
                <th className="px-2 py-1.5 text-right font-medium">Debe</th>
                <th className="px-2 py-1.5 text-right font-medium">Haber</th>
                {!readOnly && (
                  <th className="w-12 px-2 py-1.5 font-medium"> </th>
                )}
              </tr>
            </thead>
            <tbody>
              {journalDraft.length === 0 ? (
                <tr>
                  <td
                    colSpan={readOnly ? 4 : 5}
                    className="px-2 py-6 text-center text-black/40"
                  >
                    Sin datos que mostrar
                  </td>
                </tr>
              ) : (
                journalDraft.map((l) => {
                  const acc = accounts.find((a) => a.id === l.accountId);
                  return (
                    <tr
                      key={l.key}
                      className={`border-t border-black/5 ${
                        selectedLineKey === l.key || editingLineKey === l.key
                          ? "bg-sky-50"
                          : ""
                      } ${!readOnly ? "cursor-pointer" : ""}`}
                      onClick={() => !readOnly && setSelectedLineKey(l.key)}
                      onDoubleClick={() => {
                        if (readOnly) return;
                        beginEditJournalLine(l);
                      }}
                    >
                      <td className="px-2 py-1.5 font-mono">
                        {acc?.code || "—"}
                      </td>
                      <td className="px-2 py-1.5">{acc?.name || "—"}</td>
                      <td className="px-2 py-1.5 text-right font-mono">
                        {l.debit ? formatPyg(l.debit) : ""}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono">
                        {l.credit ? formatPyg(l.credit) : ""}
                      </td>
                      {!readOnly && (
                        <td className="px-1 py-1 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            className="h-7 w-7 bg-yellow-300 p-0 text-yellow-950 hover:bg-yellow-200"
                            title="Editar fila"
                            onClick={(e) => {
                              e.stopPropagation();
                              beginEditJournalLine(l);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-[12px]">
          <div>
            <span className="text-black/45">Debe: </span>
            <span className="font-mono">{formatPyg(debeSum)}</span>
          </div>
          <div>
            <span className="text-black/45">Haber: </span>
            <span className="font-mono">{formatPyg(haberSum)}</span>
          </div>
          <div>
            <span className="text-black/45">Diferencia: </span>
            <span
              className={`font-mono ${Math.abs(journalDiff) > 0.009 ? "text-rose-700" : ""}`}
            >
              {formatPyg(journalDiff)}
            </span>
          </div>
          {!readOnly && (
            <Button
              type="button"
              variant="outline"
              className="h-7"
              onClick={() => {
                clearJournalDraftForm();
                setAsientoTouched(false);
              }}
            >
              Regenerar asiento
            </Button>
          )}
        </div>
        {proposeInfo && (
          <p className="text-[11px] text-black/55">{proposeInfo}</p>
        )}
      </div>
    );
  }

  return (
    <>
      <RecordFormShell
        tabs={[
          { id: "encabezado", label: "Encabezado" },
          { id: "comprobantes", label: "Comprobante" },
          { id: "asiento", label: "Asiento" },
        ]}
        activeTab={tab}
        onTabChange={setTab}
        onBack={onCancel}
        onEdit={
          viewMode && status === "DRAFT" && onRequestEdit
            ? () => onRequestEdit()
            : undefined
        }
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
                  {saving ? "Guardando…" : "Guardar"}
                </Button>
                {(!isExisting || status === "DRAFT") && (
                  <Button
                    type="button"
                    disabled={saving || busy}
                    className="bg-teal-800 text-white hover:bg-teal-700"
                    onClick={() => save(true)}
                  >
                    {isExisting ? "Contabilizar" : "Guardar y contabilizar"}
                  </Button>
                )}
              </>
            )}
            {viewMode && status === "DRAFT" && (
              <Button
                type="button"
                disabled={busy}
                className="bg-teal-800 text-white hover:bg-teal-700"
                onClick={() => runAction("post")}
              >
                Contabilizar
              </Button>
            )}
            {viewMode && status === "POSTED" && (
              <>
                <Button
                  type="button"
                  disabled={busy}
                  className="bg-amber-200 text-amber-950 hover:bg-amber-300"
                  onClick={() => runAction("unpost")}
                >
                  Descontabilizar
                </Button>
                <Button
                  type="button"
                  disabled={busy}
                  className="bg-amber-600 text-white hover:bg-amber-500"
                  onClick={() => runAction("void")}
                >
                  Anular
                </Button>
              </>
            )}
          </>
        }
        tabExtras={<JournalStatusChecks status={status} />}
      >
        <div className="min-h-0 flex-1 space-y-3 overflow-auto">
          {tab === "encabezado" && (
            <div className="space-y-3">
              <div className="relative flex min-w-0 items-center gap-2">
                <Label className="w-[7.25rem] shrink-0 text-[12px] font-medium text-black/70">
                  Proveedor
                </Label>
                <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1.5">
                  <Input
                    className="w-32 shrink-0 font-mono text-[12px]"
                    disabled={readOnly}
                    value={partyDoc}
                    placeholder="Documento"
                    onChange={(e) => onPartyDocChange(e.target.value)}
                    onFocus={() => {
                      if (partyDoc.trim()) setPartySuggestOpen(true);
                    }}
                    onBlur={() => {
                      window.setTimeout(() => setPartySuggestOpen(false), 150);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && partySuggestions[0]) {
                        e.preventDefault();
                        applyParty(partySuggestions[0]);
                      }
                      if (e.key === "Escape") setPartySuggestOpen(false);
                    }}
                  />
                  <Input
                    className="w-14 shrink-0"
                    readOnly
                    value={selectedParty?.docType || "RUC"}
                  />
                  <Input
                    className="min-w-[8rem] flex-1"
                    readOnly
                    value={selectedParty?.name || ""}
                    placeholder="Nombre"
                  />
                  {!readOnly && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        className="ml-auto h-8"
                        onClick={() => setPartyFinder(true)}
                      >
                        Buscar
                      </Button>
                      <AddRecordButton
                        title="Nueva persona"
                        onClick={() => void openNewParty()}
                      />
                    </>
                  )}
                </div>
                {partySuggestOpen &&
                  partySuggestions.length > 0 &&
                  !readOnly && (
                    <div className="absolute left-0 top-full z-40 mt-1 max-h-56 w-[min(28rem,100%)] overflow-auto rounded-md border border-black/10 bg-white shadow-lg">
                      {partySuggestions.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          className="flex w-full flex-col gap-0.5 border-b border-black/5 px-3 py-2 text-left hover:bg-sky-50"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyParty(p)}
                        >
                          <span className="font-mono text-[12px]">
                            {p.document}
                          </span>
                          <span className="text-[12px] text-black/70">
                            {p.name}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex items-center gap-2">
                  <Label className="w-[7.25rem] shrink-0 text-[12px] font-medium text-black/70">
                    Timbrado
                  </Label>
                  <select
                    className="h-8 w-52 rounded-md border border-black/10 bg-white px-2 py-0 font-mono text-[12px]"
                    disabled={readOnly}
                    value={
                      stampId ||
                      stamps.find(
                        (s) =>
                          s.number === timbrado &&
                          padStampPart(s.establishmentNumber) ===
                            establishment.padStart(3, "0") &&
                          padStampPart(s.expeditionPointCode) ===
                            expedition.padStart(3, "0"),
                      )?.id ||
                      stamps.find((s) => s.number === timbrado)?.id ||
                      ""
                    }
                    onChange={(e) => {
                      const id = e.target.value;
                      setStampId(id);
                      const stamp = stamps.find((s) => s.id === id);
                      if (!stamp) {
                        setTimbrado("");
                        return;
                      }
                      setTimbrado(stamp.number);
                      setValidFrom((stamp.validFrom || "").slice(0, 10));
                      if (stamp.validTo) setDueDate(stamp.validTo.slice(0, 10));
                      setEstablishment(padStampPart(stamp.establishmentNumber));
                      setExpedition(padStampPart(stamp.expeditionPointCode));
                    }}
                  >
                    <option value="">
                      {stamps.length ? "Seleccionar…" : "Sin timbrados activos"}
                    </option>
                    {stamps
                      .filter((s) => {
                        const day = date.slice(0, 10);
                        if (s.validFrom && day < s.validFrom.slice(0, 10)) {
                          return false;
                        }
                        if (s.validTo && day > s.validTo.slice(0, 10)) {
                          return false;
                        }
                        return true;
                      })
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {formatStampChoice(s)}
                        </option>
                      ))}
                    {timbrado &&
                      !stamps.some(
                        (s) =>
                          s.number === timbrado &&
                          padStampPart(s.establishmentNumber) ===
                            establishment.padStart(3, "0"),
                      ) && (
                        <option value={`saved-${timbrado}`}>
                          {timbrado} {establishment.padStart(3, "0")}-
                          {expedition.padStart(3, "0")}
                        </option>
                      )}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <Label className="shrink-0 text-[12px] font-medium text-black/70">
                    Inicio Vigencia
                  </Label>
                  <Input
                    className="w-36"
                    type="date"
                    disabled={readOnly}
                    value={validFrom}
                    onChange={(e) => setValidFrom(e.target.value)}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Label className="shrink-0 text-[12px] font-medium text-black/70">
                    Fecha
                  </Label>
                  <Input
                    className="w-36"
                    type="date"
                    disabled={readOnly}
                    value={date}
                    onChange={(e) => {
                      setRateTouched(false);
                      setDate(e.target.value);
                    }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex items-center gap-2">
                  <Label className="w-[7.25rem] shrink-0 text-[12px] font-medium text-black/70">
                    Formulario 145
                  </Label>
                  <select
                    className="h-8 w-40 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                    disabled={readOnly}
                    value={form145}
                    onChange={(e) => setForm145(e.target.value)}
                  >
                    {FORM_145_OPTIONS.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <Label className="shrink-0 text-[12px] font-medium text-black/70">
                    Número
                  </Label>
                  <div className="flex items-center gap-1.5">
                    <Input
                      className="w-16 text-center font-mono text-[12px]"
                      disabled={readOnly}
                      value={establishment}
                      onChange={(e) =>
                        setEstablishment(e.target.value.replace(/\D/g, "").slice(0, 3))
                      }
                      onBlur={() => {
                        if (!establishment) return;
                        setEstablishment(establishment.padStart(3, "0"));
                      }}
                    />
                    <Input
                      className="w-16 text-center font-mono text-[12px]"
                      disabled={readOnly}
                      value={expedition}
                      onChange={(e) =>
                        setExpedition(e.target.value.replace(/\D/g, "").slice(0, 3))
                      }
                      onBlur={() => {
                        if (!expedition) return;
                        setExpedition(expedition.padStart(3, "0"));
                      }}
                    />
                    <Input
                      className="w-28 text-right font-mono text-[12px]"
                      disabled={readOnly}
                      inputMode="numeric"
                      value={sequence}
                      onChange={(e) =>
                        setSequence(e.target.value.replace(/\D/g, "").slice(0, 7))
                      }
                      onBlur={() => {
                        const digits = sequence.replace(/\D/g, "");
                        if (!digits) return;
                        setSequence(digits.padStart(7, "0").slice(-7));
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex items-center gap-2">
                  <Label className="w-[7.25rem] shrink-0 text-[12px] font-medium text-black/70">
                    Moneda
                  </Label>
                  <select
                    className="h-8 w-32 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                    disabled={readOnly}
                    value={currency}
                    onChange={(e) => {
                      setRateTouched(false);
                      setCurrency(e.target.value);
                      resetInvoices();
                    }}
                  >
                    <option value="PYG">GUARANÍ</option>
                    <option value="USD">DÓLAR</option>
                    <option value="EUR">EURO</option>
                    <option value="BRL">REAL</option>
                    <option value="ARS">PESO ARG.</option>
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <Label className="shrink-0 text-[12px] font-medium text-black/70">
                    Tasa de Cambio
                  </Label>
                  <Input
                    className="w-28 text-right font-mono text-[12px]"
                    disabled={readOnly}
                    inputMode="decimal"
                    value={exchangeRate}
                    onChange={(e) => {
                      setRateTouched(true);
                      setExchangeRate(e.target.value);
                      setAsientoTouched(false);
                    }}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <Label className="shrink-0 text-[12px] font-medium text-black/70">
                    Porc. Retencion
                  </Label>
                  <Input
                    className="w-24 text-right font-mono text-[12px]"
                    disabled={readOnly}
                    inputMode="decimal"
                    value={percentText}
                    onChange={(e) => {
                      setPercentText(e.target.value);
                      setAsientoTouched(false);
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-x-4 gap-y-2">
                {amountField("Grav. 10%", totals.grav10)}
                {amountField("I.V.A. 10%", totals.vat10)}
                {amountField("Ret. 10%", totals.ret10)}
                {amountField("Grav. 05%", totals.grav5)}
                {amountField("I.V.A. 05%", totals.vat5)}
                {amountField("Ret. 05%", totals.ret5)}
                {amountField("Exentas", totals.exempt)}
                {amountField("Total", totals.total)}
                {amountField("Importe Retenido", totals.withheld)}
              </div>

              <div className="flex items-start gap-2">
                <Label className="w-[7.25rem] shrink-0 pt-2 text-[12px] font-medium text-black/70">
                  Observación
                </Label>
                <textarea
                  className="min-h-16 min-w-0 flex-1 rounded-md border border-black/10 bg-white px-2 py-1.5 text-sm disabled:bg-black/[0.04]"
                  disabled={readOnly}
                  value={observation}
                  onChange={(e) => setObservation(e.target.value)}
                />
              </div>
            </div>
          )}

          {tab === "comprobantes" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Label className="shrink-0 text-[12px] font-medium text-black/70">
                  Comprobante
                </Label>
                <div>
                  <Input
                    className="w-[28rem] max-w-full font-mono text-[12px]"
                    readOnly
                    value={
                      selectedInvoice
                        ? `${selectedInvoice.number || ""}  ${selectedInvoice.date.split("-").reverse().join("/")} - ${selectedInvoice.cash ? "CON" : "CRE"} - ${selectedInvoice.currency === "USD" ? "US$" : selectedInvoice.currency === "PYG" ? "Gs." : selectedInvoice.currency} ${formatAmt(selectedInvoice.total)}`
                        : ""
                    }
                    placeholder="Seleccioná un comprobante"
                  />
                </div>
                {!readOnly && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-8"
                    onClick={() => void openInvoiceFinder()}
                  >
                    Buscar
                  </Button>
                )}
              </div>
              <div className="grid max-w-2xl grid-cols-2 gap-x-8 gap-y-2">
                {amountField("Grav. 10%", selectedTotals?.grav10 ?? 0)}
                {amountField("I.V.A. 10%", selectedTotals?.vat10 ?? 0)}
                {amountField("Grav. 05%", selectedTotals?.grav5 ?? 0)}
                {amountField("I.V.A. 05%", selectedTotals?.vat5 ?? 0)}
                {amountField("Exentas", selectedTotals?.exempt ?? 0)}
                {amountField("Total I.V.A.", selectedTotals?.vatTotal ?? 0)}
                {amountField("Total", selectedTotals?.total ?? 0)}
                {amountField("Retenido", selectedTotals?.withheld ?? 0)}
              </div>
              <div className="overflow-auto rounded-md border border-black/10">
                <table className="w-full min-w-[32rem] text-left text-[12px]">
                  <thead className="bg-[oklch(0.93_0.02_230)] text-black/55">
                    <tr>
                      <th className="px-2 py-1.5 font-medium">Comprobante</th>
                      <th className="px-2 py-1.5 font-medium">Fecha</th>
                      <th className="px-2 py-1.5 text-right font-medium">
                        Total
                      </th>
                      <th className="px-2 py-1.5 text-right font-medium">
                        Retenido
                      </th>
                      {!readOnly && <th className="w-10 px-2 py-1.5" />}
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.length === 0 ? (
                      <tr>
                        <td
                          colSpan={readOnly ? 4 : 5}
                          className="px-2 py-8 text-center text-black/40"
                        >
                          Sin comprobantes. Elegí el proveedor y usá Buscar.
                        </td>
                      </tr>
                    ) : (
                      invoices.map((inv) => (
                        <tr
                          key={inv.id}
                          className={`cursor-pointer border-t border-black/5 ${
                            selectedInvoice?.id === inv.id ? "bg-sky-50" : ""
                          }`}
                          onClick={() => setSelectedInvoiceId(inv.id)}
                        >
                          <td className="px-2 py-1.5 font-mono">
                            {inv.number || "—"}
                          </td>
                          <td className="px-2 py-1.5">
                            {inv.date.split("-").reverse().join("/")}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono">
                            {formatInvoiceListAmount(inv.total, inv.currency)}
                          </td>
                          <td className="px-2 py-1.5 text-right font-mono">
                            {formatAmt(
                              withholdingTotals([inv], percent || 0, currency)
                                .withheld,
                            )}
                          </td>
                          {!readOnly && (
                            <td className="px-1 py-1 text-right">
                              <Button
                                type="button"
                                className="h-7 w-7 bg-rose-600 p-0 text-white hover:bg-rose-500"
                                title="Quitar comprobante"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setInvoices((xs) =>
                                    xs.filter((x) => x.id !== inv.id),
                                  );
                                  setAsientoTouched(false);
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </td>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              <p className="text-[11px] text-black/45">
                Solo se listan facturas de compra contabilizadas del mismo
                proveedor y moneda, que todavía no están en otra retención.
              </p>
            </div>
          )}

          {tab === "asiento" && renderAsientoTab()}
        </div>
      </RecordFormShell>

      <RecordFinderModal
        open={invoiceFinder}
        onOpenChange={setInvoiceFinder}
        title="Buscar factura de compra"
        filterPlaceholder="Número, fecha o condición…"
        multiple
        onSelectMany={addInvoices}
        rows={finderInvoices.filter(
          (inv) =>
            inv.partyId === partyId &&
            inv.currency === currency &&
            !invoices.some((a) => a.id === inv.id),
        )}
        getRowId={(inv) => inv.id}
        columns={[
          {
            key: "number",
            header: "Factura",
            value: (inv) => inv.number || "",
            sortValue: (inv) => inv.number || "",
          },
          {
            key: "detail",
            header: "Fecha - Condición - Total",
            value: (inv) =>
              `${inv.date.split("-").reverse().join("/")} - ${
                inv.cash ? "CON" : "CRE"
              } - ${formatInvoiceListAmount(inv.total, inv.currency)}`,
            sortValue: (inv) => inv.date,
          },
        ]}
        onSelect={(inv) => addInvoices([inv])}
      />

      <RecordFinderModal
        open={partyFinder}
        onOpenChange={setPartyFinder}
        title="Buscar proveedor"
        filterPlaceholder="Documento o nombre…"
        rows={customers}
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
          applyParty(r);
          setPartyFinder(false);
        }}
      />

      <RecordFinderModal
        open={accountFinder}
        onOpenChange={setAccountFinder}
        title="Buscar cuenta contable"
        filterPlaceholder="Código o nombre…"
        rows={accounts}
        getRowId={(a) => a.id}
        onlyImputableToggle={ACCOUNT_ONLY_IMPUTABLE_TOGGLE}
        columns={[
          {
            key: "code",
            header: "Código",
            value: (a) => a.code,
            sortValue: (a) => a.code,
          },
          {
            key: "name",
            header: "Cuenta",
            value: (a) => a.name,
            sortValue: (a) => a.name,
          },
        ]}
        onSelect={(r) => {
          setDraftAccountId(r.id);
          setAccountFinder(false);
        }}
      />
    </>
  );
}

function IssuedWithholdingsWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [rows, setRows] = useState<WithholdingRow[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [query, setQuery] = useState("");

  async function reload() {
    if (!companyId) return;
    const [rRes, partyRes, accRes] = await Promise.all([
      fetch(`/api/issued-withholdings?companyId=${companyId}`),
      fetch(`/api/parties?companyId=${companyId}&reference=1`),
      fetch(`/api/accounts?companyId=${companyId}&reference=1`),
    ]);
    const rData = await rRes.json();
    const partyData = await partyRes.json();
    const accData = await accRes.json();
    setRows(rData.withholdings || []);
    setParties(partyData.parties || []);
    setAccounts(accData.accounts || []);
  }

  useEffect(() => {
    if (!loading && companyId) {
      const handle = window.setTimeout(() => void reload(), 0);
      return () => window.clearTimeout(handle);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, loading]);

  useOnInvoicesChanged(() => {
    if (companyId) void reload();
  });

  function openNew() {
    openWindow({
      id: "retencion-emitida-nueva",
      title: "Agregar retención emitida",
      kind: "form",
      content: (
        <WithholdingDetail
          companyId={companyId!}
          parties={parties}
          accounts={accounts}
          onCancel={() => closeWindow("retencion-emitida-nueva")}
          onSaved={() => {
            closeWindow("retencion-emitida-nueva");
            void reload();
          }}
          onPartiesChanged={() => void reload()}
        />
      ),
    });
  }

  function openRow(row: WithholdingRow) {
    const id = `retencion-emitida-${row.id}`;
    openWindow({
      id,
      title: `Retención emitida · ${row.number || "borrador"}`,
      kind: "form",
      content: (
        <WithholdingDetail
          companyId={companyId!}
          parties={parties}
          accounts={accounts}
          initial={row}
          onCancel={() => closeWindow(id)}
          onSaved={() => {
            closeWindow(id);
            void reload();
          }}
          onPartiesChanged={() => void reload()}
        />
      ),
    });
  }

  async function removeRow(row: WithholdingRow) {
    if (row.status !== "DRAFT") return;
    if (!confirm("¿Eliminar esta retención en borrador?")) return;
    const res = await fetch(`/api/issued-withholdings/${row.id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      await showAppAlert(data.error || "No se pudo eliminar la retención.", {
        title: "No se pudo eliminar",
        tone: "error",
      });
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
        r.party?.name,
        r.party?.document,
        r.invoices.map((a) => a.number).join(" "),
        r.status,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, query]);

  return (
    <RecordsChrome
      title="Retenciones · Emitidas"
      onNew={openNew}
      toolbar={
        <RecordsSearch
          placeholder="Buscar retenciones…"
          onSearch={setQuery}
        />
      }
    >
      <RecordsHint>
        La retención emitida toma facturas de compra del mismo proveedor y moneda.
        Al contabilizarla se genera el asiento en guaraníes y la factura queda
        marcada como retenida.
      </RecordsHint>
      <RecordsTable
        columns={columns}
        rows={filtered}
        onView={(row) => openRow(row)}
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
      id: "retenciones-emitidas",
      title: "Retenciones · Emitidas",
      kind: "list",
      maximized: true,
      content: <IssuedWithholdingsWorkspace />,
    }),
    !loading && Boolean(companyId),
  );
  return null;
}
