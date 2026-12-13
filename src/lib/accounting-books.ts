import { DOCUMENT_TYPES, type AccountingBook, type LedgerMode } from "@/lib/accounting-book-options";
import { journalKindLabel, journalOriginLabel } from "@/lib/journal-kinds";
import { PURCHASE_DOCUMENT_TYPES } from "@/lib/purchases";
import { formatBookDate } from "@/lib/purchase-vat-book";

type BookParty = { name: string; document: string };

type Line = {
  accountId: string; code: string; name: string; partyId: string | null;
  memo: string | null; debit: number; credit: number; party?: BookParty | null;
};
export type BookEntry = {
  id: string; number: number | null; date: string; kind: string; origin: string;
  memo: string | null; partyId: string | null; party?: BookParty | null; lines: Line[];
  voucher: {
    kind: string; documentType: string | null; number: string | null; date: string;
    partyId: string | null; creditNoteType: string | null; establishment: string | null;
    cash?: boolean; party?: BookParty | null;
  } | null;
};

export type BookFilters = {
  from: string; to: string; type: string; branch: string; party: string;
  account: string; parentCode: string; includeClosing: boolean;
  order: "fecha" | "asiento"; group: "asiento" | "fecha"; initial: number;
  mode: LedgerMode; description: "operacion" | "asiento";
};

export type BookCell = string | number;
export type BookRow = { cells: BookCell[]; band?: boolean; span?: number; separator?: boolean };
type Movement = { date: string; document: string; type: string; memo: string; debit: number; credit: number };
type LedgerAccount = { code: string; name: string; opening: number; movements: Movement[] };

const byCode = (a: string, b: string) => a.localeCompare(b, "es", { numeric: true });
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const scaled = (value: number) => Math.round(value * 100);

export function documentType(entry: BookEntry) {
  const voucher = entry.voucher;
  if (entry.origin === "NOTA_DEBITO" || voucher?.documentType === "NOTA_DEBITO") {
    return voucher?.kind === "PURCHASE" ? "ND_COMPRAS" : "ND_VENTAS";
  }
  const types: Record<string, string> = {
    PURCHASE: "COMPRAS", SALE: "VENTAS", PURCHASE_CREDIT_NOTE: "NC_COMPRAS",
    SALE_CREDIT_NOTE: "NC_VENTAS", SALE_RECEIPT: "RECIBOS_COBROS", PURCHASE_PAYMENT: "RECIBOS_PAGOS",
    RECEIVED_WITHHOLDING: "RETENCIONES_RECIBIDAS", ISSUED_WITHHOLDING: "RETENCIONES_EMITIDAS",
  };
  return (voucher && types[voucher.kind]) || entry.origin;
}

export function entryEstablishment(entry: BookEntry) {
  return entry.voucher?.establishment ?? entry.voucher?.number?.match(/^(\d{3})-/)?.[1];
}

function matchesEntry(entry: BookEntry, f: BookFilters) {
  if (f.type !== "TODOS" && documentType(entry) !== f.type) return false;
  if (f.branch && entryEstablishment(entry) !== f.branch) return false;
  return !f.party || entry.partyId === f.party || entry.voucher?.partyId === f.party ||
    entry.lines.some((line) => line.partyId === f.party);
}

function entryLabel(entry: BookEntry) {
  const type = documentType(entry);
  if (type === "NC_COMPRAS" || type === "NC_VENTAS") {
    if (entry.voucher?.creditNoteType === "DESCUENTO") return "NCR. DES.";
    if (entry.voucher?.creditNoteType === "DEVOLUCION") return "NCR. DEV.";
  }
  if (entry.kind !== "NORMAL") return journalKindLabel(entry.kind).toUpperCase();
  return DOCUMENT_TYPES.find((item) => item.value === type)?.short ?? journalOriginLabel(entry.origin);
}

