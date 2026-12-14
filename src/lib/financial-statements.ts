import { calculateCashFlow, cashFlowLayout, type CashExchange } from "./cash-flow";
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
type PeriodBalances = { rows: TrialRow[]; closed: boolean; equityTransfers?: EquityTransfers; cashExchange?: CashExchange };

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
export const cashAccountCodes = balanceLayout.formulas["01.01.01"].flatMap(
  (code) => balanceLayout.formulas[code] ?? [code],
);
const bankCode = "01.01.01.04";

export function isCashAccountCode(code: string) {
  return cashAccountCodes.includes(code) || code.startsWith(`${bankCode}.`);
}

function closing(row: TrialRow) {
  return row.opening + row.debit - row.credit;
}

export function closingBalance(row: TrialRow) {
  return Math.round(closing(row) * 100) / 100;
}

function naturalSign(code: string) {
  return ["02", "03", "04", "07", "08", "17"].includes(code.slice(0, 2)) ? -1 : 1;
}

function isBalanceAccount(code: string) {
  return ["01", "02", "03"].includes(code.slice(0, 2));
}

function computePeriod({ rows, closed }: PeriodBalances) {
  const allowed = new Set([...balanceLayout.codes, ...resultsLayout.codes]);
  const unmapped: string[] = [];
  const direct = new Map<string, number>();

  for (const row of rows) {
    const isBalance = isBalanceAccount(row.code);
    const amount = isBalance ? closingBalance(row) : row.debit - row.credit;
    if (!amount) continue;
    // Los rubros calculados se alimentan de sus componentes y no admiten imputación directa.
    const code = row.code.startsWith(`${bankCode}.`) ? bankCode : row.code;
    if (!allowed.has(code) || balanceLayout.formulas[code] || resultsLayout.formulas[code]) {
      unmapped.push(row.code);
      continue;
    }
    direct.set(code, (direct.get(code) ?? 0) + Math.round(amount * 100) * naturalSign(code));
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

function reconcilePeriod(period: PeriodBalances, computed: ReturnType<typeof computePeriod>) {
  const sums = period.rows.reduce((total, row) => {
    const movement = Math.round((row.debit - row.credit) * 100);
    total.opening += Math.round(row.opening * 100);
    total.debit += Math.round(row.debit * 100);
    total.credit += Math.round(row.credit * 100);
    if (isBalanceAccount(row.code)) total.balance += Math.round(closingBalance(row) * 100);
    else {
      total.results -= movement;
      total.nonBalanceOpening += Math.round(row.opening * 100);
    }
    return total;
  }, { opening: 0, debit: 0, credit: 0, balance: 0, results: 0, nonBalanceOpening: 0 });
  const result = computed.values.get("20") ?? 0;
  const balanceBeforeResult = computed.equation + result;
  const controls: [string, number][] = [
    ["Balance de Comprobación · saldo inicial neto", sums.opening],
    ["Balance de Comprobación · total Debe", sums.debit],
    ["Balance de Comprobación · total Haber", sums.credit],
    ["Balance de Comprobación · diferencia Debe − Haber", sums.debit - sums.credit],
    ["Balance de Comprobación · saldo final neto", sums.opening + sums.debit - sums.credit],
    ["Saldos de apertura en cuentas fuera del Balance General", sums.nonBalanceOpening],
    ["Cuentas patrimoniales · saldo final neto según Balance de Comprobación", sums.balance],
    ["Activo − Pasivo − Patrimonio antes de agregar el resultado del período", balanceBeforeResult],
    ["Diferencia de cuentas patrimoniales entre reportes", balanceBeforeResult - sums.balance],
    ["Movimiento neto Haber − Debe de cuentas fuera del Balance General", sums.results],
    ["Resultado neto según Estado de Resultados", result],
    ["Diferencia entre resultado informado y movimiento contable", result - sums.results],
    ["Activo − Pasivo − Patrimonio con resultado del período", computed.equation],
  ];
  const unmapped = new Set(computed.unmapped);
  return {
    controls: controls.map(([label, centavos]) => ({ label, amount: centavos / 100 })),
    excluded: period.rows.filter(({ code }) => unmapped.has(code)).map((row) => ({
      ...row, closing: closingBalance(row),
      excludedAmount: isBalanceAccount(row.code) ? closingBalance(row)
        : Math.round((row.debit - row.credit) * 100) / 100,
      reason: balanceLayout.formulas[row.code] || resultsLayout.formulas[row.code]
        ? "Imputación en un rubro calculado" : "Cuenta sin rubro en el modelo",
    })),
  };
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
  const cash = (open: Map<string, number>, closing: Map<string, number>, period: PeriodBalances) => {
    const exchange = period.cashExchange;
    const valuationOffsets: Record<string, number> = {};
    if (exchange?.nonCash && (exchange.nonCash.accounts.length || exchange.nonCash.gain || exchange.nonCash.loss)) {
      const changes = new Map(exchange.nonCash.accounts.map(({ code, adjustment }) => [code, adjustment]));
      changes.set("08.05", -exchange.nonCash.gain);
      changes.set("13.04", exchange.nonCash.loss);
      const adjusted = computePeriod({
        ...period, rows: period.rows.map((row) => ({ ...row, debit: row.debit - (changes.get(row.code) ?? 0) })),
      }).values;
      for (const [code, amount] of adjusted) {
        const offset = ((closing.get(code) ?? 0) - amount) / 100;
        if (offset) valuationOffsets[code] = offset;
      }
      closing = adjusted;
    }
    return { ...calculateCashFlow({
      open, close: closing, result: closing,
      exchange: exchange && { ...exchange, gain: Math.round(exchange.gain * 100), loss: Math.round(exchange.loss * 100) },
    }), valuationOffsets };
  };
  const nowCash = cash(nowOpening, now.values, current);
  const priorCash = cash(priorOpening, prior.values, previous);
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
    inventory: {
      balance: balanceLayout.codes.map((code) => ({
        code, name: names.get(code) ?? code,
        opening: (nowOpening.get(code) ?? 0) / 100,
        closing: (now.values.get(code) ?? 0) / 100,
      })).filter((row) => row.opening || row.closing || ["01", "02", "03"].includes(row.code)),
      results: toRows(resultsLayout).filter((row) => row.current || row.code === "20"),
    },
    reconciliation: { current: reconcilePeriod(current, now), previous: reconcilePeriod(previous, prior) },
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
    cashExchangeReview: { current: current.cashExchange?.invalid ?? 0, previous: previous.cashExchange?.invalid ?? 0 },
    cashValuationOffsets: { current: nowCash.valuationOffsets, previous: priorCash.valuationOffsets },
    cashOpening: { current: nowCash.openingByCode, previous: priorCash.openingByCode },
    checks: {
      current: { closed: now.closed, difference: now.equation / 100, unmapped: now.unmapped },
      previous: { closed: prior.closed, difference: prior.equation / 100, unmapped: prior.unmapped },
    },
  };
}
