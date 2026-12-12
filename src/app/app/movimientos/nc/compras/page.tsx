"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useInvoiceExchangeRate } from "@/hooks/use-invoice-exchange-rate";
import { Minus, Pencil, Plus, QrCode } from "lucide-react";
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
import { InvoiceNumberInput } from "@/components/summa/invoice-number-input";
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
import { notifyInvoicesChanged, useOnInvoicesChanged } from "@/lib/invoice-events";
import {
  FORM_120_OPTIONS,
  FORM_145_OPTIONS,
  PURCHASE_STAMP_TYPES,
  buildPurchaseJournalLines,
} from "@/lib/purchases";
import {
  PURCHASE_CREDIT_NOTE_TYPES,
  creditNoteExchangeDifference,
  stampRequiresDueDate,
} from "@/lib/purchase-credit-notes";
import {
  derivePurchaseAmounts,
  isElectronicStamp,
  normalizeCdc,
  normalizeInvoiceNumber,
  purchaseGross,
  purchaseTotal,
  purchaseTotalGs,
  requiresCdc,
  validateCdc,
  type AnnexF120Line,
} from "@/lib/purchases";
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

type DraftLine = {
  key: string;
  accountId: string;
  debit: number;
  credit: number;
  transactionNumber: string;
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
  dueDate: string | null;
  installments: number | null;
  form120: string | null;
  form145: string | null;
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
  total: number;
  remaining: number;
  appliedNoteIds?: string[];
};

