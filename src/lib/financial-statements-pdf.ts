import { inventoryBookRows, inventoryBookTitle } from "@/lib/inventory-book";
import { inventoryStockTotals, type InventoryStockFile } from "@/lib/inventory-stock";
import { buildReportPdf, type ReportColumn, type ReportHeader } from "@/lib/report-pdf";
import { formatBookDate } from "@/lib/purchase-vat-book";
import type { buildFinancialStatements, FiscalPeriod } from "@/lib/financial-statements";
import { equityTitle } from "@/lib/equity-statement";
import { noteFields, noteLines, notesTitle, type FinancialNotes } from "@/lib/financial-notes";

export type FinancialReportKey = "trial" | "balance" | "results" | "cashAux" | "cashFlow" | "equity" | "notes" | "reconciliation" | "inventory";

export const financialPdfNames: Record<FinancialReportKey, string> = {
  trial: "balance-de-comprobacion.pdf",
  inventory: "libro-inventario.pdf",
  balance: "balance-general.pdf",
  results: "estado-de-resultados.pdf",
  cashAux: "hoja-auxiliar-de-flujo.pdf",
  cashFlow: "estado-de-flujo-de-efectivo.pdf",
  equity: "cambios-del-patrimonio-neto.pdf",
  notes: "notas-a-los-estados-financieros.pdf",
  reconciliation: "conciliacion-de-estados-financieros.pdf",
};

const amount = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 0 });
const valueColumn = (label: string): ReportColumn => ({ label, weight: 112, align: "right" });
const dateRange = (period: FiscalPeriod) => `${formatBookDate(period.from)} al ${formatBookDate(period.to)}`;

