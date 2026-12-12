"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Pencil, Plus, QrCode } from "lucide-react";
import { useInvoiceExchangeRate } from "@/hooks/use-invoice-exchange-rate";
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
import { invoiceSettlement } from "@/lib/invoice-settlement";
import {
  FORM_145_OPTIONS,
  SALE_STAMP_TYPES,
  SALE_TYPES,
  buildSaleJournalLines,
  deriveSaleAmounts,
  isElectronicStamp,
  normalizeCdc,
  normalizeInvoiceNumber,
  saleGross,
  saleAmountsInGuaranies,
  saleMode,
  saleTotal,
  saleTotalGs,
  requiresCdc,
  validateCdc,
} from "@/lib/sales";
import {
  documentCodesForSaleStampType,
  formatStampChoice,
  isStampActiveOn,
  padStampPart,
} from "@/lib/stamps";
import {
  salePresetsForMode,
  resolveSalePresetTemplates,
  type CompanyPresetRoleValue,
} from "@/lib/company-presets";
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

type SaleLine = {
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

type SaleRow = {
  id: string;
  date: string;
  partyId: string | null;
  party: PartyOpt | null;
  cdc: string | null;
  stampType: string | null;
  documentType: string | null;
  saleType: string | null;
  timbrado: string | null;
  number: string | null;
  series: string | null;
  currency: string;
  exchangeRate: number;
  form145: string | null;
  base10: number;
  vat10: number;
  base5: number;
  vat5: number;
  exempt: number;
  rounding: number;
  merchandiseCost: number;
  total: number;
  settledAmount?: number;
  balance?: number;
  creditTotal?: number;
  cash: boolean;
  dueDate: string | null;
  installments: number | null;
  observation: string | null;
  status: string;
  journalId: string | null;
  journalNumber: number | null;
  lines: SaleLine[];
};

const columns: ColumnDef<SaleRow>[] = [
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
    header: "Cliente",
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
    key: "settledAmount",
    header: "Cobrado",
    cell: (r) => formatInvoiceListAmount(r.settledAmount ?? 0, r.currency),
    sortValue: (r) => r.settledAmount ?? 0,
    filterValue: (r) =>
      `${formatInvoiceListAmount(r.settledAmount ?? 0, r.currency)} ${r.currency || "PYG"}`,
  },
  {
    key: "balance",
    header: "Saldo",
    cell: (r) => formatInvoiceListAmount(r.balance ?? 0, r.currency),
    sortValue: (r) => r.balance ?? 0,
    filterValue: (r) =>
      `${formatInvoiceListAmount(r.balance ?? 0, r.currency)} ${r.currency || "PYG"}`,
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

function linesToDraft(lines: SaleLine[]): DraftLine[] {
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
    const needsParty = Boolean(acc?.requiresAuxiliary) || l.credit > 0;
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

type StampOpt = {
  id: string;
  number: string;
  documentTypeCode: string;
  establishmentNumber: string;
  expeditionPointCode: string;
  validFrom: string;
  validTo: string | null;
  forInvoicing: boolean;
  decommissioned: boolean;
};

/**
 * Ficha de venta existente: siempre abre en vista; Editar pasa a modo edición.
 * Alta nueva arranca directo en edición.
 */
function SaleDetail({
  companyId,
  parties,
  accounts,
  stamps,
  initial,
  onSaved,
  onCancel,
  onPartiesChanged,
}: {
  companyId: string;
  parties: PartyOpt[];
  accounts: AccountOpt[];
  stamps: StampOpt[];
  initial?: SaleRow | null;
  onSaved: () => void;
  onCancel: () => void;
  onPartiesChanged?: () => void;
}) {
  const isNew = !initial?.id;
  const [mode, setMode] = useState<"view" | "edit">(isNew ? "edit" : "view");
  const [row, setRow] = useState<SaleRow | null>(initial ?? null);

  async function reloadRow() {
    if (!row?.id) return null;
    const res = await fetch(`/api/sales/${row.id}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.sale) return null;
    setRow(data.sale as SaleRow);
    return data.sale as SaleRow;
  }

  useOnInvoicesChanged(() => {
    if (mode === "view") void reloadRow();
  });

  return (
    <SaleEditor
      key={`${row?.id || "new"}-${mode}`}
      companyId={companyId}
      parties={parties}
      accounts={accounts}
      stamps={stamps}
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

function SaleEditor({
  companyId,
  parties,
  accounts,
  stamps,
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
  stamps: StampOpt[];
  initial?: SaleRow | null;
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
  const customers = allParties.filter(
    (p) =>
      p.kind === "CUSTOMER" ||
      p.kind === "BOTH" ||
      extraParties.some((extra) => extra.id === p.id),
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
  const [documentType] = useState(initial?.documentType || "FACTURA");
  const [saleType, setSaleType] = useState(
    initial?.saleType || "BIENES_SERVICIOS",
  );
  const [timbrado, setTimbrado] = useState(initial?.timbrado || "");
  const [stampId, setStampId] = useState("");
  const [number, setNumber] = useState(initial?.number || "");
  const [series, setSeries] = useState(initial?.series || "");
  const [cdc, setCdc] = useState(initial?.cdc || "");
  const [cdcMsg, setCdcMsg] = useState<string | null>(null);
  const [cash, setCash] = useState(initial?.cash ?? true);
  const [dueDate, setDueDate] = useState(
    initial?.dueDate || initial?.date || new Date().toISOString().slice(0, 10),
  );
  const [installments, setInstallments] = useState(
    String(initial?.installments ?? 1),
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
  useInvoiceExchangeRate({
    companyId,
    currency,
    date,
    kind: "SALE",
    readOnly:
      Boolean(initial?.id && initial.status !== "DRAFT") || viewMode,
    keepInitialRate: Boolean(initial?.id),
    skipLookup: rateTouched || keepSavedRate,
    setExchangeRate,
  });
  const amountDec = moneyDecimalsForCurrency(currency);
  const formatAmt = (n: number) =>
    currency === "PYG"
      ? formatPyg(n)
      : formatMoneyDisplay(n, { decimals: amountDec });
  const [form145, setForm145] = useState(initial?.form145 || "ORIGINAL");
  // Grav. en pantalla = monto con IVA incluido (neto+IVA guardados en BD).
  const initialDec = moneyDecimalsForCurrency(initial?.currency || "PYG");
  const [base10, setBase10] = useState(
    formatMoneyDisplay((initial?.base10 ?? 0) + (initial?.vat10 ?? 0), {
      decimals: initialDec,
    }),
  );
  const [base5, setBase5] = useState(
    formatMoneyDisplay((initial?.base5 ?? 0) + (initial?.vat5 ?? 0), {
      decimals: initialDec,
    }),
  );
  const [exempt, setExempt] = useState(
    formatMoneyDisplay(initial?.exempt ?? 0, { decimals: initialDec }),
  );
  const [rounding, setRounding] = useState(
    formatMoneyDisplay(initial?.rounding ?? 0, { decimals: initialDec }),
  );
  const [merchandiseCost, setMerchandiseCost] = useState(
    formatMoneyDisplay(initial?.merchandiseCost ?? 0, {
      decimals: initialDec,
    }),
  );

  useEffect(() => {
    const reformat = (s: string) => {
      const n = parseMoneyInput(s);
      return n == null ? s : formatMoneyDisplay(n, { decimals: amountDec });
    };
    setBase10((v) => reformat(v));
    setBase5((v) => reformat(v));
    setExempt((v) => reformat(v));
    setRounding((v) => reformat(v));
    setMerchandiseCost((v) => reformat(v));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amountDec]);
  const [observation, setObservation] = useState(initial?.observation || "");
  const [journalDraft, setJournalDraft] = useState<DraftLine[]>(
    linesToDraft(initial?.lines || []),
  );
  const [asientoTouched, setAsientoTouched] = useState(
    Boolean(initial?.lines?.length),
  );
  const [companyPresetRows, setCompanyPresetRows] = useState<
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

  const selectedParty =
    customers.find((p) => p.id === partyId) ||
    (initial?.party && initial.party.id === partyId ? initial.party : null);

  const activeStamps = useMemo(() => {
    const codes = documentCodesForSaleStampType(stampType);
    return stamps.filter(
      (s) =>
        codes.includes(s.documentTypeCode) && isStampActiveOn(s, date),
    );
  }, [stamps, stampType, date]);

  const matchedStampId = useMemo(() => {
    if (stampId && activeStamps.some((s) => s.id === stampId)) return stampId;
    const normalized = normalizeInvoiceNumber(number);
    const parts = normalized?.split("-");
    const found = stamps.find((s) => {
      if (s.number !== timbrado) return false;
      if (!parts) return true;
      return (
        padStampPart(s.establishmentNumber) === parts[0] &&
        padStampPart(s.expeditionPointCode) === parts[1]
      );
    });
    return found?.id || "";
  }, [stampId, activeStamps, stamps, timbrado, number]);

  function applyStamp(id: string) {
    setStampId(id);
    const stamp = stamps.find((s) => s.id === id);
    if (!stamp) {
      setTimbrado("");
      return;
    }
    setTimbrado(stamp.number);
    const est = padStampPart(stamp.establishmentNumber);
    const point = padStampPart(stamp.expeditionPointCode);
    const normalized = normalizeInvoiceNumber(number);
    const seq = normalized ? normalized.split("-")[2] : "";
    setNumber(seq ? `${est}-${point}-${seq}` : `${est}-${point}-`);
  }

  const partySuggestions = useMemo(() => {
    const q = partyDoc.trim().toLowerCase();
    if (!q || q.length < 1) return [];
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
  }, [partyDoc, customers]);

  function applyParty(p: PartyOpt) {
    setPartyId(p.id);
    setPartyDoc(p.document);
    setPartySuggestOpen(false);
    setAsientoTouched(false);
  }

  async function openNewParty() {
    const winId = `persona-nueva-desde-venta-${Date.now()}`;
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
          defaultKind="CUSTOMER"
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
            setPartyDoc(saved.document);
            closeWindow(winId);
            onPartiesChanged?.();
          }}
        />
      ),
    });
  }

  function proposeAsientoFromCompany(force = false) {
    if (!partyId) {
      if (!asientoTouched || force) {
        setJournalDraft([]);
        setProposeInfo(null);
      }
      return;
    }
    if (asientoTouched && !force) return;
    if (saleTotal(amounts) <= 0) {
      if (!asientoTouched || force) {
        setJournalDraft([]);
        setProposeInfo(
          "Ingresá importes en el encabezado para proponer el asiento.",
        );
      }
      return;
    }

    const mode = saleMode(cash);
    let presets = companyPresetRows
      .filter((l) => l.mode === mode && l.accountId)
      .map((l) => {
        const acc =
          imputable.find((a) => a.id === l.accountId) ||
          (l.account
            ? {
                id: l.account.id,
                code: l.account.code,
                name: l.account.name,
                requiresAuxiliary: l.account.requiresAuxiliary,
              }
            : null);
        return {
          role: l.role as CompanyPresetRoleValue,
          accountId: l.accountId,
          account: acc,
        };
      });

    if (!presets.length) {
      presets = salePresetsForMode(
        resolveSalePresetTemplates(imputable),
        mode,
      )
        .filter((l) => l.accountId)
        .map((l) => ({
          role: l.role,
          accountId: l.accountId,
          account: imputable.find((a) => a.id === l.accountId) || null,
        }));
    }

    const rate =
      currency === "PYG"
        ? 1
        : parseMoneyInput(exchangeRate) ??
          Number(String(exchangeRate).replace(",", ".")) ??
          0;
    const built = buildSaleJournalLines({
      presets,
      amounts: saleAmountsInGuaranies(amounts, currency, rate || 1),
      partyId,
    });
    if ("error" in built) {
      setProposeInfo(built.error);
      if (force) setJournalDraft([]);
      return;
    }
    setJournalDraft(
      built.lines.map((l) => ({
        key: newKey(),
        accountId: l.accountId,
        debit: l.debit,
        credit: l.credit,
        transactionNumber: "",
      })),
    );
    setProposeInfo(
      `Asiento propuesto desde Empresa (${cash ? "contado" : "crédito"}).`,
    );
    if (force) setAsientoTouched(false);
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
      setPartyId(exact.id);
      setPartyDoc(exact.document);
      setPartySuggestOpen(false);
      setAsientoTouched(false);
      return;
    }
    if (partyId) {
      const current = customers.find((p) => p.id === partyId);
      if (current && current.document.toLowerCase() !== trimmed) {
        setPartyId("");
      }
    }
  }

  const amounts = useMemo(() => {
    return deriveSaleAmounts({
      base10: parseMoneyInput(base10) ?? 0,
      base5: parseMoneyInput(base5) ?? 0,
      exempt: parseMoneyInput(exempt) ?? 0,
      rounding: parseMoneyInput(rounding) ?? 0,
    });
  }, [base10, base5, exempt, rounding]);

  useEffect(() => {
    if (!companyId) {
      setCompanyPresetRows([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      const res = await fetch(`/api/companies/${companyId}`);
      const data = await res.json().catch(() => ({}));
      if (cancelled) return;
      if (!res.ok) {
        setCompanyPresetRows([]);
        return;
      }
      setCompanyPresetRows(data.company?.presetLines || []);
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const journalBoot = useRef(
    Boolean(initial?.lines?.length) && (initial?.currency || "PYG") === "PYG",
  );
  useEffect(() => {
    if (journalBoot.current) {
      journalBoot.current = false;
      return;
    }
    proposeAsientoFromCompany(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    partyId,
    cash,
    amounts,
    companyPresetRows,
    imputable,
    exchangeRate,
    currency,
  ]);

  const gross = saleGross(amounts);
  const total = saleTotal(amounts);
  const settlement = invoiceSettlement({
    total,
    cash,
    settledAmount: initial?.settledAmount ?? 0,
    creditTotal: initial?.creditTotal ?? 0,
  });
  const rateForTotal =
    currency === "PYG"
      ? 1
      : parseMoneyInput(exchangeRate) ??
        Number(String(exchangeRate).replace(",", ".")) ??
        1;
  const totalGs = saleTotalGs(amounts, rateForTotal || 1);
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
      date,
      partyId,
      stampType,
      documentType,
      saleType,
      timbrado: timbrado.trim(),
      stampId: stampId || null,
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
      form145,
      base10: amounts.base10,
      vat10: amounts.vat10,
      base5: amounts.base5,
      vat5: amounts.vat5,
      exempt: amounts.exempt,
      rounding: amounts.rounding,
      merchandiseCost: parseMoneyInput(merchandiseCost) ?? 0,
      cash,
      dueDate: cash ? null : dueDate || null,
      installments: cash
        ? null
        : Math.max(1, Number.parseInt(installments || "1", 10) || 1),
      observation: observation.trim() || null,
      lines: journalLines.length >= 2 ? journalLines : undefined,
    };
  }

  async function save(andPost = false) {
    if (!timbrado.trim() || !matchedStampId) {
      await showAlert("Seleccioná un timbrado activo.", {
        title: "Timbrado requerido",
        tone: "error",
      });
      return;
    }
    if (!cash && !dueDate) {
      await showAlert("Indicá la fecha de vencimiento de la cuota.", {
        title: "Vencimiento requerido",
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
      isExisting ? `/api/sales/${initial!.id}` : "/api/sales",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExisting
            ? {
                date: body.date,
                partyId: body.partyId,
                stampType: body.stampType,
                documentType: body.documentType,
                saleType: body.saleType,
                timbrado: body.timbrado,
                stampId: body.stampId,
                number: body.number,
                series: body.series,
                cdc: body.cdc,
                currency: body.currency,
                exchangeRate: body.exchangeRate,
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
                merchandiseCost: body.merchandiseCost,
                lines: body.lines,
              }
            : body,
        ),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      await showAlert(data.error || "No se pudo guardar la venta.", {
        title: "No se pudo guardar",
        tone: "error",
      });
      return;
    }
    setStatus(data.sale.status);
    setJournalNumber(data.sale.journalNumber);
    if (andPost && isExisting) {
      await runAction("post", data.sale.id);
      return;
    }
    if (andPost && !isExisting) {
      await showAlert("Registro aprobado correctamente.", {
        title: "Aprobación confirmada",
        tone: "success",
      });
    } else {
      await showAlert("La venta se guardó correctamente.", {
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
    const res = await fetch(`/api/sales/${id}`, {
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
    setStatus(data.sale.status);
    setJournalNumber(data.sale.journalNumber);
    if (action === "unpost") {
      setJournalDraft(linesToDraft(data.sale.lines || []));
      setAsientoTouched(Boolean(data.sale.lines?.length));
      await showAlert("La venta volvió a estado borrador.", {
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
      await showAlert("La venta fue anulada.", {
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
              onClick={() => proposeAsientoFromCompany(true)}
            >
              Regenerar desde Empresa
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
            ? `Venta · ${journalStatusLabel(status)}${
                journalNumber != null ? ` · Asiento ${journalNumber}` : ""
              }`
            : "Registrar Nueva Venta"
        }
        tabs={[
          { id: "encabezado", label: "Encabezado" },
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
                    className="mt-1 w-36 h-8 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                    disabled={readOnly}
                    value={stampType}
                    onChange={(e) => setStampType(e.target.value)}
                  >
                    {SALE_STAMP_TYPES.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label>Timbrado</Label>
                  <select
                    className="mt-1 h-8 w-44 rounded-md border border-black/10 bg-white px-2 py-0 font-mono text-[12px]"
                    disabled={readOnly}
                    value={matchedStampId}
                    onChange={(e) => applyStamp(e.target.value)}
                  >
                    <option value="">
                      {activeStamps.length
                        ? "Seleccionar…"
                        : "Sin timbrados activos"}
                    </option>
                    {activeStamps.map((s) => (
                      <option key={s.id} value={s.id}>
                        {formatStampChoice(s)}
                      </option>
                    ))}
                    {matchedStampId &&
                      !activeStamps.some((s) => s.id === matchedStampId) &&
                      stamps
                        .filter((s) => s.id === matchedStampId)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {formatStampChoice(s)}
                          </option>
                        ))}
                  </select>
                </div>
                <div>
                  <Label>Tipo de venta</Label>
                  <select
                    className="mt-1 w-52 h-8 rounded-md border border-black/10 bg-white px-2 py-0 text-sm"
                    disabled={readOnly}
                    value={saleType}
                    onChange={(e) => setSaleType(e.target.value)}
                  >
                    {SALE_TYPES.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label>Factura</Label>
                  <InvoiceNumberInput
                    className="!w-40"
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
                <div className="shrink-0 pb-1">
                  <Label>Condición</Label>
                  <div className="mt-2 flex gap-3 text-sm">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        disabled={readOnly}
                        checked={cash}
                        onChange={() => {
                          setCash(true);
                          setAsientoTouched(false);
                        }}
                      />
                      Contado
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input
                        type="radio"
                        disabled={readOnly}
                        checked={!cash}
                        onChange={() => {
                          setCash(false);
                          setAsientoTouched(false);
                          if (!dueDate) setDueDate(date);
                          if (!installments) setInstallments("1");
                        }}
                      />
                      Crédito
                    </label>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                <div className="min-w-0 flex-1 basis-[28rem]">
                  <Label>Cliente</Label>
                  <div className="relative mt-1 flex min-w-0 flex-wrap items-center gap-2">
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
                        // defer close so click on suggestion registers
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
                      className="w-16 shrink-0"
                      readOnly
                      value={selectedParty?.docType || "RUC"}
                    />
                    <Input
                      className="min-w-[14rem] flex-1"
                      readOnly
                      value={selectedParty?.name || ""}
                      placeholder="Nombre"
                    />
                    {!readOnly && (
                      <>
                        <LookupButton
                          title="Buscar cliente"
                          onClick={() => setPartyFinder(true)}
                        />
                        <AddRecordButton
                          title="Nueva persona"
                          onClick={() => void openNewParty()}
                        />
                      </>
                    )}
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
                <div>
                  <Label>Fecha</Label>
                  <Input
                    className="mt-1 w-36"
                    type="date"
                    disabled={readOnly}
                    value={date}
                    onChange={(e) => {
                      setRateTouched(false);
                      setDate(e.target.value);
                      if (!cash && !dueDate) setDueDate(e.target.value);
                    }}
                  />
                </div>
                {!cash && (
                  <>
                    <div className="shrink-0">
                      <Label>Fecha Vencimiento</Label>
                      <Input
                        className="mt-1 w-36"
                        type="date"
                        disabled={readOnly}
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                      />
                    </div>
                    <div className="shrink-0">
                      <Label>Cuota</Label>
                      <Input
                        className="mt-1 w-16 text-right font-mono text-[12px]"
                        disabled={readOnly}
                        inputMode="numeric"
                        value={installments}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, "");
                          setInstallments(digits);
                        }}
                        onBlur={() => {
                          const n = Number.parseInt(installments || "0", 10);
                          setInstallments(String(n >= 1 ? n : 1));
                        }}
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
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
                  <Label>Cambio</Label>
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
                        : "Tasa de compra de la cotización (o anterior inmediata)"
                    }
                  />
                </div>
                <div>
                  <Label>Total GS</Label>
                  <div className="mt-1 flex h-8 w-36 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]">
                    {formatPyg(totalGs)}
                  </div>
                </div>
                <div>
                  <Label>Costo Merc.</Label>
                  <MoneyInput
                    className="mt-1 w-36"
                    disabled={readOnly}
                    decimals={amountDec}
                    value={merchandiseCost}
                    onChange={setMerchandiseCost}
                  />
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
                        disabled={readOnly}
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
                  <div className="flex items-center gap-2">
                    <Label className="w-28 shrink-0">Cobrado</Label>
                    <div className="flex h-8 w-32 shrink-0 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px]">
                      {formatAmt(settlement.settledAmount)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Label className="w-28 shrink-0">Saldo</Label>
                    <div className="flex h-8 w-32 shrink-0 items-center justify-end rounded-md border border-black/10 bg-black/[0.04] px-2 font-mono text-[12px] font-semibold">
                      {formatAmt(settlement.balance)}
                    </div>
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

          {tab === "asiento" && renderAsientoTab()}

        </div>
      </RecordFormShell>

      <RecordFinderModal
        open={partyFinder}
        onOpenChange={setPartyFinder}
        title="Buscar cliente"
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

function SalesWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [rows, setRows] = useState<SaleRow[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [stamps, setStamps] = useState<StampOpt[]>([]);
  const [query, setQuery] = useState("");

  async function reload() {
    if (!companyId) return;
    const [pRes, partyRes, accRes, stampRes] = await Promise.all([
      fetch(`/api/sales?companyId=${companyId}`),
      fetch(`/api/parties?companyId=${companyId}`),
      fetch(`/api/accounts?companyId=${companyId}`),
      fetch(`/api/stamps?companyId=${companyId}&forSale=1`),
    ]);
    const pData = await pRes.json();
    const partyData = await partyRes.json();
    const accData = await accRes.json();
    const stampData = await stampRes.json();
    setRows(pData.sales || []);
    setParties(partyData.parties || []);
    setAccounts(accData.accounts || []);
    setStamps(stampData.stamps || []);
  }

  useOnInvoicesChanged(() => {
    if (companyId) void reload();
  });

  useEffect(() => {
    if (!loading && companyId) void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, loading]);

  function openNew() {
    openWindow({
      id: "venta-nueva",
      title: "Registrar Nueva Venta",
      kind: "form",
      content: (
        <SaleDetail
          companyId={companyId!}
          parties={parties}
          accounts={accounts}
          stamps={stamps}
          onCancel={() => closeWindow("venta-nueva")}
          onSaved={() => {
            closeWindow("venta-nueva");
            void reload();
          }}
          onPartiesChanged={() => void reload()}
        />
      ),
    });
  }

  function openRow(row: SaleRow, _edit = false) {
    const id = `venta-${row.id}`;
    // Siempre abre en modo vista; Editar / Contabilizar / Anular según estado.
    openWindow({
      id,
      title: `Venta · ${row.number || "borrador"}`,
      kind: "form",
      content: (
        <SaleDetail
          companyId={companyId!}
          parties={parties}
          accounts={accounts}
          stamps={stamps}
          initial={row}
          onPartiesChanged={() => void reload()}
          onCancel={() => closeWindow(id)}
          onSaved={() => {
            closeWindow(id);
            void reload();
          }}
        />
      ),
    });
  }

  async function removeRow(row: SaleRow) {
    if (row.status !== "DRAFT") return;
    if (!confirm("¿Eliminar esta venta en borrador?")) return;
    const res = await fetch(`/api/sales/${row.id}`, { method: "DELETE" });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      await showAppAlert(data.error || "No se pudo eliminar la venta.", {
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
      title="Facturas · Ventas"
      onNew={openNew}
      toolbar={
        <RecordsSearch placeholder="Buscar ventas…" onSearch={setQuery} />
      }
    >
      <RecordsHint>
        Gravadas con IVA incluido: el sistema desglosa neto e IVA para el
        asiento. Al cargar cliente e importes se propone desde los modelos de
        Empresa (contado/crédito). Contabilizar aprueba; solo se anula lo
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
      id: "facturas-ventas",
      title: "Facturas · Ventas",
      kind: "list",
      maximized: true,
      content: <SalesWorkspace />,
    }),
    !loading && Boolean(companyId),
  );
  return null;
}
