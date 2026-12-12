import { money } from "@/lib/money";

/** Línea de asiento propuesta (borrador de factura, sin JournalEntry). */
export type ProposedJournalLine = {
  accountId: string;
  partyId: string | null;
  debit: number;
  credit: number;
  memo?: string | null;
  account?: {
    id: string;
    code: string;
    name: string;
    requiresAuxiliary?: boolean;
  } | null;
};

export function normalizeProposedJournal(
  lines: ProposedJournalLine[] | null | undefined,
): ProposedJournalLine[] {
  if (!lines?.length) return [];
  return lines
    .map((l) => ({
      accountId: String(l.accountId || ""),
      partyId: l.partyId ? String(l.partyId) : null,
      debit: money(l.debit),
      credit: money(l.credit),
      memo: l.memo ? String(l.memo) : null,
      account: l.account
        ? {
            id: String(l.account.id || l.accountId),
            code: String(l.account.code || ""),
            name: String(l.account.name || ""),
            requiresAuxiliary: Boolean(l.account.requiresAuxiliary),
          }
        : null,
    }))
    .filter((l) => l.accountId && (l.debit > 0 || l.credit > 0));
}

export function parseProposedJournal(raw: unknown): ProposedJournalLine[] {
  if (!raw) return [];
  if (!Array.isArray(raw)) return [];
  return normalizeProposedJournal(
    raw.map((row) => {
      const r = row as Record<string, unknown>;
      const acc = r.account as ProposedJournalLine["account"] | undefined;
      return {
        accountId: String(r.accountId || ""),
        partyId: r.partyId ? String(r.partyId) : null,
        debit: Number(r.debit || 0),
        credit: Number(r.credit || 0),
        memo: r.memo != null ? String(r.memo) : null,
        account: acc || null,
      };
    }),
  );
}

/** Adjunta datos de cuenta ya resueltos a las líneas propuestas. */
export function attachAccountsToProposed(
  lines: ProposedJournalLine[],
  accounts: Array<{
    id: string;
    code: string;
    name: string;
    requiresAuxiliary?: boolean;
  }>,
): ProposedJournalLine[] {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return normalizeProposedJournal(lines).map((l) => ({
    ...l,
    account: byId.get(l.accountId) || l.account || null,
  }));
}

type JournalLike = {
  id: string;
  number: number | null;
  status: string;
  lines: Array<{
    id: string;
    accountId: string;
    partyId: string | null;
    debit: { toString(): string } | number;
    credit: { toString(): string } | number;
    memo: string | null;
    account?: {
      id: string;
      code: string;
      name: string;
      requiresAuxiliary?: boolean;
    } | null;
    party?: { id: string; name: string; document: string } | null;
  }>;
};

/**
 * Estado contable del comprobante:
 * - POSTED / VOID si hay asiento contabilizado/anulado
 * - DRAFT si no hay asiento (o solo quedó un DRAFT legado)
 */
export function voucherAccountingStatus(
  journals: Array<{ status: string }>,
): "DRAFT" | "POSTED" | "VOID" {
  const accounting = journals.find(
    (j) => j.status === "POSTED" || j.status === "VOID",
  );
  if (accounting?.status === "POSTED") return "POSTED";
  if (accounting?.status === "VOID") return "VOID";
  return "DRAFT";
}

export function pickVoucherJournal(journals: JournalLike[]): JournalLike | null {
  return (
    journals.find((j) => j.status === "POSTED" || j.status === "VOID") ||
    journals.find((j) => j.status === "DRAFT") ||
    journals[0] ||
    null
  );
}

export function proposedFromJournalLines(
  lines: JournalLike["lines"],
): ProposedJournalLine[] {
  return normalizeProposedJournal(
    lines.map((l) => ({
      accountId: l.accountId,
      partyId: l.partyId,
      debit: money(l.debit),
      credit: money(l.credit),
      memo: l.memo,
    })),
  );
}

export function serializeVoucherLines(args: {
  journals: JournalLike[];
  proposedJournal: unknown;
  accountsById?: Map<
    string,
    { id: string; code: string; name: string; requiresAuxiliary?: boolean }
  >;
}) {
  const status = voucherAccountingStatus(args.journals);
  const journal = pickVoucherJournal(args.journals);

  if (journal && (journal.status === "POSTED" || journal.status === "VOID")) {
    return {
      status: journal.status as "POSTED" | "VOID",
      journalId: journal.id,
      journalNumber: journal.number,
      lines: journal.lines.map((l) => ({
        id: l.id,
        accountId: l.accountId,
        partyId: l.partyId,
        debit: money(l.debit),
        credit: money(l.credit),
        memo: l.memo,
        account: l.account || null,
        party: l.party || null,
      })),
    };
  }

  // Borrador: propuesta JSON, o asiento DRAFT legado.
  const proposed = parseProposedJournal(args.proposedJournal);
  if (proposed.length) {
    return {
      status: "DRAFT" as const,
      journalId: null,
      journalNumber: null,
      lines: proposed.map((l, idx) => ({
        id: `proposed-${idx}`,
        accountId: l.accountId,
        partyId: l.partyId,
        debit: l.debit,
        credit: l.credit,
        memo: l.memo ?? null,
        account:
          l.account ||
          args.accountsById?.get(l.accountId) ||
          null,
        party: null,
      })),
    };
  }

  if (journal && journal.status === "DRAFT") {
    return {
      status: "DRAFT" as const,
      journalId: journal.id,
      journalNumber: journal.number,
      lines: journal.lines.map((l) => ({
        id: l.id,
        accountId: l.accountId,
        partyId: l.partyId,
        debit: money(l.debit),
        credit: money(l.credit),
        memo: l.memo,
        account: l.account || null,
        party: l.party || null,
      })),
    };
  }

  return {
    status: status,
    journalId: null as string | null,
    journalNumber: null as number | null,
    lines: [] as Array<{
      id: string;
      accountId: string;
      partyId: string | null;
      debit: number;
      credit: number;
      memo: string | null;
      account: {
        id: string;
        code: string;
        name: string;
        requiresAuxiliary?: boolean;
      } | null;
      party: { id: string; name: string; document: string } | null;
    }>,
  };
}