function diaryDescription(entry: BookEntry) {
  const type = documentType(entry);
  const voucher = entry.voucher;
  let operation = entry.memo?.trim() || entryLabel(entry);
  if (voucher) {
    switch (type) {
      case "COMPRAS":
      case "VENTAS": {
        const document = PURCHASE_DOCUMENT_TYPES.find((item) => item.code === voucher.documentType)?.label ?? "Factura";
        const condition = voucher.cash === undefined ? "" : voucher.cash ? " CON." : " CRE.";
        operation = `${type === "COMPRAS" ? "COMPRA" : "VENTA"} SEGÚN ${document.toUpperCase()}${condition}`;
        break;
      }
      case "NC_COMPRAS":
      case "NC_VENTAS":
        operation = voucher.creditNoteType === "DESCUENTO" ? "DESCUENTO SEGÚN NOTA DE CRÉDITO"
          : voucher.creditNoteType === "DEVOLUCION" ? "DEVOLUCIÓN SEGÚN NOTA DE CRÉDITO"
            : "NOTA DE CRÉDITO";
        break;
      case "ND_COMPRAS": operation = "NOTA DE DÉBITO DE COMPRA"; break;
      case "ND_VENTAS": operation = "NOTA DE DÉBITO DE VENTA"; break;
      case "RECIBOS_COBROS": operation = "RECIBO DE COBRO"; break;
      case "RECIBOS_PAGOS": operation = "RECIBO DE PAGO"; break;
      case "RETENCIONES_EMITIDAS": operation = "RETENCIÓN EMITIDA"; break;
      case "RETENCIONES_RECIBIDAS": operation = "RETENCIÓN SUFRIDA"; break;
    }
  }

  const headerParty = voucher?.party ?? entry.party;
  const parties = headerParty ? [headerParty] : entry.lines.flatMap((line) => line.party ? [line.party] : []);
  const names = [...new Set(parties.map(({ name, document }) =>
    [document.trim(), name.trim()].filter(Boolean).join(" ")))].filter(Boolean);
  return [operation, voucher?.number, names.join(" / ")].filter(Boolean).join(" ");
}

function row(cells: BookCell[], span?: number): BookRow {
  return span === undefined ? { cells } : { cells, band: true, span };
}

function totalsOf(lines: { debit: number; credit: number }[]) {
  return lines.reduce((s, line) => ({ debit: s.debit + scaled(line.debit), credit: s.credit + scaled(line.credit) }),
    { debit: 0, credit: 0 });
}