type PurchaseRow = {
  relatedVoucherId: string | null;
  creditNoteType?: string | null;
  relatedInvoice: {
    id: string;
    number: string | null;
    timbrado: string | null;
    date: string;
    total: number;
    currency: string;
    exchangeRate?: number;
    base10?: number;
    vat10?: number;
    base5?: number;
    vat5?: number;
    exempt?: number;
  } | null;
  id: string;
  date: string;
  partyId: string | null;
  party: PartyOpt | null;
  cdc: string | null;
  stampType: string | null;
  documentType: string | null;
  timbrado: string | null;
  number: string | null;
  series: string | null;
  currency: string;
  exchangeRate: number;
  form120: string | null;
  form145: string | null;
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
  rounding: number;
  total: number;
  cash: boolean;
  dueDate: string | null;
  installments: number | null;
  observation: string | null;
  annexF120: AnnexF120Line[] | null;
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
    key: "invoice",
    header: "Factura",
    cell: (r) => r.relatedInvoice?.number || "—",
    sortValue: (r) => r.relatedInvoice?.number || "",
    filterValue: (r) => r.relatedInvoice?.number || "",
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
    cell: (r) => formatInvoiceListAmount(r.total, r.currency),
    sortValue: (r) => r.total,
    filterValue: (r) =>
      `${formatInvoiceListAmount(r.total, r.currency)} ${r.currency || "PYG"}`,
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

function newKey() {
  return `k-${Math.random().toString(36).slice(2, 9)}`;
}

function linesToDraft(lines: PurchaseLine[]): DraftLine[] {
  return lines
    .filter((l) => l.debit > 0 || l.credit > 0)
    .map((l) => ({
      key: l.id || newKey(),
      accountId: l.accountId,
      debit: l.debit,
      credit: l.credit,
      transactionNumber: "",
    }));
}

function draftToJournalLines(
  draft: DraftLine[],
  partyId: string,
  accounts: AccountOpt[],
) {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const out: Array<{
    accountId: string;
    partyId: string | null;
    debit: number;
    credit: number;
    memo: string;
  }> = [];
  for (const l of draft) {
    if (!l.accountId) continue;
    if ((l.debit > 0 && l.credit > 0) || (l.debit <= 0 && l.credit <= 0)) {
      continue;
    }
    const acc = byId.get(l.accountId);
    const needsParty =
      Boolean(acc?.requiresAuxiliary) || l.credit > 0 || l.debit > 0;
    out.push({
      accountId: l.accountId,
      partyId: needsParty ? partyId : null,
      debit: l.debit > 0 ? l.debit : 0,
      credit: l.credit > 0 ? l.credit : 0,
      memo: "",
    });
  }
  return out;
}

/**
 * Ficha de compra existente: siempre abre en vista; Editar pasa a modo edición.
 * Alta nueva arranca directo en edición.
 */
function PurchaseDetail({
  companyId,
  parties,
  accounts,
  invoices,
  initial,
  onSaved,
  onCancel,
  onPartiesChanged,
}: {
  companyId: string;
  parties: PartyOpt[];
  accounts: AccountOpt[];
  invoices: InvoiceOpt[];
  initial?: PurchaseRow | null;
  onSaved: () => void;
  onCancel: () => void;
  onPartiesChanged?: () => void;
}) {
  const isNew = !initial?.id;
  const [mode, setMode] = useState<"view" | "edit">(isNew ? "edit" : "view");
  const [row, setRow] = useState<PurchaseRow | null>(initial ?? null);

  async function reloadRow() {
    if (!row?.id) return null;
    const res = await fetch(`/api/purchase-credit-notes/${row.id}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.creditNote) return null;
    setRow(data.creditNote as PurchaseRow);
    return data.creditNote as PurchaseRow;
  }

  return (
    <PurchaseEditor
      key={`${row?.id || "new"}-${mode}`}
      companyId={companyId}
      parties={parties}
      accounts={accounts}
      invoices={invoices}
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

function PurchaseEditor({
  companyId,
  parties,
  accounts,
  invoices,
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
  invoices: InvoiceOpt[];
  initial?: PurchaseRow | null;
  /** Registro existente abierto en consulta (campos bloqueados). */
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
  const suppliers = allParties.filter(
    (p) => p.kind === "SUPPLIER" || p.kind === "BOTH",
  );
  const imputable = useMemo(
    () => accounts.filter((a) => a.type === "IMPUTABLE"),
    [accounts],
  );

  const [tab, setTab] = useState("encabezado");
  const [date, setDate] = useState(
    initial?.date || new Date().toISOString().slice(0, 10),
  );
  const [partyId, setPartyId] = useState(initial?.partyId || "");
  const [partyDoc, setPartyDoc] = useState(initial?.party?.document || "");
  const [partySuggestOpen, setPartySuggestOpen] = useState(false);
  const [stampType, setStampType] = useState(
    initial?.stampType || "ELECTRONICO",
  );
  const [relatedVoucherId, setRelatedVoucherId] = useState(
    initial?.relatedVoucherId || "",
  );
  const [creditNoteType, setCreditNoteType] = useState(
    initial?.creditNoteType || "DEVOLUCION",
  );
  const [invoiceFinder, setInvoiceFinder] = useState(false);
  const [timbrado, setTimbrado] = useState(initial?.timbrado || "");
  const [number, setNumber] = useState(initial?.number || "");
  const [series, setSeries] = useState(initial?.series || "");
  const [cdc, setCdc] = useState(initial?.cdc || "");
  const [cdcMsg, setCdcMsg] = useState<string | null>(null);
  const [cash, setCash] = useState(initial?.cash ?? true);
  const [dueDate, setDueDate] = useState(
    initial?.dueDate || initial?.date || new Date().toISOString().slice(0, 10),
  );
  const [installments, setInstallments] = useState(
    String(initial?.installments ?? (initial?.cash === false ? 1 : "")),
  );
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
  const [form120, setForm120] = useState(initial?.form120 || "DIRECTO");
  const [form145, setForm145] = useState(initial?.form145 || "ORIGINAL");
  // Grav. en pantalla = monto con IVA incluido (neto+IVA guardados en BD).
  const amountDecimals = moneyDecimalsForCurrency(
    initial?.currency || "PYG",
  );
  const [base10, setBase10] = useState(
    formatMoneyDisplay((initial?.base10 ?? 0) + (initial?.vat10 ?? 0), {
      decimals: amountDecimals,
    }),
  );
  const [base5, setBase5] = useState(
    formatMoneyDisplay((initial?.base5 ?? 0) + (initial?.vat5 ?? 0), {
      decimals: amountDecimals,
    }),
  );
  const [exempt, setExempt] = useState(
    formatMoneyDisplay(initial?.exempt ?? 0, { decimals: amountDecimals }),
  );
  const [rounding, setRounding] = useState(
    formatMoneyDisplay(initial?.rounding ?? 0, { decimals: amountDecimals }),
  );
  const [observation, setObservation] = useState(initial?.observation || "");
  const [annex, setAnnex] = useState<AnnexF120Line[]>(
    initial?.annexF120?.length
      ? initial.annexF120
      : [{ concept: "", base10: 0, base5: 0, exempt: 0 }],
  );
  const [journalDraft, setJournalDraft] = useState<DraftLine[]>(
    linesToDraft(initial?.lines || []),
  );
  const [asientoTouched, setAsientoTouched] = useState(
    Boolean(initial?.lines?.length),
  );
  const [partyPresetRows, setPartyPresetRows] = useState<
    Array<{
      mode: string;
      role: string;
      accountId: string;
      account: {
        id: string;
        code: string;
        name: string;
        requiresAuxiliary?: boolean;
      } | null;
    }>
  >([]);
  const [proposeInfo, setProposeInfo] = useState<string | null>(null);
  const [draftAccountId, setDraftAccountId] = useState("");
  const [draftDebit, setDraftDebit] = useState("");
  const [draftCredit, setDraftCredit] = useState("");
  const [draftTxn, setDraftTxn] = useState("");
  const [selectedLineKey, setSelectedLineKey] = useState<string | null>(null);
  /** Si está seteado, el + aplica cambios sobre esa fila en lugar de agregar. */
  const [editingLineKey, setEditingLineKey] = useState<string | null>(null);
  const [partyFinder, setPartyFinder] = useState(false);
  const [accountFinder, setAccountFinder] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(initial?.status || "DRAFT");
  const [journalNumber, setJournalNumber] = useState(initial?.journalNumber);
  // Vista = consulta; edición solo con Editar (borrador) o alta nueva.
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
  const amountDec = moneyDecimalsForCurrency(currency);
  const formatAmt = (n: number) =>
    currency === "PYG"
      ? formatPyg(n)
      : formatMoneyDisplay(n, { decimals: amountDec });

  useEffect(() => {
    const reformat = (s: string) => {
      const n = parseMoneyInput(s);
      return n == null ? s : formatMoneyDisplay(n, { decimals: amountDec });
    };
    setBase10((v) => reformat(v));
    setBase5((v) => reformat(v));
    setExempt((v) => reformat(v));
    setRounding((v) => reformat(v));
    // Solo al cambiar moneda (amountDec).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amountDec]);

  const selectedParty =
    suppliers.find((p) => p.id === partyId) ||
    (initial?.party && initial.party.id === partyId ? initial.party : null);

  const partySuggestions = useMemo(() => {
    const q = partyDoc.trim().toLowerCase();
    if (!q || q.length < 1) return [];
    const digits = q.replace(/\D/g, "");
    return suppliers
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
  }, [partyDoc, suppliers]);

  function applyParty(p: PartyOpt) {
    setPartyId(p.id);
    setPartyDoc(p.document);
    setPartySuggestOpen(false);
    setAsientoTouched(false);
    if (relatedVoucherId) {
      const linked = invoices.find((inv) => inv.id === relatedVoucherId);
      if (linked && linked.partyId !== p.id) {
        setRelatedVoucherId("");
        setBase10(formatMoneyDisplay(0, { decimals: amountDec }));
        setBase5(formatMoneyDisplay(0, { decimals: amountDec }));
        setExempt(formatMoneyDisplay(0, { decimals: amountDec }));
      }
    }
  }

  async function openNewParty() {
    const winId = `persona-nueva-desde-compra-${Date.now()}`;
    let chartAccounts = accounts;
    try {
      const res = await fetch(`/api/accounts?companyId=${companyId}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.accounts) && data.accounts.length) {
        chartAccounts = data.accounts;
      }
    } catch {
      // usa cuentas imputables ya cargadas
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
            setExtraParties((xs) => [...xs.filter((p) => p.id !== opt.id), opt]);
            applyParty(opt);
            closeWindow(winId);
            onPartiesChanged?.();
          }}
        />
      ),
    });
  }

  function proposeAsientoFromParty(force = false) {
    if (!partyId || !relatedVoucherId) {
      if (!asientoTouched || force) {
        setJournalDraft([]);
        setProposeInfo(
          relatedVoucherId
            ? null
            : "Elegí la factura de compra para proponer el asiento.",
        );
      }
      return;
    }
    if (asientoTouched && !force) return;
    if (purchaseTotal(amounts) <= 0) {
      if (!asientoTouched || force) {
        setJournalDraft([]);
        setProposeInfo(
          "Ingresá importes en el encabezado para proponer el asiento.",
        );
      }
      return;
    }

    const rate =
      currency === "PYG"
        ? 1
        : parseMoneyInput(exchangeRate) ??
          Number(String(exchangeRate).replace(",", ".")) ??
          0;
    void fetch("/api/purchase-credit-notes/proposal", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId,
        relatedVoucherId,
        creditNoteType,
        partyId,
        currency,
        exchangeRate: rate || 1,
        base10: amounts.base10,
        vat10: amounts.vat10,
        base5: amounts.base5,
        vat5: amounts.vat5,
        exempt: amounts.exempt,
        rounding: amounts.rounding,
      }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setProposeInfo(data.error || "No se pudo proponer el asiento.");
          if (force) setJournalDraft([]);
          return;
        }
        const lines = (data.lines || []) as Array<{
          accountId: string;
          debit: number;
          credit: number;
        }>;
        setJournalDraft(
          lines.map((l) => ({
            key: newKey(),
            accountId: l.accountId,
            debit: l.debit,
            credit: l.credit,
            transactionNumber: "",
          })),
        );
        setProposeInfo(
          creditNoteType === "DESCUENTO"
            ? "Asiento de descuento: acredita la cuenta de ganancia configurada en Empresa y el IVA de la factura."
            : "Asiento de devolución: revierte el asiento de la factura por el importe de la nota.",
        );
        if (force) setAsientoTouched(false);
      })
      .catch(() => {
        setProposeInfo("No se pudo proponer el asiento.");
      });
  }

  function onPartyDocChange(value: string) {
    setPartyDoc(value);
    setPartySuggestOpen(true);
    const trimmed = value.trim().toLowerCase();
    const digits = trimmed.replace(/\D/g, "");
    const exact = suppliers.find((p) => {
      const doc = p.document.toLowerCase();
      const docDigits = p.document.replace(/\D/g, "");
      return doc === trimmed || (digits.length >= 5 && docDigits === digits);
    });
    if (exact) {
      setPartyId(exact.id);
      setPartyDoc(exact.document);
      setPartySuggestOpen(false);
      setAsientoTouched(false);
      return;
    }
    if (partyId) {
      const current = suppliers.find((p) => p.id === partyId);
      if (current && current.document.toLowerCase() !== trimmed) {
        setPartyId("");
      }
    }
  }

  const amounts = useMemo(() => {
    return derivePurchaseAmounts({
      base10: parseMoneyInput(base10) ?? 0,
      base5: parseMoneyInput(base5) ?? 0,
      exempt: parseMoneyInput(exempt) ?? 0,
      rounding: parseMoneyInput(rounding) ?? 0,
    });
  }, [base10, base5, exempt, rounding]);

  useEffect(() => {
    if (!partyId) {
      setPartyPresetRows([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const res = await fetch(`/api/parties/${partyId}`);
      const data = await res.json().catch(() => ({}));
      if (cancelled) return;
      if (!res.ok) {
        setPartyPresetRows([]);
        return;
      }
      setPartyPresetRows(data.party?.presetLines || []);
    })();
    return () => {
      cancelled = true;
    };
  }, [partyId]);

  const journalBoot = useRef(
    Boolean(initial?.lines?.length) && (initial?.currency || "PYG") === "PYG",
  );
  useEffect(() => {
    if (journalBoot.current) {
      journalBoot.current = false;
      return;
    }
    if (currency !== "PYG") {
      proposeAsientoFromParty(true);
      return;
    }
    proposeAsientoFromParty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    partyId,
    cash,
    amounts,
    partyPresetRows,
    asientoTouched,
    imputable,
    exchangeRate,
    currency,
    relatedVoucherId,
    creditNoteType,
  ]);

  const gross = purchaseGross(amounts);
  const total = purchaseTotal(amounts);
  const rateForTotal =
    currency === "PYG"
      ? 1
      : parseMoneyInput(exchangeRate) ??
        Number(String(exchangeRate).replace(",", ".")) ??
        1;
  const totalGs = purchaseTotalGs(amounts, rateForTotal || 1);
  const totalIva = amounts.vat10 + amounts.vat5;

  const debeSum = journalDraft.reduce((s, l) => s + (l.debit || 0), 0);
  const haberSum = journalDraft.reduce((s, l) => s + (l.credit || 0), 0);
  const diff = Math.round((debeSum - haberSum) * 100) / 100;

  const electronic = isElectronicStamp(stampType);

  function verifyCdc() {
    const err = validateCdc(cdc);
    setCdcMsg(err || "CDC con formato válido (44 dígitos).");
    if (!err) setCdc(normalizeCdc(cdc));
  }

  function clearJournalDraftForm() {
    setDraftAccountId("");
    setDraftDebit("");
    setDraftCredit("");
    setDraftTxn("");
    setEditingLineKey(null);
  }

  function beginEditJournalLine(line: DraftLine) {
    setSelectedLineKey(line.key);
    setEditingLineKey(line.key);
    setDraftAccountId(line.accountId);
    setDraftDebit(line.debit > 0 ? String(line.debit) : "");
    setDraftCredit(line.credit > 0 ? String(line.credit) : "");
    setDraftTxn(line.transactionNumber || "");
  }

  function addJournalLine() {
    const debit = Number(draftDebit || 0);
    const credit = Number(draftCredit || 0);
    if (!draftAccountId) return;
    if ((debit > 0 && credit > 0) || (debit <= 0 && credit <= 0)) return;
    setAsientoTouched(true);
    const nextLine: DraftLine = {
      key: editingLineKey || newKey(),
      accountId: draftAccountId,
      debit: debit > 0 ? debit : 0,
      credit: credit > 0 ? credit : 0,
      transactionNumber: draftTxn.trim(),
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
    const normalized = normalizeInvoiceNumber(number) || number.trim();
    const journalLines = draftToJournalLines(journalDraft, partyId, imputable);
    return {
      companyId,
      relatedVoucherId,
      creditNoteType,
      date,
      partyId,
      stampType,
      documentType: "NOTA_CREDITO",
      timbrado: timbrado.trim(),
      number: normalized,
      series: series.trim() || null,
      cdc: normalizeCdc(cdc) || null,
      currency: currency.trim().toUpperCase() || "PYG",
      exchangeRate:
        currency.trim().toUpperCase() === "PYG"
          ? 1
          : parseMoneyInput(exchangeRate) ??
            Number(String(exchangeRate).replace(",", ".")) ??
            1,
      form120,
      form145,
      base10: amounts.base10,
      vat10: amounts.vat10,
      base5: amounts.base5,
      vat5: amounts.vat5,
      exempt: amounts.exempt,
      rounding: amounts.rounding,
      cash,
      dueDate: stampRequiresDueDate(stampType) ? dueDate || null : null,
      installments: cash
        ? null
        : Math.max(1, Number.parseInt(installments || "1", 10) || 1),
      observation: observation.trim() || null,
      annexF120:
        form120 === "DISCRIMINADO"
          ? annex.filter((l) => l.concept.trim())
          : null,
      lines: journalLines.length >= 2 ? journalLines : undefined,
    };
  }

  async function save(andPost = false) {
    if (stampRequiresDueDate(stampType) && !dueDate) {
      await showAlert("Indicá la fecha de vencimiento del timbrado.", {
        title: "Falta el vencimiento",
        tone: "error",
      });
      return;
    }
    setSaving(true);
    const body = {
      ...payload(),
      ...(andPost && !isExisting ? { post: true } : {}),
    };
    if (body.lines && body.lines.length < 2) {
      setSaving(false);
      setTab("asiento");
      await showAlert("Completá el Asiento (al menos 2 líneas, Debe = Haber).", {
        title: "Asiento incompleto",
        tone: "error",
      });
      return;
    }
    const res = await fetch(
      isExisting
        ? `/api/purchase-credit-notes/${initial!.id}`
        : "/api/purchase-credit-notes",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExisting
            ? {
                date: body.date,
                partyId: body.partyId,
                relatedVoucherId: body.relatedVoucherId,
                creditNoteType: body.creditNoteType,
                stampType: body.stampType,
                documentType: body.documentType,
                timbrado: body.timbrado,
                number: body.number,
                series: body.series,
                cdc: body.cdc,
                currency: body.currency,
                exchangeRate: body.exchangeRate,
                form120: body.form120,
                form145: body.form145,
                base10: body.base10,
                vat10: body.vat10,
                base5: body.base5,
                vat5: body.vat5,
                exempt: body.exempt,
                rounding: body.rounding,
                cash: body.cash,
                dueDate: body.dueDate,
                installments: body.installments,
                observation: body.observation,
                annexF120: body.annexF120,
                lines: body.lines,
              }
            : body,
        ),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      await showAlert(data.error || "No se pudo guardar la nota de crédito.", {
        title: "No se pudo guardar",
        tone: "error",
      });
      return;
    }
    setStatus(data.creditNote.status);
    setJournalNumber(data.creditNote.journalNumber);
    notifyInvoicesChanged();
    if (andPost && isExisting) {
      await runAction("post", data.creditNote.id);
      return;
    }
    if (andPost && !isExisting) {
      await showAlert("Registro aprobado correctamente.", {
        title: "Aprobación confirmada",
        tone: "success",
      });
    } else {
      await showAlert("La nota de crédito se guardó correctamente.", {
        title: "Guardado confirmado",
        tone: "success",
      });
    }
    onSaved();
  }

  async function runAction(
    action: "post" | "unpost" | "void",
    id = initial?.id,
  ) {
    if (!id) return;
    setBusy(true);
    const res = await fetch(`/api/purchase-credit-notes/${id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json();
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
    setStatus(data.creditNote.status);
    setJournalNumber(data.creditNote.journalNumber);
    notifyInvoicesChanged();
    if (action === "unpost") {
      setJournalDraft(linesToDraft(data.creditNote.lines || []));
      setAsientoTouched(Boolean(data.creditNote.lines?.length));
      await showAlert("La nota de crédito volvió a estado borrador.", {
        title: "Descontabilización confirmada",
        tone: "success",
      });
      return;
    }
    if (action === "post") {
      await showAlert("Registro aprobado correctamente.", {
        title: "Aprobación confirmada",
        tone: "success",
      });
    } else {
      await showAlert("La nota de crédito fue anulada.", {
        title: "Anulación confirmada",
        tone: "success",
      });
    }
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
              <Input
                className="mt-1 w-28 text-right font-mono text-[12px]"
                inputMode="decimal"
                value={draftDebit}
                onChange={(e) => {
                  setDraftDebit(e.target.value);
                  if (e.target.value) setDraftCredit("");
                }}
              />
            </div>
            <div>
              <Label>Haber</Label>
              <Input
                className="mt-1 w-28 text-right font-mono text-[12px]"
                inputMode="decimal"
                value={draftCredit}
                onChange={(e) => {
                  setDraftCredit(e.target.value);
                  if (e.target.value) setDraftDebit("");
                }}
              />
            </div>
            <div>
              <Label>Nº Transacción</Label>
              <Input
                className="mt-1 w-28 font-mono text-[12px]"
                value={draftTxn}
                onChange={(e) => setDraftTxn(e.target.value)}
              />
            </div>
            <div className="flex gap-1 pb-0.5">
              <Button
                type="button"
                className="h-9 w-9 bg-sky-600 p-0 text-white hover:bg-sky-500"
                onClick={addJournalLine}
                title={editingLineKey ? "Aplicar cambios" : "Agregar"}
              >
                <Plus className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                className="h-9 w-9 bg-rose-600 p-0 text-white hover:bg-rose-500"
                onClick={removeSelectedLine}
                title="Quitar"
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
                <th className="px-2 py-1.5 font-medium">Debe</th>
                <th className="px-2 py-1.5 font-medium">Haber</th>
                <th className="px-2 py-1.5 font-medium">Nº Transacción</th>
                {!readOnly && (
                  <th className="w-12 px-2 py-1.5 font-medium"> </th>
                )}
              </tr>
            </thead>
            <tbody>
              {journalDraft.length === 0 ? (
                <tr>
                  <td
                    colSpan={readOnly ? 5 : 6}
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
                      onClick={() => {
                        if (readOnly) return;
                        setSelectedLineKey(l.key);
                      }}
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
                      <td className="px-2 py-1.5 font-mono">
                        {l.transactionNumber || "—"}
                      </td>
                      {!readOnly && (
                        <td className="px-1 py-1 text-right">
                          <Button
                            type="button"
                            variant="outline"
                            className="h-7 w-7 p-0"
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
        <div className="flex flex-wrap gap-4 text-[12px]">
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
              className={`font-mono ${diff !== 0 ? "text-rose-600" : ""}`}
            >
              {formatPyg(diff)}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!readOnly && (
            <Button
              type="button"
              variant="outline"
              className="h-8 text-[12px]"
              onClick={() => proposeAsientoFromParty(true)}
            >
              Regenerar asiento
            </Button>
          )}
          {proposeInfo && (
            <p className="text-[11px] text-black/55">{proposeInfo}</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <RecordFormShell
        badge={
          isExisting
            ? `Nota de crédito · ${journalStatusLabel(status)}${
                journalNumber != null ? ` · Asiento ${journalNumber}` : ""
              }`
            : "Registrar Nueva Nota de crédito"
        }
        tabs={[
          { id: "encabezado", label: "Encabezado" },
          { id: "facturas", label: "Facturas" },
          { id: "asiento", label: "Asiento" },
          { id: "anexo-f120", label: "Anexo F120" },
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
              {electronic && (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1 basis-[28rem]">
                    <Label>CDC</Label>
                    <Input
                      className="mt-1 w-full font-mono text-[12px]"
                      disabled={readOnly}
                      value={cdc}
                      onChange={(e) => {
                        setCdc(e.target.value);
                        setCdcMsg(null);
                      }}
                      placeholder="44 dígitos del CDC electrónico"
                    />
                  </div>
                  {!readOnly && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-8"
                        onClick={verifyCdc}
                      >
                        Verificar
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-8"
                        title="Lectura QR (próximamente)"
                        onClick={() =>
                          setCdcMsg(
                            "La lectura por QR se habilitará en una próxima versión.",
                          )
                        }
                      >
                        <QrCode className="h-4 w-4" />
                        <span className="ml-1">QR</span>
                      </Button>
                    </>
                  )}
                  {cdcMsg && (
                    <p
                      className={`w-full text-[12px] ${
                        cdcMsg.includes("válido")
                          ? "text-teal-700"
                          : "text-rose-600"
                      }`}
                    >
                      {cdcMsg}
                    </p>
                  )}
                  {requiresCdc(stampType) && !cdc && (
                    <p className="w-full text-[11px] text-black/45">
                      Electrónico requiere CDC verificado.
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                <div>
                  <Label>Tipo timb.</Label>
                  <select
                    className="mt-1 w-48 h-8 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                    disabled={readOnly}
                    value={stampType}
                    onChange={(e) => {
                      const next = e.target.value;
                      setStampType(next);
                      if (stampRequiresDueDate(next) && !dueDate) setDueDate(date);
                    }}
                  >
                    {PURCHASE_STAMP_TYPES.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label>Timbrado</Label>
                  <Input
                    className="mt-1 w-24 font-mono text-[12px]"
                    disabled={readOnly}
                    inputMode="numeric"
                    maxLength={8}
                    value={timbrado}
                    onChange={(e) => setTimbrado(e.target.value)}
                  />
                </div>
                {stampRequiresDueDate(stampType) && (
                  <div className="shrink-0">
                    <Label>Vencimiento</Label>
                    <Input
                      className="mt-1 w-32"
                      type="date"
                      required
                      disabled={readOnly}
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                    />
                  </div>
                )}
                <div>
                  <Label>Causa N.C.</Label>
                  <select
                    className="mt-1 w-40 h-8 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                    disabled={readOnly}
                    value={creditNoteType}
                    onChange={(e) => setCreditNoteType(e.target.value)}
                  >
                    {PURCHASE_CREDIT_NOTE_TYPES.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label>Nro. de N.C.</Label>
                  <InvoiceNumberInput
                    className="w-40"
                    disabled={readOnly}
                    value={number}
                    onChange={setNumber}
                  />
                </div>
                <div>
                  <Label>Serie</Label>
                  <Input
                    className="mt-1 w-20"
                    disabled={readOnly}
                    value={series}
                    onChange={(e) => setSeries(e.target.value)}
                  />
                </div>
                <div className="shrink-0">
                  <Label>Fecha</Label>
                  <Input
                    className="mt-1 w-32"
                    type="date"
                    disabled={readOnly}
                    value={date}
                    onChange={(e) => {
                      setRateTouched(false);
                      setDate(e.target.value);
                      if (stampRequiresDueDate(stampType) && !dueDate) {
                        setDueDate(e.target.value);
                      }
                    }}
                  />
                </div>
              </div>

              <div className="flex w-full flex-nowrap items-end gap-x-2">
                <div className="relative min-w-0 flex-1">
                  <Label>Proveedor</Label>
                  <div className="mt-1 flex min-w-0 flex-nowrap items-center gap-1.5">
                    <Input
                      className="w-28 shrink-0 font-mono text-[12px]"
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
                  {partySuggestOpen && partySuggestions.length > 0 && !readOnly && (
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
              </div>

              <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                <div>
                  <Label>Formulario 120</Label>
                  <select
                    className="mt-1 w-36 h-8 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                    disabled={readOnly}
                    value={form120}
                    onChange={(e) => setForm120(e.target.value)}
                  >
                    {FORM_120_OPTIONS.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label>Formulario 145</Label>
                  <select
                    className="mt-1 w-36 h-8 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                    disabled={readOnly}
                    value={form145}
                    onChange={(e) => setForm145(e.target.value)}
                  >
                    {FORM_145_OPTIONS.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label>Moneda</Label>
                  <select
                    className="mt-1 w-32 h-8 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                    disabled={readOnly}
                    value={currency}
                    onChange={(e) => {
                      setRateTouched(false);
                      setCurrency(e.target.value);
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
                    className="mt-1 w-24 text-right font-mono text-[12px]"
                    disabled={readOnly || currency === "PYG"}
                    inputMode="decimal"
                    value={exchangeRate}
                    onChange={(e) => {
                      setRateTouched(true);
                      setExchangeRate(e.target.value);
                    }}
                    title={
                      currency === "PYG"
                        ? undefined
                        : "Tasa de venta de la cotización (o anterior inmediata)"
                    }
                  />
                </div>
                <div>
                  <Label>Total GS</Label>
                  <div className="mt-1 flex h-8 w-36 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]">
                    {formatPyg(totalGs)}
                  </div>
                </div>
              </div>

              <div className="grid max-w-3xl grid-cols-1 justify-start gap-x-3 gap-y-2 sm:grid-cols-[auto_auto]">
                <div className="space-y-2">
                  {(
                    [
                      ["Grav. 10%", base10, setBase10],
                      ["Grav. 05%", base5, setBase5],
                      ["Exentas", exempt, setExempt],
                    ] as const
                  ).map(([label, value, setter]) => (
                    <div key={label} className="flex items-center gap-2">
                      <Label className="w-24 shrink-0">{label}</Label>
                      <MoneyInput
                        className="w-36"
                        disabled
                        decimals={amountDec}
                        value={value}
                        onChange={setter}
                      />
                    </div>
                  ))}
                  <p className="text-[11px] text-black/45">
                    Gravadas con IVA incluido; el asiento separa neto e IVA.
                    {currency !== "PYG"
                      ? " En moneda extranjera podés cargar decimales (coma)."
                      : ""}
                  </p>
                  <div className="flex items-center gap-2">
                    <Label className="w-24 shrink-0">Valor Bruto</Label>
                    <div className="flex h-8 w-36 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]">
                      {formatAmt(gross)}
                    </div>
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Label className="w-28 shrink-0">I.V.A. 10%</Label>
                    <div className="flex h-8 w-36 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]">
                      {formatAmt(amounts.vat10)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Label className="w-28 shrink-0">I.V.A. 05%</Label>
                    <div className="flex h-8 w-36 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]">
                      {formatAmt(amounts.vat5)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Label className="w-28 shrink-0">Total I.V.A.</Label>
                    <div className="flex h-8 w-36 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]">
                      {formatAmt(totalIva)}
                    </div>
                  </div>
                  <div className="flex flex-nowrap items-center gap-2">
                    <Label className="w-28 shrink-0">Valor Total</Label>
                    <div className="flex h-8 w-32 shrink-0 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px] font-semibold">
                      {formatAmt(total)}
                    </div>
                    <Label className="ml-2 shrink-0">Redondeo</Label>
                    <MoneyInput
                      className="w-24 shrink-0"
                      disabled={readOnly}
                      allowNegative
                      decimals={amountDec}
                      value={rounding}
                      onChange={setRounding}
                    />
                  </div>
                </div>
              </div>

              <div>
                <Label>Observación</Label>
                <Input
                  className="mt-1 w-full max-w-3xl"
                  disabled={readOnly}
                  value={observation}
                  onChange={(e) => setObservation(e.target.value)}
                />
              </div>
            </div>
          )}

          {tab === "facturas" && (() => {
            const linked = invoices.find((inv) => inv.id === relatedVoucherId);
            const saved = initial?.relatedInvoice;
            const invoiceNumber = linked?.number || saved?.number || "";
            const invoiceTotal = linked?.total ?? saved?.total ?? 0;
            const invoiceRate = linked?.exchangeRate ?? saved?.exchangeRate ?? 1;
            const invoiceCurrency = linked?.currency || saved?.currency || currency;
            const invBase10 = linked?.base10 ?? saved?.base10 ?? 0;
            const invVat10 = linked?.vat10 ?? saved?.vat10 ?? 0;
            const invBase5 = linked?.base5 ?? saved?.base5 ?? 0;
            const invVat5 = linked?.vat5 ?? saved?.vat5 ?? 0;
            const invExempt = linked?.exempt ?? saved?.exempt ?? 0;
            const noteRate =
              currency.trim().toUpperCase() === "PYG"
                ? 1
                : parseMoneyInput(exchangeRate) ??
                  Number(String(exchangeRate).replace(",", ".")) ??
                  1;
            const fxDiff = creditNoteExchangeDifference({
              total,
              noteRate,
              invoiceRate,
              currency,
            });
            const moneyBox = (value: number) => (
              <div className="flex h-8 w-32 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]">
                {formatAmt(value)}
              </div>
            );
            return (
              <div className="space-y-3">
                <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                  <div>
                    <Label>Factura</Label>
                    <div className="mt-1 flex items-center gap-1.5">
                      <Input
                        className="w-44 font-mono text-[12px]"
                        readOnly
                        value={invoiceNumber}
                        placeholder="Factura de compra"
                      />
                      {!readOnly && (
                        <LookupButton
                          title="Buscar factura de compra"
                          onClick={() => {
                            if (!partyId) {
                              void showAlert(
                                "Seleccioná el proveedor de la nota de crédito.",
                                {
                                  title: "Falta el proveedor",
                                  tone: "error",
                                },
                              );
                              return;
                            }
                            setInvoiceFinder(true);
                          }}
                        />
                      )}
                    </div>
                  </div>
                  <div>
                    <Label>Total Fact.</Label>
                    <div className="mt-1">{moneyBox(invoiceTotal)}</div>
                  </div>
                  <div>
                    <Label>Moneda</Label>
                    <Input
                      className="mt-1 w-20"
                      readOnly
                      value={invoiceCurrency === "PYG" ? "GS" : invoiceCurrency}
                    />
                  </div>
                  <div>
                    <Label>Tasa</Label>
                    <Input
                      className="mt-1 w-24 text-right font-mono text-[12px]"
                      readOnly
                      value={String(invoiceRate)}
                    />
                  </div>
                </div>

                {!relatedVoucherId && (
                  <p className="text-sm text-black/55">
                    Elegí la factura de compra contabilizada que corrige esta nota.
                  </p>
                )}

                <div className="space-y-2">
                  {(
                    [
                      ["Grav. 10%", base10, setBase10, invBase10 + invVat10],
                      ["Grav. 05%", base5, setBase5, invBase5 + invVat5],
                      ["Exentas", exempt, setExempt, invExempt],
                    ] as const
                  ).map(([label, value, setter, invoiceAmount]) => (
                    <div key={label} className="flex flex-wrap items-center gap-2">
                      <Label className="w-24 shrink-0">{label}</Label>
                      <MoneyInput
                        className="w-36"
                        disabled={readOnly || !relatedVoucherId || invoiceAmount <= 0.009}
                        decimals={amountDec}
                        value={value}
                        onChange={(next) => {
                          const parsed = parseMoneyInput(next);
                          if (parsed != null && parsed > invoiceAmount) {
                            setter(
                              formatMoneyDisplay(invoiceAmount, {
                                decimals: amountDec,
                              }),
                            );
                            return;
                          }
                          setter(next);
                        }}
                      />
                      {moneyBox(invoiceAmount)}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
                  <div>
                    <Label>Total N.C.</Label>
                    <div className="mt-1">{moneyBox(total)}</div>
                  </div>
                  <div>
                    <Label>I.V.A. 10%</Label>
                    <div className="mt-1">{moneyBox(amounts.vat10)}</div>
                  </div>
                  <div>
                    <Label>I.V.A. 05%</Label>
                    <div className="mt-1">{moneyBox(amounts.vat5)}</div>
                  </div>
                  <div>
                    <Label>Total I.V.A.</Label>
                    <div className="mt-1">{moneyBox(totalIva)}</div>
                  </div>
                  <div>
                    <Label>I.V.A. factura</Label>
                    <div className="mt-1">{moneyBox(invVat10 + invVat5)}</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
                  <div>
                    <Label>Nota</Label>
                    <div className="mt-1">{moneyBox(total)}</div>
                  </div>
                  <div>
                    <Label>Facturas</Label>
                    <div className="mt-1">{moneyBox(relatedVoucherId ? total : 0)}</div>
                  </div>
                  <div>
                    <Label>Diferencia de Cambio</Label>
                    <div className="mt-1">{moneyBox(fxDiff)}</div>
                  </div>
                </div>
              </div>
            );
          })()}

          {tab === "asiento" && renderAsientoTab()}

          {tab === "anexo-f120" && (
            <div className="space-y-3">
              {form120 !== "DISCRIMINADO" ? (
                <p className="text-sm text-black/55">
                  El Anexo F120 aplica cuando Formulario 120 es{" "}
                  <strong>Discriminado</strong>. Ahora está en{" "}
                  {FORM_120_OPTIONS.find((o) => o.code === form120)?.label ||
                    form120}
                  .
                </p>
              ) : (
                <>
                  <p className="text-[12px] text-black/50">
                    Detallá los conceptos. Las sumas de Grav. 10%, Grav. 5% y
                    Exentas deben coincidir con el encabezado.
                  </p>
                  <div className="overflow-auto rounded-md border border-black/10">
                    <table className="w-full min-w-[40rem] text-left text-[12px]">
                      <thead className="bg-[oklch(0.93_0.02_230)] text-black/55">
                        <tr>
                          <th className="px-2 py-1.5 font-medium">Concepto</th>
                          <th className="px-2 py-1.5 font-medium">Grav. 10%</th>
                          <th className="px-2 py-1.5 font-medium">Grav. 5%</th>
                          <th className="px-2 py-1.5 font-medium">Exentas</th>
                          <th className="px-2 py-1.5 font-medium" />
                        </tr>
                      </thead>
                      <tbody>
                        {annex.map((row, idx) => (
                          <tr key={idx} className="border-t border-black/5">
                            <td className="px-2 py-1">
                              <Input
                                className="h-8"
                                disabled={readOnly}
                                value={row.concept}
                                onChange={(e) => {
                                  const next = [...annex];
                                  next[idx] = {
                                    ...row,
                                    concept: e.target.value,
                                  };
                                  setAnnex(next);
                                }}
                              />
                            </td>
                            {(
                              ["base10", "base5", "exempt"] as const
                            ).map((field) => (
                              <td key={field} className="px-2 py-1">
                                <Input
                                  className="h-8 w-28 text-right font-mono"
                                  disabled={readOnly}
                                  inputMode="decimal"
                                  value={String(row[field])}
                                  onChange={(e) => {
                                    const next = [...annex];
                                    next[idx] = {
                                      ...row,
                                      [field]: Number(e.target.value || 0),
                                    };
                                    setAnnex(next);
                                  }}
                                />
                              </td>
                            ))}
                            <td className="px-2 py-1">
                              {!readOnly && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  className="h-8 px-2 text-rose-600"
                                  onClick={() =>
                                    setAnnex((xs) =>
                                      xs.filter((_, i) => i !== idx),
                                    )
                                  }
                                >
                                  Quitar
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!readOnly && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setAnnex((xs) => [
                          ...xs,
                          { concept: "", base10: 0, base5: 0, exempt: 0 },
                        ])
                      }
                    >
                      + Línea anexo
                    </Button>
                  )}
                </>
              )}
            </div>
          )}

        </div>
      </RecordFormShell>

      <RecordFinderModal
        open={invoiceFinder}
        onOpenChange={setInvoiceFinder}
        title="Buscar factura de compra"
        filterPlaceholder="Número, timbrado o proveedor…"
        rows={invoices.filter((inv) => {
          const appliedElsewhere = (inv.appliedNoteIds || []).some(
            (noteId) => noteId !== initial?.id,
          );
          return (
            Boolean(partyId) &&
            inv.partyId === partyId &&
            inv.currency === currency &&
            !appliedElsewhere &&
            (inv.remaining > 0.009 || inv.id === relatedVoucherId)
          );
        })}
        getRowId={(inv) => inv.id}
        columns={[
          {
            key: "number",
            header: "Número",
            value: (inv) => inv.number || "",
            sortValue: (inv) => inv.number || "",
          },
          {
            key: "date",
            header: "Fecha",
            value: (inv) => inv.date.split("-").reverse().join("/"),
            sortValue: (inv) => inv.date,
          },
          {
            key: "party",
            header: "Proveedor",
            value: (inv) => inv.party?.name || "",
            sortValue: (inv) => inv.party?.name || "",
          },
          {
            key: "remaining",
            header: "Saldo",
            value: (inv) => formatInvoiceListAmount(inv.remaining, inv.currency),
            sortValue: (inv) => inv.remaining,
          },
        ]}
        onSelect={(inv) => {
          setRelatedVoucherId(inv.id);
          if (inv.partyId) {
            const supplier = suppliers.find((p) => p.id === inv.partyId);
            if (supplier) applyParty(supplier);
            else {
              setPartyId(inv.partyId);
              setPartyDoc(inv.party?.document || "");
            }
          }
          setCurrency(inv.currency || "PYG");
          const invoiceDecimals = moneyDecimalsForCurrency(inv.currency || "PYG");
          setBase10(
            formatMoneyDisplay(inv.base10 + inv.vat10, {
              decimals: invoiceDecimals,
            }),
          );
          setBase5(
            formatMoneyDisplay(inv.base5 + inv.vat5, {
              decimals: invoiceDecimals,
            }),
          );
          setExempt(
            formatMoneyDisplay(inv.exempt, { decimals: invoiceDecimals }),
          );
          setExchangeRate(String(inv.exchangeRate ?? 1));
          setRateTouched(true);
          setCash(inv.cash);
          if (!inv.cash) {
            setInstallments(String(inv.installments ?? 1));
          }
          if (inv.form120) setForm120(inv.form120);
          if (inv.form145) setForm145(inv.form145);
          setAsientoTouched(false);
          setInvoiceFinder(false);
        }}
      />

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

function PurchasesWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [rows, setRows] = useState<PurchaseRow[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [invoices, setInvoices] = useState<InvoiceOpt[]>([]);
  const [query, setQuery] = useState("");

  async function reload() {
    if (!companyId) return;
    const [pRes, partyRes, accRes, invRes] = await Promise.all([
      fetch(`/api/purchase-credit-notes?companyId=${companyId}`),
      fetch(`/api/parties?companyId=${companyId}`),
      fetch(`/api/accounts?companyId=${companyId}`),
      fetch(`/api/purchase-credit-notes?companyId=${companyId}&invoicesFor=`),
    ]);
    const pData = await pRes.json();
    const partyData = await partyRes.json();
    const accData = await accRes.json();
    const invData = await invRes.json();
    setRows(pData.creditNotes || []);
    setParties(partyData.parties || []);
    setAccounts(accData.accounts || []);
    setInvoices(invData.invoices || []);
  }

  useEffect(() => {
    if (!loading && companyId) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, loading]);

  function openNew() {
    openWindow({
      id: "nc-compra-nueva",
      title: "Registrar Nueva Nota de crédito",
      kind: "form",
      content: (
        <PurchaseDetail
          companyId={companyId!}
          parties={parties}
          accounts={accounts}
          invoices={invoices}
          onCancel={() => closeWindow("nc-compra-nueva")}
          onSaved={() => {
            closeWindow("nc-compra-nueva");
            void reload();
          }}
          onPartiesChanged={() => void reload()}
        />
      ),
    });
  }

  function openRow(row: PurchaseRow, _edit = false) {
    const id = `nc-compra-${row.id}`;
    // Siempre abre en modo vista; Editar / Contabilizar / Anular según estado.
    openWindow({
      id,
      title: `Nota de crédito · ${row.number || "borrador"}`,
      kind: "form",
      content: (
        <PurchaseDetail
          companyId={companyId!}
          parties={parties}
          accounts={accounts}
          invoices={invoices}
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

  async function removeRow(row: PurchaseRow) {
    if (row.status !== "DRAFT") return;
    if (!confirm("¿Eliminar esta nota de crédito en borrador?")) return;
    const res = await fetch(`/api/purchase-credit-notes/${row.id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      await showAppAlert(data.error || "No se pudo eliminar la nota de crédito.", {
        title: "No se pudo eliminar",
        tone: "error",
      });
      return;
    }
    notifyInvoicesChanged();
    void reload();
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => {
      const hay = [
        r.number,
        r.relatedInvoice?.number,
        r.timbrado,
        r.cdc,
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
      title="Notas de crédito · Compras"
      onNew={openNew}
      toolbar={
        <RecordsSearch placeholder="Buscar notas de crédito…" onSearch={setQuery} />
      }
    >
      <RecordsHint>
        Gravadas con IVA incluido: el sistema desglosa neto e IVA para el
        asiento. La nota se vincula a una factura de compra contabilizada y
        no puede superar su saldo. Contabilizar aprueba; solo se anula lo
        contabilizado.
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
      id: "nc-compras",
      title: "Notas de crédito · Compras",
      kind: "list",
      maximized: true,
      content: <PurchasesWorkspace />,
    }),
    !loading && Boolean(companyId),
  );
  return null;
}
