import { buildReportPdf, type ReportColumn, type ReportHeader } from "@/lib/report-pdf";
import { formatBookDate } from "@/lib/purchase-vat-book";
import type { buildFinancialStatements, FiscalPeriod } from "@/lib/financial-statements";

export type FinancialReportKey = "trial" | "balance" | "results" | "cashAux" | "cashFlow";

export const financialPdfNames: Record<FinancialReportKey, string> = {
  trial: "balance-de-comprobacion.pdf",
  balance: "balance-general.pdf",
  results: "estado-de-resultados.pdf",
  cashAux: "hoja-auxiliar-de-flujo.pdf",
  cashFlow: "estado-de-flujo-de-efectivo.pdf",
};

const amount = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 2 });
const valueColumn = (label: string): ReportColumn => ({ label, weight: 112, align: "right" });
const dateRange = (period: FiscalPeriod) => `${formatBookDate(period.from)} al ${formatBookDate(period.to)}`;

export function buildFinancialStatementPdf(
  kind: FinancialReportKey,
  identity: Omit<ReportHeader, "desde" | "hasta">,
  periods: { current: FiscalPeriod; previous: FiscalPeriod },
  report: ReturnType<typeof buildFinancialStatements>,
) {
  const header = { ...identity, desde: periods.current.from, hasta: periods.current.to };
  const status = !report.checks.current.closed ? " · Actual sin cierre contabilizado" : "";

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
      rows: report[kind].map((row) => [row.name, amount.format(row.current), amount.format(row.previous)]),
      totalLabel: "DIFERENCIA DE EFECTIVO CON BALANCE GENERAL",
      totalSpan: 1,
      totalValues: [report.cashChecks.current, report.cashChecks.previous].map((value) => amount.format(value)),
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
