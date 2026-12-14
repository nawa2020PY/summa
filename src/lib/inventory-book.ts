import type { buildFinancialStatements } from "./financial-statements";
import { noteLines } from "./financial-notes";

export const inventoryBookTitle = "LIBRO INVENTARIO";

export function inventoryBookRows(report: ReturnType<typeof buildFinancialStatements>, detail?: string) {
  const difference = report.checks.current.difference;
  const unmapped = report.checks.current.unmapped;
  const rows: { code: string; label: string; opening: number | null; closing: number | null; section?: boolean }[] = [];
  const section = (label: string) => rows.push({ code: "", label, opening: null, closing: null, section: true });
  section("SITUACIÓN PATRIMONIAL");
  for (const row of report.inventory.balance) {
    rows.push({ code: row.code, label: row.name.trim(), opening: row.opening, closing: row.closing });
  }
  rows.push({ code: "", label: "Control · Activo menos Pasivo y Patrimonio", opening:
    Math.round(report.inventory.balance.filter(({ code }) => ["01", "02", "03"].includes(code))
      .reduce((total, row) => total + (row.code === "01" ? row.opening : -row.opening), 0) * 100) / 100,
    closing: difference });
  section("GANANCIAS Y PÉRDIDAS DEL EJERCICIO");
  for (const row of report.inventory.results) rows.push({ code: row.code, label: row.name.trim(), opening: null, closing: row.current });
  if (unmapped.length) {
    section("CUENTAS EXCLUIDAS DEL MODELO · REVISAR EN CONCILIACIÓN");
    for (const code of unmapped) rows.push({ code, label: report.trial.find((row) => row.code === code)?.name ?? "Cuenta excluida", opening: null, closing: null });
  }
  section("DETALLE DE INVENTARIO O REGISTRO AUXILIAR");
  for (const line of noteLines(detail, 92)) rows.push({ code: "", label: line, opening: null, closing: null });
  return rows;
}
