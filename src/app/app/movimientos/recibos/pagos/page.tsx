"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DocumentDateInput } from "@/components/summa/document-date-input";
import { useInvoiceExchangeRate } from "@/hooks/use-invoice-exchange-rate";
import { Minus, Plus, Trash2 } from "lucide-react";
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
import { PAYMENT_EXCHANGE_MEMO as RECEIPT_EXCHANGE_MEMO } from "@/lib/purchase-payments";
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

type BookOpt = {
  id: string;
  name: string;
  establishment: string;
  expeditionPoint: string;
  nextNumber: number;
};

type InvoiceOpt = {
  id: string;
  date: string;
  number: string | null;
  timbrado: string | null;
  partyId: string | null;
  party: { id: string; name: string; document: string } | null;
  currency: string;
  exchangeRate: number;
  cash: boolean;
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

type ReceiptApplicationRow = {
  invoiceId: string;
  number: string | null;
  date: string;
  currency: string;
  cash: boolean;
  invoiceTotal: number;
  balance: number;
  amount: number;
};

type ReceiptRow = {
  id: string;
  date: string;
  partyId: string | null;
  party: PartyOpt | null;
  number: string | null;
  receiptBookId: string | null;
  receiptBook: {
    id: string;
    name: string;
    establishment: string;
    expeditionPoint: string;
  } | null;
  currency: string;
  exchangeRate: number;
  total: number;
  otherInvoicesAmount: number;
  observation: string | null;
  applications: ReceiptApplicationRow[];
  status: string;
  journalNumber: number | null;
  lines: JournalRowLine[];
};

type DraftLine = {
  key: string;
  accountId: string;
  debit: number;
  credit: number;
  memo: string;
};

type AppDraft = {
  invoiceId: string;
  number: string | null;
  date: string;
  invoiceTotal: number;
  balance: number;
  cash: boolean;
  amount: string;
};

const columns: ColumnDef<ReceiptRow>[] = [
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
    header: "Facturas",
    cell: (r) =>
      r.applications
        .map((a) => a.number)
        .filter(Boolean)
        .join(", ") || "—",
    sortValue: (r) => r.applications.length,
    filterValue: (r) =>
      r.applications
        .map((a) => a.number)
        .filter(Boolean)
        .join(" "),
  },
  {
    key: "total",
    header: "Valor Total",
    cell: (r) => formatInvoiceListAmount(r.total, r.currency),
    sortValue: (r) => r.total,
    exportValue: (r) =>
      !r.currency || r.currency === "PYG" ? r.total : formatInvoiceListAmount(r.total, r.currency),
    filterValue: (r) =>
      `${formatInvoiceListAmount(r.total, r.currency)} ${r.currency || "PYG"}`,
  },
  {
    key: "status",
    header: "Estado",
    cell: (r) => journalStatusLabel(r.status),
    sortValue: (r) => r.status,
    filterValue: (r) => journalStatusLabel(r.status),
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

function sequenceOf(number: string | null | undefined) {
  const last = String(number || "").split("-")[2];
  return last ? String(Number(last)) : "";
}

/**
 * Ficha de recibo de pago: un recibo existente abre en vista; Editar pasa a
 * edición. El alta nueva arranca directo en edición.
 */
function PaymentDetail({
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
  initial?: ReceiptRow | null;
  onSaved: () => void;
  onCancel: () => void;
  onPartiesChanged?: () => void;
}) {
  const isNew = !initial?.id;
  const [mode, setMode] = useState<"view" | "edit">(isNew ? "edit" : "view");
  const [row, setRow] = useState<ReceiptRow | null>(initial ?? null);

  async function reloadRow() {
    if (!row?.id) return null;
    const res = await fetch(`/api/purchase-payments/${row.id}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.receipt) return null;
    setRow(data.receipt as ReceiptRow);
    return data.receipt as ReceiptRow;
  }

  useOnInvoicesChanged(() => {
    if (mode === "view") void reloadRow();
  });

  return (
    <PaymentEditor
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

function PaymentEditor({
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
  initial?: ReceiptRow | null;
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

  const [books, setBooks] = useState<BookOpt[]>([]);
  const [bookId, setBookId] = useState(initial?.receiptBookId || "");
  const [sequence, setSequence] = useState(sequenceOf(initial?.number));
  const [newBookOpen, setNewBookOpen] = useState(false);
  const [newBookName, setNewBookName] = useState("");
  const [newBookEst, setNewBookEst] = useState("001");
  const [newBookPoint, setNewBookPoint] = useState("001");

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
  const [totalText, setTotalText] = useState(
    formatMoneyDisplay(initial?.total ?? 0, {
      decimals: moneyDecimalsForCurrency(initial?.currency || "PYG"),
    }),
  );
  const [otherText, setOtherText] = useState(
    formatMoneyDisplay(initial?.otherInvoicesAmount ?? 0, {
      decimals: moneyDecimalsForCurrency(initial?.currency || "PYG"),
    }),
  );
  const [observation, setObservation] = useState(initial?.observation || "");
  const [apps, setApps] = useState<AppDraft[]>(
    (initial?.applications || []).map((a) => ({
      invoiceId: a.invoiceId,
      number: a.number,
      date: a.date,
      invoiceTotal: a.invoiceTotal,
      balance: a.balance,
      cash: a.cash,
      amount: formatMoneyDisplay(a.amount, {
        decimals: moneyDecimalsForCurrency(a.currency),
      }),
    })),
  );
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [invoiceFinder, setInvoiceFinder] = useState(false);
  const [finderInvoices, setFinderInvoices] = useState<InvoiceOpt[]>([]);

  const [journalDraft, setJournalDraft] = useState<DraftLine[]>(
    linesToDraft(initial?.lines || []),
  );
  const [asientoTouched, setAsientoTouched] = useState(
    Boolean(initial?.lines?.length),
  );
  const [debitTouched, setDebitTouched] = useState(false);
  const [proposeInfo, setProposeInfo] = useState<string | null>(null);
  const [accountFinder, setAccountFinder] = useState(false);
  const [draftAccountId, setDraftAccountId] = useState("");
  const [draftDebit, setDraftDebit] = useState("");
  const [draftCredit, setDraftCredit] = useState("");
  const [selectedLineKey, setSelectedLineKey] = useState<string | null>(null);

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
    skipLookup: rateTouched || keepSavedRate,
    setExchangeRate,
  });

  const formatAmt = (n: number) =>
    currency === "PYG"
      ? formatPyg(n)
      : formatMoneyDisplay(n, { decimals: amountDec });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch(`/api/receipt-books?companyId=${companyId}&kind=PAGOS`);
      const data = await res.json().catch(() => ({}));
      if (cancelled || !res.ok) return;
      const list = (data.books || []) as BookOpt[];
      setBooks(list);
      if (!bookId && list[0]) {
        setBookId(list[0].id);
        setSequence(String(list[0].nextNumber));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  const book = books.find((b) => b.id === bookId) || null;
  const bookEst =
    book?.establishment || initial?.receiptBook?.establishment || "";
  const bookPoint =
    book?.expeditionPoint || initial?.receiptBook?.expeditionPoint || "";
  const fullNumber =
    bookEst && bookPoint && sequence.trim()
      ? `${bookEst.padStart(3, "0")}-${bookPoint.padStart(3, "0")}-${sequence.trim()}`
      : "";

  async function createBook() {
    const name = newBookName.trim();
    if (!name) return;
    const res = await fetch("/api/receipt-books", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId,
        kind: "PAGOS",
        name,
        establishment: newBookEst,
        expeditionPoint: newBookPoint,
        nextNumber: 1,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      await showAlert(data.error || "No se pudo crear el talonario.", {
        title: "No se pudo crear",
        tone: "error",
      });
      return;
    }
    const created = data.book as BookOpt;
    setBooks((xs) => [...xs, created]);
    setBookId(created.id);
    setSequence(String(created.nextNumber));
    setNewBookOpen(false);
    setNewBookName("");
  }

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

  function resetApplications() {
    setApps([]);
    setSelectedAppId(null);
    setAsientoTouched(false);
    setDebitTouched(false);
  }

  function applyParty(p: PartyOpt) {
    if (p.id !== partyId) resetApplications();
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
        resetApplications();
      }
    }
  }

  async function openNewParty() {
    const winId = `persona-nueva-desde-recibo-pago-${Date.now()}`;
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
  const totalValue = parseMoneyInput(totalText) ?? 0;
  const otherValue = parseMoneyInput(otherText) ?? 0;
  const appliedSum = apps.reduce(
    (s, a) => s + (parseMoneyInput(a.amount) ?? 0),
    0,
  );
  const gridTotal = Math.round((appliedSum + otherValue) * 10000) / 10000;
  const difference = Math.round((totalValue - gridTotal) * 10000) / 10000;

  async function openInvoiceFinder() {
    if (!partyId) {
      void showAlert("Seleccioná el proveedor del recibo.", {
        title: "Falta el proveedor",
        tone: "error",
      });
      return;
    }
    setFinderInvoices([]);
    setInvoiceFinder(true);
    try {
      const res = await fetch(
        `/api/purchase-payments?companyId=${companyId}&invoicesFor=${encodeURIComponent(partyId)}&currency=${encodeURIComponent(currency)}`,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) setFinderInvoices(data.invoices || []);
    } catch {
      setFinderInvoices([]);
    }
  }

  function addInvoices(picked: InvoiceOpt[]) {
    const dec = moneyDecimalsForCurrency(currency);
    let remaining = totalValue > 0 ? totalValue - gridTotal : Infinity;
    const added: AppDraft[] = picked.map((inv) => {
      const take =
        remaining === Infinity
          ? inv.balance
          : Math.max(0, Math.min(inv.balance, remaining));
      if (remaining !== Infinity) remaining -= take;
      return {
        invoiceId: inv.id,
        number: inv.number,
        date: inv.date,
        invoiceTotal: inv.total,
        balance: inv.balance,
        cash: inv.cash,
        amount: formatMoneyDisplay(take, { decimals: dec }),
      };
    });
    setApps((xs) => [...xs, ...added]);
    if (!(totalValue > 0)) {
      const sum = added.reduce(
        (s, a) => s + (parseMoneyInput(a.amount) ?? 0),
        0,
      );
      setTotalText(formatMoneyDisplay(sum, { decimals: dec }));
    }
    setAsientoTouched(false);
  }

  function removeApplication(invoiceId: string) {
    setApps((xs) => xs.filter((a) => a.invoiceId !== invoiceId));
    setAsientoTouched(false);
  }

  function setApplicationAmount(invoiceId: string, value: string) {
    setApps((xs) =>
      xs.map((a) => (a.invoiceId === invoiceId ? { ...a, amount: value } : a)),
    );
    setAsientoTouched(false);
  }

  const proposalKey = JSON.stringify({
    partyId,
    currency,
    rate: rateNumber,
    date,
    total: totalValue,
    other: otherValue,
    apps: apps.map((a) => [a.invoiceId, parseMoneyInput(a.amount) ?? 0]),
  });
  const draftRef = useRef(journalDraft);
  useEffect(() => {
    draftRef.current = journalDraft;
  });

  useEffect(() => {
    if (readOnly || asientoTouched) return;
    const applications = apps
      .map((a) => ({
        invoiceId: a.invoiceId,
        amount: parseMoneyInput(a.amount) ?? 0,
      }))
      .filter((a) => a.amount > 0);
    if (!partyId || (!applications.length && !(otherValue > 0))) {
      setJournalDraft([]);
      setProposeInfo(null);
      return;
    }
    const handle = window.setTimeout(() => {
      const creditLines = debitTouched
        ? draftRef.current
            .filter((l) => l.credit > 0 && l.memo === "PAGO")
            .map((l) => ({ accountId: l.accountId, amountGs: l.credit }))
        : undefined;
      void fetch("/api/purchase-payments/proposal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyId,
          date,
          partyId,
          currency,
          exchangeRate: rateNumber || 1,
          total: totalValue,
          otherInvoicesAmount: otherValue,
          applications,
          creditLines: creditLines?.length ? creditLines : undefined,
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
            data.warning ||
              (currency !== "PYG"
                ? "Asiento en guaraníes: la diferencia de cambio va a 08.05 (ganancia) o 13.04 (pérdida)."
                : "Debe: proveedores por cada factura. Haber: caja/banco por lo pagado."),
          );
        })
        .catch(() => setProposeInfo("No se pudo proponer el asiento."));
    }, 250);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposalKey, asientoTouched, debitTouched, readOnly, companyId]);

  const debeSum = journalDraft.reduce((s, l) => s + (l.debit || 0), 0);
  const haberSum = journalDraft.reduce((s, l) => s + (l.credit || 0), 0);
  const journalDiff = Math.round((debeSum - haberSum) * 100) / 100;

  function addJournalLine() {
    const debit = parseMoneyInput(draftDebit) ?? 0;
    const credit = parseMoneyInput(draftCredit) ?? 0;
    if (!draftAccountId || (!(debit > 0) && !(credit > 0))) return;
    const side = debit > 0 ? "debit" : "credit";
    if (side === "debit") setDebitTouched(true);
    else setAsientoTouched(true);
    setJournalDraft((xs) => [
      ...xs,
      {
        key: newKey(),
        accountId: draftAccountId,
        debit: side === "debit" ? debit : 0,
        credit: side === "credit" ? credit : 0,
        memo: side === "debit" ? "CONTRAPARTIDA" : "PAGO",
      },
    ]);
    setDraftAccountId("");
    setDraftDebit("");
    setDraftCredit("");
  }

  function removeSelectedLine() {
    if (!selectedLineKey) return;
    const line = journalDraft.find((l) => l.key === selectedLineKey);
    if (line && line.credit > 0 && line.memo === "PAGO") {
      setDebitTouched(true);
    } else {
      setAsientoTouched(true);
    }
    setJournalDraft((xs) => xs.filter((l) => l.key !== selectedLineKey));
    setSelectedLineKey(null);
  }

  function regenerateJournal() {
    setAsientoTouched(false);
    setDebitTouched(false);
  }

  function payload() {
    const byId = new Map(accounts.map((a) => [a.id, a]));
    return {
      companyId,
      date,
      partyId,
      receiptBookId: bookId,
      number: fullNumber,
      currency: currency.trim().toUpperCase() || "PYG",
      exchangeRate: currency === "PYG" ? 1 : rateNumber || 1,
      total: totalValue,
      otherInvoicesAmount: otherValue,
      applications: apps
        .map((a) => ({
          invoiceId: a.invoiceId,
          amount: parseMoneyInput(a.amount) ?? 0,
        }))
        .filter((a) => a.amount > 0),
      observation: observation.trim() || null,
      lines: journalDraft
        .filter((l) => l.accountId && (l.debit > 0 || l.credit > 0))
        .map((l) => {
          const needsParty =
            (l.debit > 0 && l.memo === "CONTRAPARTIDA") ||
            Boolean(byId.get(l.accountId)?.requiresAuxiliary);
          return {
            accountId: l.accountId,
            partyId: needsParty ? partyId : null,
            debit: l.debit > 0 ? l.debit : 0,
            credit: l.credit > 0 ? l.credit : 0,
            memo: l.memo,
          };
        }),
    };
  }

  async function save(andPost: boolean) {
    const body = payload();
    if (!body.partyId) {
      await showAlert("Seleccioná el proveedor del recibo.", {
        title: "Falta el proveedor",
        tone: "error",
      });
      return;
    }
    if (!(body.total > 0)) {
      await showAlert("Indicá el Valor Total del recibo.", {
        title: "Falta el valor",
        tone: "error",
      });
      return;
    }
    if (Math.abs(difference) > 0.009) {
      setTab("facturas");
      await showAlert(
        "La Diferencia entre el Valor Total y los importes aplicados debe ser cero.",
        { title: "Diferencia pendiente", tone: "error" },
      );
      return;
    }
    setSaving(true);
    const res = await fetch(
      isExisting ? `/api/purchase-payments/${initial!.id}` : "/api/purchase-payments",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(isExisting ? body : { ...body, post: andPost }),
      },
    );
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      await showAlert(data.error || "No se pudo guardar el recibo.", {
        title: "No se pudo guardar",
        tone: "error",
      });
      return;
    }
    setStatus(data.receipt.status);
    notifyInvoicesChanged();
    if (andPost && isExisting) {
      await runAction("post", data.receipt.id);
      return;
    }
    await showAlert(
      andPost
        ? "Registro aprobado correctamente."
        : "El recibo se guardó correctamente.",
      {
        title: andPost ? "Aprobación confirmada" : "Guardado confirmado",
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
    const res = await fetch(`/api/purchase-payments/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      const titles = {
        post: "No se pudo contabilizar",
        unpost: "No se pudo descontabilizar",
        void: "No se pudo anular",
      } as const;
      await showAlert(data.error || "No se pudo completar la acción.", {
        title: titles[action],
        tone: "error",
      });
      return;
    }
    setStatus(data.receipt.status);
    notifyInvoicesChanged();
    if (action === "unpost") {
      setJournalDraft(linesToDraft(data.receipt.lines || []));
      setAsientoTouched(Boolean(data.receipt.lines?.length));
      await showAlert("El recibo volvió a estado borrador.", {
        title: "Descontabilización confirmada",
        tone: "success",
      });
      return;
    }
    await showAlert(
      action === "post"
        ? "Registro aprobado correctamente."
        : "El recibo fue anulado.",
      {
        title:
          action === "post" ? "Aprobación confirmada" : "Anulación confirmada",
        tone: "success",
      },
    );
    onSaved();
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
                title="Agregar"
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
              </tr>
            </thead>
            <tbody>
              {journalDraft.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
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
                        selectedLineKey === l.key ? "bg-sky-50" : ""
                      } ${!readOnly ? "cursor-pointer" : ""}`}
                      onClick={() => !readOnly && setSelectedLineKey(l.key)}
                    >
                      <td className="px-2 py-1.5 font-mono">
                        {acc?.code || "—"}
                      </td>
                      <td className="px-2 py-1.5">
                        {acc?.name || "—"}
                        {l.memo === RECEIPT_EXCHANGE_MEMO && (
                          <span className="ml-2 text-[11px] text-black/45">
                            (diferencia de cambio)
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono">
                        {l.debit ? formatPyg(l.debit) : ""}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono">
                        {l.credit ? formatPyg(l.credit) : ""}
                      </td>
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
              onClick={regenerateJournal}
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

  const readonlyBox =
    "flex h-8 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]";

  return (
    <>
      <RecordFormShell
        tabs={[
          { id: "encabezado", label: "Encabezado" },
          { id: "facturas", label: "Facturas" },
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
              <div className="relative">
                <Label>Proveedor</Label>
                <div className="mt-1 flex min-w-0 flex-nowrap items-center gap-1.5">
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
                      <LookupButton
                        title="Buscar proveedor"
                        onClick={() => setPartyFinder(true)}
                      />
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

              <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                <div>
                  <Label>Talonario</Label>
                  <div className="mt-1 flex items-center gap-1.5">
                    <select
                      className="h-8 w-60 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                      disabled={readOnly || isExisting}
                      value={bookId}
                      onChange={(e) => {
                        setBookId(e.target.value);
                        const b = books.find((x) => x.id === e.target.value);
                        if (b) setSequence(String(b.nextNumber));
                      }}
                    >
                      {!bookId && <option value="">Seleccionar…</option>}
                      {books.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                      {initial?.receiptBook &&
                        !books.some(
                          (b) => b.id === initial.receiptBook!.id,
                        ) && (
                          <option value={initial.receiptBook.id}>
                            {initial.receiptBook.name}
                          </option>
                        )}
                    </select>
                    {!readOnly && !isExisting && (
                      <AddRecordButton
                        title="Nuevo talonario"
                        onClick={() => setNewBookOpen((v) => !v)}
                      />
                    )}
                  </div>
                </div>
                <div>
                  <Label>Nro.</Label>
                  <div className="mt-1 flex items-center gap-1.5">
                    <Input
                      className="w-16 text-center font-mono text-[12px]"
                      readOnly
                      value={bookEst}
                    />
                    <Input
                      className="w-16 text-center font-mono text-[12px]"
                      readOnly
                      value={bookPoint}
                    />
                    <Input
                      className="w-28 text-right font-mono text-[12px]"
                      disabled={readOnly}
                      inputMode="numeric"
                      value={sequence}
                      onChange={(e) =>
                        setSequence(
                          e.target.value.replace(/\D/g, "").slice(0, 7),
                        )
                      }
                    />
                  </div>
                </div>
              </div>
              {newBookOpen && !readOnly && (
                <div className="flex flex-wrap items-end gap-2 rounded-md border border-black/10 bg-black/[0.02] p-2">
                  <div>
                    <Label>Nombre del talonario</Label>
                    <Input
                      className="mt-1 w-56"
                      value={newBookName}
                      onChange={(e) => setNewBookName(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label>Establ.</Label>
                    <Input
                      className="mt-1 w-16 text-center font-mono"
                      value={newBookEst}
                      onChange={(e) =>
                        setNewBookEst(
                          e.target.value.replace(/\D/g, "").slice(0, 3),
                        )
                      }
                    />
                  </div>
                  <div>
                    <Label>Punto</Label>
                    <Input
                      className="mt-1 w-16 text-center font-mono"
                      value={newBookPoint}
                      onChange={(e) =>
                        setNewBookPoint(
                          e.target.value.replace(/\D/g, "").slice(0, 3),
                        )
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    className="h-8 bg-teal-700 text-white hover:bg-teal-600"
                    onClick={() => void createBook()}
                  >
                    Crear talonario
                  </Button>
                </div>
              )}

              <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                <div>
                  <Label>Fecha</Label>
                  <DocumentDateInput
                    disabled={readOnly}
                    value={date}
                    onCommit={(nextDate) => {
                      if (nextDate === date) return;
                      setRateTouched(false);
                      setDate(nextDate);
                    }}
                  />
                </div>
                <div>
                  <Label>Moneda</Label>
                  <select
                    className="mt-1 h-8 w-32 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                    disabled={readOnly || isExisting}
                    value={currency}
                    onChange={(e) => {
                      setRateTouched(false);
                      setCurrency(e.target.value);
                      resetApplications();
                    }}
                  >
                    <option value="PYG">GUARANÍ</option>
                    <option value="USD">DÓLAR</option>
                    <option value="EUR">EURO</option>
                    <option value="BRL">REAL</option>
                    <option value="ARS">PESO ARG.</option>
                  </select>
                </div>
                <div>
                  <Label>Tasa de Cambio</Label>
                  <Input
                    className="mt-1 w-28 text-right font-mono text-[12px]"
                    disabled={readOnly || currency === "PYG"}
                    inputMode="decimal"
                    value={exchangeRate}
                    onChange={(e) => {
                      setRateTouched(true);
                      setExchangeRate(e.target.value);
                      setAsientoTouched(false);
                    }}
                    title={
                      currency === "PYG"
                        ? undefined
                        : "Tasa del día del pago (cotización de venta o la anterior inmediata)"
                    }
                  />
                </div>
                <div>
                  <Label>Valor Total</Label>
                  <MoneyInput
                    className="mt-1 w-40"
                    disabled={readOnly}
                    decimals={amountDec}
                    value={totalText}
                    onChange={(v) => {
                      setTotalText(v);
                      setAsientoTouched(false);
                    }}
                  />
                </div>
              </div>

              <div>
                <Label>Observación</Label>
                <textarea
                  className="mt-1 min-h-16 w-full max-w-3xl rounded-md border border-black/10 bg-white px-2 py-1.5 text-sm disabled:bg-black/[0.04]"
                  disabled={readOnly}
                  value={observation}
                  onChange={(e) => setObservation(e.target.value)}
                />
              </div>
            </div>
          )}

          {tab === "facturas" && (
            <div className="space-y-3">
              {!readOnly && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-8"
                  onClick={() => void openInvoiceFinder()}
                >
                  <Plus className="mr-1 h-4 w-4" />
                  Agregar Facturas
                </Button>
              )}
              <div className="overflow-auto rounded-md border border-black/10">
                <table className="w-full min-w-[40rem] text-left text-[12px]">
                  <thead className="bg-[oklch(0.93_0.02_230)] text-black/55">
                    <tr>
                      <th className="px-2 py-1.5 font-medium">Documento</th>
                      <th className="px-2 py-1.5 font-medium">Fecha</th>
                      <th className="px-2 py-1.5 text-right font-medium">
                        Total
                      </th>
                      <th className="px-2 py-1.5 text-right font-medium">
                        Saldo
                      </th>
                      <th className="w-44 px-2 py-1.5 text-right font-medium">
                        Importe
                      </th>
                      {!readOnly && <th className="w-10 px-2 py-1.5" />}
                    </tr>
                  </thead>
                  <tbody>
                    {apps.length === 0 ? (
                      <tr>
                        <td
                          colSpan={readOnly ? 5 : 6}
                          className="px-2 py-8 text-center text-black/40"
                        >
                          Sin facturas. Elegí el proveedor y usá «Agregar
                          Facturas».
                        </td>
                      </tr>
                    ) : (
                      apps.map((a) => {
                        const amount = parseMoneyInput(a.amount) ?? 0;
                        const over =
                          amount - a.balance > 0.009 && status === "DRAFT";
                        return (
                          <tr
                            key={a.invoiceId}
                            className={`border-t border-black/5 ${
                              selectedAppId === a.invoiceId ? "bg-sky-50" : ""
                            }`}
                            onClick={() => setSelectedAppId(a.invoiceId)}
                          >
                            <td className="px-2 py-1.5 font-mono">
                              {a.number || "—"}
                            </td>
                            <td className="px-2 py-1.5">
                              {a.date.split("-").reverse().join("/")}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono">
                              {formatInvoiceListAmount(
                                a.invoiceTotal,
                                currency,
                              )}
                            </td>
                            <td className="px-2 py-1.5 text-right font-mono">
                              {formatInvoiceListAmount(a.balance, currency)}
                            </td>
                            <td className="px-2 py-1">
                              <MoneyInput
                                className={`w-full ${over ? "border-rose-500" : ""}`}
                                disabled={readOnly}
                                decimals={amountDec}
                                value={a.amount}
                                onChange={(v) =>
                                  setApplicationAmount(a.invoiceId, v)
                                }
                              />
                            </td>
                            {!readOnly && (
                              <td className="px-1 py-1 text-right">
                                <Button
                                  type="button"
                                  className="h-7 w-7 bg-rose-600 p-0 text-white hover:bg-rose-500"
                                  title="Quitar factura"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeApplication(a.invoiceId);
                                  }}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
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
              <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
                <div>
                  <Label>Valor Otras Facturas</Label>
                  <MoneyInput
                    className="mt-1 w-44"
                    disabled={readOnly}
                    decimals={amountDec}
                    value={otherText}
                    onChange={(v) => {
                      setOtherText(v);
                      setAsientoTouched(false);
                    }}
                  />
                </div>
                <div>
                  <Label>Total</Label>
                  <div className={`mt-1 w-44 ${readonlyBox}`}>
                    {formatAmt(gridTotal)}
                  </div>
                </div>
                <div>
                  <Label>Diferencia</Label>
                  <div
                    className={`mt-1 w-44 ${readonlyBox} ${
                      Math.abs(difference) > 0.009
                        ? "border-rose-400 text-rose-700"
                        : ""
                    }`}
                  >
                    {formatAmt(difference)}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-black/45">
                Solo se listan facturas de compra contabilizadas del mismo
                proveedor y moneda con saldo pendiente. Al contabilizar el recibo,
                cada importe se descuenta del saldo de su factura.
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
            !apps.some((a) => a.invoiceId === inv.id),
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
            header: "Fecha - Condición - Saldo",
            value: (inv) =>
              `${inv.date.split("-").reverse().join("/")} - ${
                inv.cash ? "CON" : "CRE"
              } - ${formatInvoiceListAmount(inv.balance, inv.currency)}`,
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

function PurchasePaymentsWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [rows, setRows] = useState<ReceiptRow[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [query, setQuery] = useState("");

  async function reload() {
    if (!companyId) return;
    const [rRes, partyRes, accRes] = await Promise.all([
      fetch(`/api/purchase-payments?companyId=${companyId}`),
      fetch(`/api/parties?companyId=${companyId}&reference=1`),
      fetch(`/api/accounts?companyId=${companyId}&reference=1`),
    ]);
    const rData = await rRes.json();
    const partyData = await partyRes.json();
    const accData = await accRes.json();
    setRows(rData.receipts || []);
    setParties(partyData.parties || []);
    setAccounts(accData.accounts || []);
  }

  useEffect(() => {
    if (!loading && companyId) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, loading]);

  useOnInvoicesChanged(() => {
    if (companyId) void reload();
  });

  function openNew() {
    openWindow({
      id: "recibo-pago-nuevo",
      title: "Agregar nuevo recibo de pago",
      kind: "form",
      content: (
        <PaymentDetail
          companyId={companyId!}
          parties={parties}
          accounts={accounts}
          onCancel={() => closeWindow("recibo-pago-nuevo")}
          onSaved={() => {
            closeWindow("recibo-pago-nuevo");
            void reload();
          }}
          onPartiesChanged={() => void reload()}
        />
      ),
    });
  }

  function openRow(row: ReceiptRow) {
    const id = `recibo-pago-${row.id}`;
    openWindow({
      id,
      title: `Recibo de pago · ${row.number || "borrador"}`,
      kind: "form",
      content: (
        <PaymentDetail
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

  async function removeRow(row: ReceiptRow) {
    if (row.status !== "DRAFT") return;
    if (!confirm("¿Eliminar este recibo en borrador?")) return;
    const res = await fetch(`/api/purchase-payments/${row.id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      await showAppAlert(data.error || "No se pudo eliminar el recibo.", {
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
        r.applications.map((a) => a.number).join(" "),
        journalStatusLabel(r.status),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, query]);

  return (
    <RecordsChrome
      title="Recibos · Pagos"
      onNew={openNew}
      toolbar={
        <RecordsSearch placeholder="Buscar recibos…" onSearch={setQuery} />
      }
    >
      <RecordsHint>
        El recibo paga una o más facturas de compra del mismo proveedor y moneda.
        Al contabilizar, el importe aplicado baja el saldo de cada factura; en
        moneda extranjera la diferencia de cambio va a ganancias (08.05) o
        pérdidas (13.04). Solo se anula lo contabilizado.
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
      id: "recibos-pagos",
      title: "Recibos · Pagos",
      kind: "list",
      maximized: true,
      content: <PurchasePaymentsWorkspace />,
    }),
    !loading && Boolean(companyId),
  );
  return null;
}
