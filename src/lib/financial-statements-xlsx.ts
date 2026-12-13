import XLSX from "@/lib/xlsx-vendor";
import { formatBookDate } from "@/lib/purchase-vat-book";
import { balanceLayout, resultsLayout, type buildFinancialStatements, type FiscalPeriod, type ReportRow } from "@/lib/financial-statements";

type Identity = {
  legalName: string;
  ruc: string;
  representativeName: string | null;
  accountantName: string | null;
  accountantDocument: string | null;
  auditorName: string | null;
  auditorDocument: string | null;
};

const amountFormat = '#,##0.##;[Red](#,##0.##)';
const firstDetail = 14;
const excelRows = (rows: ReportRow[]) => new Map(rows.map(({ code }, index) => [code, firstDetail + index]));

export function buildFinancialStatementsXlsx(
  company: Identity,
  { current, previous }: { current: FiscalPeriod; previous: FiscalPeriod },
  report: ReturnType<typeof buildFinancialStatements>,
) {
  const book = XLSX.utils.book_new();
  const resultsByCode = excelRows(report.results);
  const currentResult = report.results.find((row) => row.code === "20")!;
  for (const [name, title, annex, rows, layout] of [
    ["B. GRAL", "BALANCE GENERAL", 1, report.balance, balanceLayout],
    ["E. RESUL.", "ESTADO DE RESULTADOS", 2, report.results, resultsLayout],
  ] as const) {
    const indices = excelRows(rows);
    const status = [
      !report.checks.current.closed && "Ejercicio actual sin asiento de cierre contabilizado.",
      !report.checks.previous.closed && "Ejercicio comparativo sin asiento de cierre contabilizado.",
    ].filter(Boolean).join(" ");
    const sheet = XLSX.utils.aoa_to_sheet([
      [`ANEXO Nº ${annex}`],
      [title],
      [status],
      ["1. Identificación del Contribuyente", null, null, null, null, null, "2. Periodo Fiscal"],
      ["Razón Social", null, null, null, "R.U.C.", null, "Desde", "Hasta"],
      [company.legalName, null, null, null, company.ruc, null, formatBookDate(current.from), formatBookDate(current.to)],
      [null, null, null, null, null, null, formatBookDate(previous.from), formatBookDate(previous.to)],
      [],
      ["3. Representante Legal", null, null, "4. Identificador del Contador", null, null, "5. Identificador del Auditor"],
      ["Nombres y Apellidos", null, null, "Nombres y Apellidos", "R.U.C.", null, "Nombres y Apellidos", "R.U.C."],
      [company.representativeName, null, null, company.accountantName, company.accountantDocument, null,
        company.auditorName, company.auditorDocument],
      [],
      ["CÓDIGO", "RUBRO", null, null, null, null, current.to.slice(0, 4), previous.to.slice(0, 4)],
      ...rows.map((row) => [
        row.code, `${"  ".repeat(row.code.split(".").length - 1)}${row.name}`, null, null, null, null,
        row.current, row.previous,
      ]),
    ]);
    const merges = ["A1:H1", "A2:H2", "A3:H3", "A4:F4", "G4:H4", "A5:D5", "A6:D6",
      "A9:C9", "D9:F9", "G9:H9", "A10:C10", "A11:C11", "B13:F13",
      ...rows.map((_, index) => `B${firstDetail + index}:F${firstDetail + index}`)];
    sheet["!cols"] = [19, 32, 14, 32, 16, 5, 27, 27].map((wch) => ({ wch }));
    for (const [index, row] of rows.entries()) {
      for (const [column, period] of [["G", "current"], ["H", "previous"]] as const) {
        const cell = sheet[`${column}${firstDetail + index}`];
        cell.z = amountFormat;
        const terms = layout.formulas[row.code];
        if (terms) {
          cell.f = terms.map((term, i) => {
            const negative = term.startsWith("-");
            const code = negative ? term.slice(1) : term;
            return `${negative ? "-" : i ? "+" : ""}${column}${indices.get(code)}`;
          }).join("");
        } else if (row.code === "03.03.02") {
          const adjustment = Math.round((row[period] - currentResult[period]) * 100) / 100;
          cell.f = `'E. RESUL.'!${column}${resultsByCode.get("20")}${adjustment > 0 ? "+" : ""}${adjustment || ""}`;
        }
      }
    }
    if (annex === 1) {
      const row = rows.length + firstDetail + 1;
      XLSX.utils.sheet_add_aoa(sheet, [["CONTROL ACTIVO − PASIVO − PATRIMONIO"]], { origin: `A${row}` });
      merges.push(`A${row}:F${row}`);
      for (const [column, period] of [["G", "current"], ["H", "previous"]] as const) {
        XLSX.utils.sheet_add_aoa(sheet, [[report.checks[period].difference]], { origin: `${column}${row}` });
        const cell = sheet[`${column}${row}`];
        cell.z = amountFormat;
        cell.f = `${column}${indices.get("01")}-${column}${indices.get("02")}-${column}${indices.get("03")}`;
      }
    }
    for (const [index, period] of (["current", "previous"] as const).entries()) {
      const unmapped = report.checks[period].unmapped;
      if (!unmapped.length) continue;
      const row = rows.length + firstDetail + 3 + index;
      const label = period === "current" ? "Actual" : "Comparativo";
      XLSX.utils.sheet_add_aoa(sheet, [[`${label} · Cuentas sin rubro: ${unmapped.join(", ")}`]], { origin: `A${row}` });
      merges.push(`A${row}:H${row}`);
    }
    sheet["!merges"] = merges.map(XLSX.utils.decode_range);
    XLSX.utils.book_append_sheet(book, sheet, name);
  }

  const trial = XLSX.utils.aoa_to_sheet([
    ["BALANCE DE COMPROBACIÓN"],
    [company.legalName, formatBookDate(current.from), formatBookDate(current.to)],
    ["CÓDIGO", "CUENTA", "SALDO INICIAL", "DEBE", "HABER", "SALDO FINAL"],
    ...report.trial.map(({ code, name, opening, debit, credit, closing }) => [code, name, opening, debit, credit, closing]),
  ]);
  trial["!cols"] = [19, 52, 20, 20, 20, 20].map((wch) => ({ wch }));
  const lastRow = report.trial.length + 4;
  XLSX.utils.sheet_add_aoa(trial, [["TOTALES", "", ...(["opening", "debit", "credit", "closing"] as const).map((key) =>
    report.trial.reduce((sum, row) => sum + row[key], 0),
  )]], { origin: `A${lastRow}` });
  for (const column of ["C", "D", "E", "F"]) {
    for (let row = 4; row <= lastRow; row++) trial[`${column}${row}`].z = amountFormat;
    if (lastRow > 4) trial[`${column}${lastRow}`].f = `SUM(${column}4:${column}${lastRow - 1})`;
  }
  XLSX.utils.book_append_sheet(book, trial, "B. COMPROB.");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