export function buildAccountingBook(
  kind: AccountingBook, entries: BookEntry[], f: BookFilters, matchesActivity = (_entry: BookEntry) => true,
) {
  const filtered = entries.filter((entry) => entry.date <= f.to && matchesEntry(entry, f) && matchesActivity(entry));
  const chronological = (a: BookEntry, b: BookEntry) =>
    a.date.localeCompare(b.date) || (a.number ?? 0) - (b.number ?? 0) || a.id.localeCompare(b.id);
  if (kind === "diario") {
    const journal = filtered.filter((entry) => entry.date >= f.from);
    journal.sort((a, b) => {
      if (f.group === "fecha") return chronological(a, b);
      if (f.order === "asiento") return (a.number ?? 0) - (b.number ?? 0) || chronological(a, b);
      return (a.voucher?.date ?? a.date).localeCompare(b.voucher?.date ?? b.date) || chronological(a, b);
    });
    const rows: BookRow[] = [];
    let date = "";
    let index = f.initial;
    const perDate = new Map<string, Map<string, Line>>();
    for (const entry of journal) {
      const shownDate = f.order === "fecha" && f.group === "asiento" ? entry.voucher?.date ?? entry.date : entry.date;
      if (f.group === "fecha") {
        const accounts = perDate.get(shownDate) ?? new Map<string, Line>();
        for (const line of entry.lines) {
          const prior = accounts.get(line.accountId);
          accounts.set(line.accountId, { ...line, debit: round((prior?.debit ?? 0) + line.debit),
            credit: round((prior?.credit ?? 0) + line.credit) });
        }
        perDate.set(shownDate, accounts);
        continue;
      }
      if (shownDate !== date) {
        rows.push(row([`Fecha: ${formatBookDate(shownDate)}`], 5));
        date = shownDate;
      }
      entry.lines.forEach((line, position) => rows.push(row([
        position ? "" : String(index).padStart(7, "0"), line.name, line.code, line.debit, line.credit,
      ])));
      rows.push({ ...row([`DESCRIPCIÓN: ${diaryDescription(entry)}`], 5), separator: true });
      index++;
    }
    for (const [day, accounts] of perDate) {
      rows.push(row([`Fecha: ${formatBookDate(day)}`], 5));
      for (const line of [...accounts.values()].sort((a, b) => byCode(a.code, b.code))) {
        rows.push(row(["", line.name, line.code, line.debit, line.credit]));
      }
    }
    const totals = totalsOf(journal.flatMap((entry) => entry.lines));
    rows.push(row(["TOTAL GENERAL", totals.debit / 100, totals.credit / 100], 3));
    return { headings: ["ASIENTO", "CUENTA CONTABLE", "CÓDIGO CUENTA", "DEBE", "HABER"], rows };
  }

  const accounts = new Map<string, LedgerAccount>();
  const openingDate = entries.reduce((latest, entry) =>
    entry.kind === "APERTURA" && entry.date <= f.from && entry.date > latest ? entry.date : latest, "");
  for (const entry of filtered.sort(chronological)) {
    if (openingDate && entry.date < openingDate) continue;
    const opening = entry.date < f.from || (entry.date === f.from && entry.kind === "APERTURA");
    if (!opening && !f.includeClosing && entry.kind === "CIERRE") continue;
    for (const line of entry.lines) {
      if (f.account && line.accountId !== f.account) continue;
      if (f.parentCode && line.code !== f.parentCode && !line.code.startsWith(`${f.parentCode}.`)) continue;
      if (f.party && (line.partyId ?? entry.partyId ?? entry.voucher?.partyId) !== f.party) continue;
      const account = accounts.get(line.accountId) ?? { code: line.code, name: line.name, opening: 0, movements: [] };
      if (opening) {
        account.opening += scaled(line.debit) - scaled(line.credit);
      } else {
        const type = entryLabel(entry);
        const document = entry.voucher?.number || String(entry.number ?? "");
        const memo = f.description === "asiento" ? (line.memo || entry.memo || [type, document].filter(Boolean).join(" "))
          : [type, document].filter(Boolean).join(" ");
        account.movements.push({ date: entry.date, document, type, memo, debit: scaled(line.debit), credit: scaled(line.credit) });
      }
      accounts.set(line.accountId, account);
    }
  }

  const rows: BookRow[] = [];
  const summarized = f.mode === "fecha" || f.mode === "mes";
  const leading = summarized ? 3 : 4;
  for (const account of [...accounts.values()].sort((a, b) => byCode(a.code, b.code))) {
    if (!account.opening && !account.movements.length) continue;
    rows.push(row([`CUENTA: ${account.code} - ${account.name}`, "SALDO ANTERIOR", "", account.opening / 100], leading));
    let movements = account.movements;
    if (f.mode !== "detalle") {
      const grouped = new Map<string, Movement>();
      for (const item of movements) {
        const key = f.mode === "general" ? "" : f.mode === "fecha" ? item.date : item.date.slice(0, 7);
        const amount = grouped.get(key) ?? { date: key, document: "", type: "", memo: f.mode === "fecha" ? "RESUMEN POR FECHA" : "RESUMEN POR MES", debit: 0, credit: 0 };
        amount.debit += item.debit;
        amount.credit += item.credit;
        grouped.set(key, amount);
      }
      movements = [...grouped.values()];
    }
    let balance = account.opening;
    let debit = 0;
    let credit = 0;
    for (const item of movements) {
      debit += item.debit;
      credit += item.credit;
      balance += item.debit - item.credit;
      const date = item.date.length === 7 ? item.date.split("-").reverse().join("/") : formatBookDate(item.date);
      if (f.mode !== "general") rows.push(row([
        date, item.document, ...(summarized ? [] : [item.type]), item.memo,
        item.debit / 100, item.credit / 100, balance / 100,
      ]));
    }
    rows.push(row(["TOTAL ACUMULADO", debit / 100, credit / 100, balance / 100], leading));
  }
  return { headings: ["FECHA", "DOCUMENTO", ...(summarized ? [] : ["TIPO DOC."]), "DETALLE", "DEBE", "HABER", "SALDO"], rows };
}
