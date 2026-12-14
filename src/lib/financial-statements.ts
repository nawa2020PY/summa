import { calculateCashFlow, cashFlowLayout } from "./cash-flow";
import { equityPeriod, type EquityTransfers } from "./equity-statement";
import catalog from "../../data/plan-cuentas-49-14.json";
import layouts from "../../data/estados-financieros-49-14.json";

export type FiscalPeriod = { from: string; to: string };
export type TrialRow = {
  code: string;
  name: string;
  opening: number;
  debit: number;
  credit: number;
};
export type ReportRow = { code: string; name: string; current: number; previous: number };

type ReportLayout = { codes: string[]; formulas: Record<string, string[]> };
type PeriodBalances = { rows: TrialRow[]; closed: boolean; equityTransfers?: EquityTransfers };

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = new Date(value);
  return Number.isFinite(time.getTime()) && time.toISOString().slice(0, 10) === value;
}

function previousYear(value: string) {
  const year = Number(value.slice(0, 4)) - 1;
  const previous = `${year}${value.slice(4)}`;
  return validDate(previous) ? previous : `${year}-02-28`;
}

export function fiscalPeriods(from: string, to: string) {
  if (!validDate(from) || !validDate(to) || from > to || from < "1901-01-01") return null;
  const prior = { from: previousYear(from), to: previousYear(to) };
  if (from <= prior.to) return null;
  return { current: { from, to }, previous: prior };
}

const names = new Map(catalog.cuentas.map(({ code, desc }) => [code, desc]));
export const balanceLayout: ReportLayout = layouts.balance;
export const resultsLayout: ReportLayout = layouts.results;

function closing(row: TrialRow) {
  return row.opening + row.debit - row.credit;
}

export function closingBalance(row: TrialRow) {
  return Math.round(closing(row) * 100) / 100;
}

function naturalSign(code: string) {
  return ["02", "03", "04", "07", "08", "17"].includes(code.slice(0, 2)) ? -1 : 1;
}

function computePeriod({ rows, closed }: PeriodBalances) {
  const allowed = new Set([...balanceLayout.codes, ...resultsLayout.codes]);
  const unmapped: string[] = [];
  const direct = new Map<string, number>();

  for (const row of rows) {
    const isBalance = ["01", "02", "03"].includes(row.code.slice(0, 2));
    const amount = isBalance ? closingBalance(row) : row.debit - row.credit;
    if (!amount) continue;
    // Los rubros calculados se alimentan de sus componentes y no admiten imputación directa.
    if (!allowed.has(row.code) || balanceLayout.formulas[row.code] || resultsLayout.formulas[row.code]) {
      unmapped.push(row.code);
      continue;
    }
    direct.set(row.code, Math.round(amount * 100) * naturalSign(row.code));
  }

  const values = new Map<string, number>();
  function value(code: string): number {
    if (values.has(code)) return values.get(code)!;
    const terms = balanceLayout.formulas[code] ?? resultsLayout.formulas[code];
    const total = code === "03.03.02" ? value("20") + (direct.get(code) ?? 0)
      : terms?.reduce((sum, term) => sum + (term.startsWith("-") ? -value(term.slice(1)) : value(term)), 0)
        ?? direct.get(code) ?? 0;
    values.set(code, total);
    return total;
  }
  allowed.forEach(value);
  const equation = value("01") - value("02") - value("03");
  return { values, closed, equation, unmapped };
}

export function buildFinancialStatements(current: PeriodBalances, previous: PeriodBalances) {
  const now = computePeriod(current);
  const prior = computePeriod(previous);
  const toRows = (layout: ReportLayout): ReportRow[] => layout.codes.map((code) => ({
    code,
    name: names.get(code) ?? code,
    current: (now.values.get(code) ?? 0) / 100,
    previous: (prior.values.get(code) ?? 0) / 100,
  }));
  const opening = (period: PeriodBalances) =>
    computePeriod({ ...period, rows: period.rows.map((row) => ({ ...row, debit: 0, credit: 0 })) }).values;
  const nowOpening = opening(current);
  const priorOpening = opening(previous);
  const cash = (open: Map<string, number>, closing: Map<string, number>) => calculateCashFlow({
    open,
    close: closing,
    result: closing,
  });
  const nowCash = cash(nowOpening, now.values);
  const priorCash = cash(priorOpening, prior.values);
  const noTransfers = { dividends: 0, accumulated: 0 };
  const notesAmounts = (
    period: PeriodBalances, open: Map<string, number>, close: Map<string, number>,
  ) => {
    const value = (values: Map<string, number>, code: string) => (values.get(code) ?? 0) / 100;
    const items = [
      { label: "Resultado del ejercicio", value: value(close, "20") },
      { label: "Resultados acumulados al inicio", value: value(open, "03.03.01") },
      { label: "Resultados acumulados al cierre", value: value(close, "03.03.01") },
      { label: "Dividendos reconocidos como deuda · asientos identificados", value: period.equityTransfers?.dividends ?? 0 },
    ];
    for (const [code, label, leaves] of [
      ["03.02.01", "Reserva legal", ["03.02.01"]],
      ["03.02.02", "Reserva de revalúo", ["03.02.02.01", "03.02.02.02"]],
      ["03.02.03", "Otras reservas contables", ["03.02.03"]],
    ] as const) {
      const rows = period.rows.filter((row) => leaves.some((leaf) => leaf === row.code));
      items.push(
        { label: `${label} · saldo inicial`, value: value(open, code) },
        { label: `${label} · incrementos contabilizados`, value: rows.reduce((sum, row) => sum + row.credit, 0) },
        { label: `${label} · disminuciones contabilizadas`, value: rows.reduce((sum, row) => sum + row.debit, 0) },
        { label: `${label} · saldo final`, value: value(close, code) },
      );
    }
    return items;
  };
  const cashRows = (key: "aux" | "flow"): ReportRow[] => cashFlowLayout[key]
    .filter(({ name }) => name)
    .map(({ row, name }) => ({
      code: String(row), name,
      current: (nowCash[key].get(row) ?? 0) / 100,
      previous: (priorCash[key].get(row) ?? 0) / 100,
    }));
  return {
    trial: current.rows.map((row) => ({ ...row, closing: closingBalance(row) })),
    balance: toRows(balanceLayout),
    results: toRows(resultsLayout),
    cashAux: cashRows("aux"),
    cashFlow: cashRows("flow"),
    equity: {
      previous: equityPeriod(priorOpening, prior.values, previous.equityTransfers ?? noTransfers),
      current: equityPeriod(nowOpening, now.values, current.equityTransfers ?? noTransfers),
    },
    notesAmounts: {
      current: notesAmounts(current, nowOpening, now.values),
      previous: notesAmounts(previous, priorOpening, prior.values),
    },
    cashChecks: {
      current: nowCash.difference / 100,
      previous: priorCash.difference / 100,
    },
    cashOpening: { current: nowCash.openingByCode, previous: priorCash.openingByCode },
    checks: {
      current: { closed: now.closed, difference: now.equation / 100, unmapped: now.unmapped },
      previous: { closed: prior.closed, difference: prior.equation / 100, unmapped: prior.unmapped },
    },
  };
}