export function buildFinancialStatementPdf(
  kind: FinancialReportKey,
  identity: Omit<ReportHeader, "desde" | "hasta">,
  periods: { current: FiscalPeriod; previous: FiscalPeriod },
  report: ReturnType<typeof buildFinancialStatements>,
  notes: FinancialNotes = {},
  stock: InventoryStockFile | null = null,
) {
  const header = { ...identity, desde: periods.current.from, hasta: periods.current.to };
  const status = !report.checks.current.closed ? " · Actual sin cierre contabilizado" : "";

  if (kind === "inventory") {
    const columns: ReportColumn[] = [
      { label: "CÓDIGO", weight: 105 }, { label: "CONCEPTO", weight: 440 },
      { label: "UNIDAD", weight: 72 }, valueColumn("CANTIDAD"),
      valueColumn("INICIO / COSTO"), valueColumn("CIERRE / IMPORTE"),
    ];
    const numeric = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 8 });
    const rows: Parameters<typeof buildReportPdf>[0]["rows"] = inventoryBookRows(report, notes.inventory || stock?.filename).map((row) => row.section
      ? { cells: [row.label], span: 6 }
      : [row.code, row.label, "", "", ...[row.opening, row.closing].map((value) => value === null ? "" : amount.format(value))]);
    if (stock) {
      rows.push({ cells: ["PLANILLA DE MERCADERÍAS IMPORTADA (Gs.)"], span: 6 });
      for (const line of noteLines(stock.filename, 92)) rows.push({ cells: [line], span: 6 });
      for (const line of stock.rows) {
        const [description, ...continuation] = noteLines(line.description, 58);
        rows.push([line.code, description, line.unit, numeric.format(line.quantity), numeric.format(line.unitCost), amount.format(line.amount)]);
        for (const text of continuation) rows.push(["", text, "", "", "", ""]);
      }
      for (const { label, value } of inventoryStockTotals(stock, report.trial)) {
        rows.push({ cells: [label, amount.format(value)], span: 5 });
      }
    }
    return buildReportPdf({
      title: inventoryBookTitle, subtitle: `Ejercicio: ${dateRange(periods.current)}${status}`,
      header, columns, groups: columns.map(({ label }) => ({ label, span: 1 })),
      rows,
      showTotal: false, totalSpan: 0, totalValues: [], footer: "Creado por SUMMA",
    });
  }

  if (kind === "reconciliation") {
    const columns: ReportColumn[] = [
      { label: "CONTROL CONTABLE", weight: 575 },
      valueColumn(periods.current.to.slice(0, 4)), valueColumn(periods.previous.to.slice(0, 4)),
    ];
    const rows: Parameters<typeof buildReportPdf>[0]["rows"] = report.reconciliation.current.controls.map(({ label, amount: value }, index) =>
      [label, amount.format(value), amount.format(report.reconciliation.previous.controls[index].amount)]);
    for (const key of ["current", "previous"] as const) {
      rows.push({ cells: [`CUENTAS EXCLUIDAS · ${dateRange(periods[key])}`], span: 3 });
      for (const row of report.reconciliation[key].excluded) {
        const values = key === "current" ? [amount.format(row.excludedAmount), ""] : ["", amount.format(row.excludedAmount)];
        rows.push([`${row.code} · ${row.name}`, ...values], { cells: [row.reason], span: 3 });
      }
      if (!report.reconciliation[key].excluded.length) rows.push({ cells: ["Sin cuentas excluidas con saldo o movimiento neto."], span: 3 });
    }
    return buildReportPdf({
      title: "CONCILIACIÓN DE ESTADOS FINANCIEROS", subtitle: `Comparativo: ${dateRange(periods.previous)}${status}`,
      header, columns, rows, groups: columns.map(({ label }) => ({ label, span: 1 })),
      showTotal: false, totalSpan: 0, totalValues: [], footer: "Creado por SUMMA",
    });
  }

  if (kind === "notes") {
    const columns = [
      { label: "REFERENCIAS CONTABLES (Gs.)", weight: 575 },
      valueColumn(periods.current.to.slice(0, 4)),
      valueColumn(periods.previous.to.slice(0, 4)),
    ];
    return buildReportPdf({
      title: notesTitle,
      subtitle: `ANEXO Nº 5 · Comparativo: ${dateRange(periods.previous)}${status}`,
      header, columns,
      groups: columns.map(({ label }) => ({ label, span: 1 })),
      rows: [
        ...report.notesAmounts.current.map(({ label, value }, index) =>
          [label, amount.format(value), amount.format(report.notesAmounts.previous[index].value)]),
        ...noteFields.flatMap<Parameters<typeof buildReportPdf>[0]["rows"][number]>(([key, label]) => [
          { cells: [label.toUpperCase()], span: 3, grid: false },
          ...noteLines(notes[key], 75).map((line) => ({ cells: [line, "", ""], grid: false })),
        ]),
      ],
      showTotal: false, totalSpan: 0, totalValues: [], footer: "Creado por SUMMA",
    });
  }

  if (kind === "trial") {
    const columns: ReportColumn[] = [
      { label: "CÓDIGO", weight: 86 },
      { label: "CUENTA", weight: 270 },
      ...["SALDO INICIAL", "DEBE", "HABER", "SALDO FINAL"].map(valueColumn),
    ];
    const keys = ["opening", "debit", "credit", "closing"] as const;
    return buildReportPdf({
      title: "BALANCE DE COMPROBACIÓN",
      subtitle: status ? "Ejercicio sin cierre contabilizado" : undefined,
      header: { ...header, auditor: undefined },
      columns,
      groups: columns.map(({ label }) => ({ label, span: 1 })),
      rows: report.trial.map((row) => [row.code, row.name, ...keys.map((key) => amount.format(row[key]))]),
      totalLabel: "TOTALES",
      totalSpan: 2,
      totalValues: keys.map((key) => amount.format(report.trial.reduce((sum, row) => sum + row[key], 0))),
    });
  }

  if (kind === "cashAux" || kind === "cashFlow") {
    const columns: ReportColumn[] = [
      { label: "CONCEPTO", weight: 575 },
      valueColumn(periods.current.to.slice(0, 4)),
      valueColumn(periods.previous.to.slice(0, 4)),
    ];
    return buildReportPdf({
      title: kind === "cashFlow" ? "ESTADO DE FLUJO DE EFECTIVO" : "HOJA AUXILIAR DE FLUJO",
      subtitle: `${kind === "cashFlow" ? "ANEXO Nº 3 · " : ""}Comparativo: ${dateRange(periods.previous)}${status}`,
      header, columns,
      groups: [{ label: "CONCEPTO", span: 1 }, { label: "EJERCICIOS COMPARATIVOS", span: 2 }],
      rows: [
        ...report[kind].map((row) => [row.name, amount.format(row.current), amount.format(row.previous)]),
        ["Asientos de revalúo por revisar", amount.format(report.cashExchangeReview.current),
          amount.format(report.cashExchangeReview.previous)],
      ],
      totalLabel: "DIFERENCIA DE EFECTIVO CON BALANCE GENERAL",
      totalSpan: 1,
      totalValues: [report.cashChecks.current, report.cashChecks.previous].map((value) => amount.format(value)),
    });
  }

  if (kind === "equity") {
    return buildReportPdf({
      title: equityTitle,
      subtitle: `ANEXO Nº 4 · Comparativo: ${dateRange(periods.previous)}${status}`,
      header,
      showTotal: false,
      totalSpan: 0,
      totalValues: [],
      footer: "Creado por SUMMA",
      columns: [
        { label: "CONCEPTO", weight: 270 },
        valueColumn("CAPITAL"), valueColumn("LEGAL"), valueColumn("REVALÚO"), valueColumn("OTRAS"),
        valueColumn("ACUMULADOS"), valueColumn("DEL EJERCICIO"), valueColumn("PATRIMONIO"),
      ],
      groups: [
        { label: "CONCEPTO", span: 1 }, { label: "CAPITAL INTEGRADO", span: 1 },
        { label: "RESERVAS", span: 3 }, { label: "RESULTADOS", span: 2 },
        { label: "PATRIMONIO NETO", span: 1 },
      ],
      rows: (["previous", "current"] as const).flatMap<Parameters<typeof buildReportPdf>[0]["rows"][number]>((key) => [
        { cells: [`EJERCICIO ${dateRange(periods[key])}${report.checks[key].closed ? "" : " · SIN CIERRE"}`], span: 8 },
        ...report.equity[key].map((row) => [row.name, ...row.values.map((value, index) =>
          row.code === "check" && index < 6 ? "" : amount.format(value))]),
      ]),
    });
  }

  const isBalance = kind === "balance";
  const result = report.results.find(({ code }) => code === "20");
  const priorStatus = !report.checks.previous.closed ? " · Comparativo sin cierre" : "";
  const mappingStatus = report.checks.current.unmapped.length || report.checks.previous.unmapped.length
    ? " · Revisar cuentas sin rubro" : "";
  const columns: ReportColumn[] = [
    { label: "CÓDIGO", weight: 95 },
    { label: "RUBRO", weight: 480 },
    valueColumn(periods.current.to.slice(0, 4)),
    valueColumn(periods.previous.to.slice(0, 4)),
  ];
  const rows = isBalance ? report.balance : report.results.filter(({ code }) => code !== "20");
  return buildReportPdf({
    title: isBalance ? "BALANCE GENERAL" : "ESTADO DE RESULTADOS",
    subtitle: `ANEXO Nº ${isBalance ? 1 : 2} · Comparativo: ${dateRange(periods.previous)}${status}${priorStatus}${mappingStatus}`,
    header,
    columns,
    groups: [
      { label: "CÓDIGO", span: 1 },
      { label: "RUBRO", span: 1 },
      { label: "EJERCICIOS COMPARATIVOS", span: 2 },
    ],
    rows: rows.map((row) => [row.code, row.name, amount.format(row.current), amount.format(row.previous)]),
    totalLabel: isBalance ? "CONTROL ACTIVO − PASIVO − PATRIMONIO NETO"
      : "20 · GANANCIAS/PÉRDIDAS NETAS DEL EJERCICIO",
    totalSpan: 2,
    totalValues: (isBalance ? [report.checks.current.difference, report.checks.previous.difference]
      : [result?.current ?? 0, result?.previous ?? 0]).map((value) => amount.format(value)),
  });
}
