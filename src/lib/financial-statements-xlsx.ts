import { inventoryBookRows, inventoryBookTitle } from "@/lib/inventory-book";
import { inventoryStockTotals, type InventoryStockFile } from "@/lib/inventory-stock";
import { cashFlowLayout } from "@/lib/cash-flow";
import { equityTitle } from "@/lib/equity-statement";
import { noteFields, noteLines, notesTitle, type FinancialNotes } from "@/lib/financial-notes";
import XLSX from "@/lib/xlsx-vendor";
import type { WorkSheet } from "xlsx";
import { formatBookDate } from "@/lib/purchase-vat-book";
import { balanceLayout, resultsLayout, type buildFinancialStatements, type FiscalPeriod } from "@/lib/financial-statements";
import { financialXlsxStyles } from "@/lib/financial-statements-xlsx-styles";
import template from "../../data/estados-financieros-formato.json";

type Identity = {
  legalName: string;
  ruc: string;
  representativeName: string | null;
  accountantName: string | null;
  accountantDocument: string | null;
  auditorName: string | null;
  auditorDocument: string | null;
};

type SheetStyle = {
  color: string;
  breaks: number[];
  styles: Record<string, string>;
  extra?: Record<string, number>;
  landscape?: boolean;
  paperSize?: number;
};

export function writeFormattedWorkbook(book: ReturnType<typeof XLSX.utils.book_new>, styles: SheetStyle[]) {
  const archive = XLSX.CFB.read(XLSX.write(book, { type: "buffer", bookType: "xlsx" }), { type: "buffer" });
  const replace = (entry: { content: Uint8Array; size: number }, xml: string) => {
    entry.content = Buffer.from(xml);
    entry.size = entry.content.length;
  };
  replace(XLSX.CFB.find(archive, "/xl/styles.xml"), financialXlsxStyles);
  styles.forEach(({ color, breaks, styles: rowStyles, extra, landscape, paperSize = 9 }, index) => {
    const entry = XLSX.CFB.find(archive, `/xl/worksheets/sheet${index + 1}.xml`);
    const pageBreaks = breaks.length
      ? `<rowBreaks count="${breaks.length}" manualBreakCount="${breaks.length}">${breaks.map((row) =>
        `<brk id="${row}" min="0" max="16383" man="1"/>`).join("")}</rowBreaks>`
      : "";
    const print = '<pageMargins left="0.88582677165354" right="0.39370078740157" top="0.39370078740157" bottom="0.39370078740157" header="0.3" footer="0.3"/>'
      + `<pageSetup paperSize="${paperSize}" orientation="${landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/>`
      + pageBreaks;
    const xml = Buffer.from(entry.content).toString("utf8")
      .replace(/(<worksheet[^>]*>)/, `$1<sheetPr><tabColor rgb="${color}"/><pageSetUpPr fitToPage="1"/></sheetPr>`)
      .replace(/<c r="([A-Z]+)(\d+)"([^>]*)>/g, (cell, column: string, row: string, attrs: string) => {
        const address = `${column}${row}`;
        const fallback = column.length === 1 ? rowStyles[row]?.[column.charCodeAt(0) - 65] : undefined;
        const style = extra?.[address] ?? (fallback && fallback !== "." ? parseInt(fallback, 36) : 0);
        return `<c r="${address}" s="${style}"${attrs.replace(/ s="\d+"/g, "")}>`;
      })
      .replace(/<ignoredErrors>|<\/worksheet>/, (tag) => print + tag);
    replace(entry, xml);
  });
  return XLSX.CFB.write(archive, { type: "buffer", fileType: "zip", compression: true }) as Buffer;
}

export function buildFinancialStatementsXlsx(
  company: Identity,
  { current, previous }: { current: FiscalPeriod; previous: FiscalPeriod },
  report: ReturnType<typeof buildFinancialStatements>,
  notes: FinancialNotes = {},
  stock: InventoryStockFile | null = null,
) {
  const book = XLSX.utils.book_new();
  const sheetStyles: SheetStyle[] = [];
  const currentResult = report.results.find((row) => row.code === "20")!;
  const status = [
    !report.checks.current.closed && `Falta el cierre para el ejercicio (${current.to.slice(0, 4)}).`,
    !report.checks.previous.closed && `Falta el cierre para el ejercicio (${previous.to.slice(0, 4)}).`,
  ].filter(Boolean).join(" ");

  function identityRows(title: string, annex: number | null) {
    return [
      [annex ? `ANEXO Nº ${annex}` : title],
      [annex ? title : "INFORME AUXILIAR"],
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
    ];
  }

  function applyTemplateCells(sheet: WorkSheet, rowStyles: Record<string, string>) {
    for (const [row, styles] of Object.entries(rowStyles)) {
      for (const [col, style] of [...styles].entries()) {
        if (style === ".") continue;
        const address = `${XLSX.utils.encode_col(col)}${row}`;
        sheet[address] ??= { t: "s", v: "" };
      }
    }
  }

  for (const [name, title, annex, rows, layout, model] of [
    ["B. GRAL", "BALANCE GENERAL", 1, report.balance, balanceLayout, template.balance],
    ["E. RESUL.", "ESTADO DE RESULTADOS", 2, report.results, resultsLayout, template.results],
  ] as const) {
    const slots: Record<string, number> = model.slots;
    const sheet = XLSX.utils.aoa_to_sheet([]);
    const merges = [...model.merges];
    const extra: Record<string, number> = {};
    const identity = identityRows(title, annex);
    for (const start of model.headers) {
      XLSX.utils.sheet_add_aoa(sheet, identity, { origin: `A${start}` });
      XLSX.utils.sheet_add_aoa(sheet, [[Number(current.to.slice(0, 4)), Number(previous.to.slice(0, 4))]],
        { origin: `G${start + 12}` });
      if (!status) extra[`A${start + 2}`] = 0;
    }
    for (const row of rows) {
      const index = slots[row.code];
      XLSX.utils.sheet_add_aoa(sheet, [[
        row.code, `${"   ".repeat(row.code.split(".").length - 1)}${row.name}`, null, null, null, null,
        row.current, row.previous,
      ]], { origin: `A${index}` });
      for (const [column, period] of [["G", "current"], ["H", "previous"]] as const) {
        const cell = sheet[`${column}${index}`];
        const terms = layout.formulas[row.code];
        if (terms) {
          cell.f = terms.map((term, i) => {
            const negative = term.startsWith("-");
            const code = negative ? term.slice(1) : term;
            return `${negative ? "-" : i ? "+" : ""}${column}${slots[code]}`;
          }).join("");
        } else if (row.code === "03.03.02") {
          const adjustment = Math.round((row[period] - currentResult[period]) * 100) / 100;
          cell.f = `'E. RESUL.'!${column}${template.results.slots["20"]}${adjustment > 0 ? "+" : ""}${adjustment || ""}`;
        }
      }
    }
    XLSX.utils.sheet_add_aoa(sheet, [["Creado por SUMMA"]], { origin: `A${model.footer}` });
    if (annex === 1) {
      const row = model.footer + 2;
      XLSX.utils.sheet_add_aoa(sheet, [["CONTROL ACTIVO − PASIVO − PATRIMONIO"]], { origin: `A${row}` });
      merges.push(`A${row}:F${row}`);
      for (const [column, period] of [["G", "current"], ["H", "previous"]] as const) {
        const address = `${column}${row}`;
        XLSX.utils.sheet_add_aoa(sheet, [[report.checks[period].difference]], { origin: address });
        sheet[address].f = `${column}${slots["01"]}-${column}${slots["02"]}-${column}${slots["03"]}`;
        extra[address] = 8;
      }
    }
    for (const [index, period] of (["current", "previous"] as const).entries()) {
      const unmapped = report.checks[period].unmapped;
      if (!unmapped.length) continue;
      const row = model.footer + 4 + index;
      const label = period === "current" ? "Actual" : "Comparativo";
      XLSX.utils.sheet_add_aoa(sheet, [[`${label} · Cuentas sin rubro: ${unmapped.join(", ")}`]], { origin: `A${row}` });
      merges.push(`A${row}:H${row}`);
      extra[`A${row}`] = 3;
    }
    applyTemplateCells(sheet, model.styles);
    sheet["!merges"] = merges.map(XLSX.utils.decode_range);
    sheet["!cols"] = model.widths.map((width) => ({ width }));
    sheet["!rows"] = [];
    for (const [row, hpt] of Object.entries(model.height)) sheet["!rows"][Number(row) - 1] = { hpt };
    XLSX.utils.book_append_sheet(book, sheet, name);
    sheetStyles.push({ color: model.color, breaks: model.breaks, styles: model.styles, extra });
  }

  for (const [section, name, title, color] of [
    ["aux", "H.A. FLUJO", "HOJA AUXILIAR FLUJO EFECTIVO", "FFE7DF1E"],
    ["flow", "F. EFECTIVO", "ESTADO DE FLUJO DE EFECTIVO", "FFFF851A"],
  ] as const) {
    const sheet = XLSX.utils.aoa_to_sheet(identityRows(title, section === "flow" ? 3 : null));
    if (section === "aux") {
      sheet.A1.v = "HOJA AUXILIAR";
      sheet.A2.v = title;
    }
    const rowStyles = Object.fromEntries(Object.entries(template.balance.styles).filter(([row]) => Number(row) <= 13));
    const merges = template.balance.merges.filter((range) => Number(range.match(/\d+$/)?.[0]) < 13);
    const extra: Record<string, number> = status ? {} : { A3: 0 };
    XLSX.utils.sheet_add_aoa(sheet, [[Number(current.to.slice(0, 4)), Number(previous.to.slice(0, 4))]], { origin: "G13" });
    const rows = new Map((section === "aux" ? report.cashAux : report.cashFlow).map((row) => [row.code, row]));
    for (const item of cashFlowLayout[section]) {
      const row = rows.get(String(item.row));
      if (!row) continue;
      merges.push(`A${item.row}:F${item.row}`);
      const subtotal = /^[A-ZÁÉÍÓÚÜÑ]/.test(item.name) && item.name === item.name.toUpperCase();
      extra[`A${item.row}`] = subtotal ? 6 : 0;
      XLSX.utils.sheet_add_aoa(sheet, [[row.name]], { origin: `A${item.row}` });
      if (!item.value) continue;
      for (const [col, period] of [["G", "current"], ["H", "previous"]] as const) {
        const address = `${col}${item.row}`;
        XLSX.utils.sheet_add_aoa(sheet, [[row[period]]], { origin: address });
        extra[address] = subtotal ? 7 : 8;
        if (!item.terms.length || item.terms[0].startsWith("exchange:")) continue;
        sheet[address].f = item.terms.map((term, i) => {
          const negative = term.startsWith("-");
          const [source, key] = (negative ? term.slice(1) : term).split(":");
          const value = source === "open"
            ? `(${(report.cashOpening[period][key] ?? 0) / 100})`
            : source === "close" ? `'B. GRAL'!${col}${(template.balance.slots as Record<string, number>)[key]}`
              : source === "result" ? `'E. RESUL.'!${col}${(template.results.slots as Record<string, number>)[key]}`
                : source === "aux" && section === "flow" ? `'H.A. FLUJO'!${col}${key}` : `${col}${key}`;
          const offset = source === "close" || source === "result" ? report.cashValuationOffsets[period][key] : 0;
          return `${negative ? "-" : i ? "+" : ""}${offset ? `(${value}-(${offset}))` : value}`;
        }).join("");
      }
    }
    if (section === "flow") {
      XLSX.utils.sheet_add_aoa(sheet, [["DIFERENCIA DE EFECTIVO CON BALANCE GENERAL"]], { origin: "A42" });
      merges.push("A42:F42");
      for (const [col, period] of [["G", "current"], ["H", "previous"]] as const) {
        XLSX.utils.sheet_add_aoa(sheet, [[report.cashChecks[period]]], { origin: `${col}42` });
        sheet[`${col}42`].f = `${col}38-'B. GRAL'!${col}${template.balance.slots["01.01.01"]}`;
        extra[`${col}42`] = 7;
      }
      XLSX.utils.sheet_add_aoa(sheet, [[
        "Asientos de revalúo por revisar", null, null, null, null, null,
        report.cashExchangeReview.current, report.cashExchangeReview.previous,
      ]], { origin: "A44" });
      merges.push("A44:F44");
    }
    applyTemplateCells(sheet, rowStyles);
    sheet["!cols"] = template.balance.widths.map((width) => ({ width }));
    sheet["!merges"] = merges.map(XLSX.utils.decode_range);
    XLSX.utils.book_append_sheet(book, sheet, name);
    sheetStyles.push({ styles: rowStyles, extra, color, breaks: [] });
  }

  {
    const sheet = XLSX.utils.aoa_to_sheet(identityRows(equityTitle, 4));
    const styles = Object.fromEntries(Object.entries(template.balance.styles).filter(([row]) => Number(row) < 13));
    const merges = template.balance.merges.filter((range) => Number(range.match(/\d+$/)?.[0]) < 13);
    const extra: Record<string, number> = status ? {} : { A3: 0 };
    XLSX.utils.sheet_add_aoa(sheet, [
      ["CONCEPTO", "CAPITAL INTEGRADO", "RESERVAS", null, null, "RESULTADOS", null, "PATRIMONIO NETO"],
      [null, null, "LEGAL", "DE REVALÚO", "OTRAS RESERVAS", "ACUMULADOS", "DEL EJERCICIO"],
    ], { origin: "A13" });
    merges.push("A13:A14", "B13:B14", "C13:E13", "F13:G13", "H13:H14");
    for (const address of ["A13", "B13", "C13", "F13", "H13", "C14", "D14", "E14", "F14", "G14"]) extra[address] = 11;

    let line = 15;
    for (const key of ["previous", "current"] as const) {
      const balanceColumn = key === "previous" ? "H" : "G";
      const period = key === "previous" ? previous : current;
      const year = period.to.slice(0, 4);
      XLSX.utils.sheet_add_aoa(sheet, [[`MOVIMIENTOS DEL EJERCICIO ${year}`]], { origin: `A${line}` });
      merges.push(`A${line}:H${line}`);
      extra[`A${line++}`] = 11;
      const first = line;
      for (const row of report.equity[key]) {
        const check = row.code === "check";
        const closing = row.code === "closing";
        XLSX.utils.sheet_add_aoa(sheet, [[row.name, ...row.values.map((value, index) =>
          check && index < 6 ? null : value)]], { origin: `A${line}` });
        extra[`A${line}`] = closing || check || row.code === "opening" ? 6 : 0;
        for (const column of "BCDEFGH") {
          const address = `${column}${line}`;
          if (!sheet[address]) continue;
          extra[address] = closing || check || row.code === "opening" ? 7 : 8;
          if (check) {
            sheet[address].f = `ROUND(H${line - 1}-'B. GRAL'!${balanceColumn}${template.balance.slots["03"]},2)`;
          } else if (column === "H") {
            sheet[address].f = `ROUND(SUM(B${line}:G${line}),2)`;
          } else if (closing) {
            sheet[address].f = `ROUND(SUM(${column}${first}:${column}${line - 1}),2)`;
          } else if (row.code === "income" && column === "G") {
            sheet[address].f = `'E. RESUL.'!${balanceColumn}${template.results.slots["20"]}`;
          }
        }
        line++;
      }
      line++;
    }
    XLSX.utils.sheet_add_aoa(sheet, [["Creado por SUMMA"]], { origin: `A${line}` });
    applyTemplateCells(sheet, styles);
    sheet["!cols"] = [60, 20, 18, 18, 20, 19, 19, 22].map((wch) => ({ wch }));
    sheet["!merges"] = merges.map(XLSX.utils.decode_range);
    XLSX.utils.book_append_sheet(book, sheet, "P. NETO");
    sheetStyles.push({ styles, extra, color: "FF1ABCBA", breaks: [], landscape: true });
  }

  {
    const sheet = XLSX.utils.aoa_to_sheet(identityRows(notesTitle, 5));
    const styles = Object.fromEntries(Object.entries(template.balance.styles).filter(([row]) => Number(row) < 13));
    const merges = template.balance.merges.filter((range) => Number(range.match(/\d+$/)?.[0]) < 13);
    const extra: Record<string, number> = status ? {} : { A3: 0 };
    XLSX.utils.sheet_add_aoa(sheet, [[
      "REFERENCIAS CONTABLES (Gs.)", null, null, null, null, null, current.to.slice(0, 4), previous.to.slice(0, 4),
    ]], { origin: "A13" });
    merges.push("A13:F13");
    extra.A13 = extra.G13 = extra.H13 = 11;
    let line = 14;
    for (const [index, { label, value }] of report.notesAmounts.current.entries()) {
      XLSX.utils.sheet_add_aoa(sheet, [[
        label, null, null, null, null, null, value, report.notesAmounts.previous[index].value,
      ]], { origin: `A${line}` });
      merges.push(`A${line}:F${line}`);
      extra[`G${line}`] = extra[`H${line}`] = 8;
      line++;
    }
    for (const [key, label] of noteFields) {
      XLSX.utils.sheet_add_aoa(sheet, [[label.toUpperCase()]], { origin: `A${++line}` });
      merges.push(`A${line}:H${line}`);
      extra[`A${line++}`] = 11;
      for (const text of noteLines(notes[key], 85)) {
        XLSX.utils.sheet_add_aoa(sheet, [[text]], { origin: `A${line}` });
        merges.push(`A${line}:H${line}`);
        line++;
      }
    }
    XLSX.utils.sheet_add_aoa(sheet, [["Creado por SUMMA"]], { origin: `A${line + 1}` });
    applyTemplateCells(sheet, styles);
    sheet["!cols"] = template.balance.widths.map((width) => ({ width }));
    sheet["!merges"] = merges.map(XLSX.utils.decode_range);
    XLSX.utils.book_append_sheet(book, sheet, "NOTAS");
    sheetStyles.push({ styles, extra, color: "FF7D5BBE", breaks: [], landscape: true });
  }

  {
    const sheet = XLSX.utils.aoa_to_sheet(identityRows("CONCILIACIÓN DE ESTADOS FINANCIEROS", null));
    const styles = Object.fromEntries(Object.entries(template.balance.styles).filter(([row]) => Number(row) < 13));
    const merges = template.balance.merges.filter((range) => Number(range.match(/\d+$/)?.[0]) < 13);
    const extra: Record<string, number> = status ? {} : { A3: 0 };
    XLSX.utils.sheet_add_aoa(sheet, [[
      "CONTROL CONTABLE", null, null, null, null, null, current.to.slice(0, 4), previous.to.slice(0, 4),
    ]], { origin: "A13" });
    merges.push("A13:F13");
    extra.A13 = extra.G13 = extra.H13 = 11;
    let line = 14;
    for (const [index, control] of report.reconciliation.current.controls.entries()) {
      XLSX.utils.sheet_add_aoa(sheet, [[
        control.label, null, null, null, null, null, control.amount, report.reconciliation.previous.controls[index].amount,
      ]], { origin: `A${line}` });
      merges.push(`A${line}:F${line}`);
      extra[`G${line}`] = extra[`H${line++}`] = 23;
    }
    for (const [key, period] of [["current", current], ["previous", previous]] as const) {
      line++;
      XLSX.utils.sheet_add_aoa(sheet, [
        [`CUENTAS EXCLUIDAS · ${formatBookDate(period.from)} al ${formatBookDate(period.to)}`],
        ["CÓDIGO", "CUENTA", "MOTIVO", "SALDO INICIAL", "DEBE", "HABER", "SALDO FINAL", "IMPORTE EXCLUIDO"],
      ], { origin: `A${line}` });
      merges.push(`A${line}:H${line}`);
      extra[`A${line++}`] = 11;
      for (const col of "ABCDEFGH") extra[`${col}${line}`] = 11;
      line++;
      const excluded = report.reconciliation[key].excluded;
      for (const row of excluded) {
        XLSX.utils.sheet_add_aoa(sheet, [[
          row.code, row.name, row.reason, row.opening, row.debit, row.credit, row.closing, row.excludedAmount,
        ]], { origin: `A${line}` });
        for (const col of "DEFGH") extra[`${col}${line}`] = 23;
        line++;
      }
      if (!excluded.length) {
        XLSX.utils.sheet_add_aoa(sheet, [["Sin cuentas excluidas con saldo o movimiento neto."]], { origin: `A${line}` });
        merges.push(`A${line}:H${line++}`);
      }
    }
    XLSX.utils.sheet_add_aoa(sheet, [["Creado por SUMMA"]], { origin: `A${line + 1}` });
    applyTemplateCells(sheet, styles);
    sheet["!cols"] = [17, 34, 35, 17, 16, 16, 17, 21].map((wch) => ({ wch }));
    sheet["!merges"] = merges.map(XLSX.utils.decode_range);
    XLSX.utils.book_append_sheet(book, sheet, "CONCILIACIÓN");
    sheetStyles.push({ styles, extra, color: "FF427EAE", breaks: [], landscape: true });
  }

  {
    const identity = identityRows(inventoryBookTitle, null);
    identity[1] = [`Ejercicio del ${formatBookDate(current.from)} al ${formatBookDate(current.to)}`];
    identity[3][6] = "2. Ejercicio fiscal";
    identity[6] = [];
    identity[2] = [report.checks.current.closed ? "" : "Ejercicio sin cierre contabilizado."];
    const sheet = XLSX.utils.aoa_to_sheet(identity);
    const styles = Object.fromEntries(Object.entries(template.balance.styles).filter(([row]) => Number(row) < 13));
    const merges = template.balance.merges.filter((range) => Number(range.match(/\d+$/)?.[0]) < 13);
    const extra: Record<string, number> = report.checks.current.closed ? { A3: 0 } : {};
    XLSX.utils.sheet_add_aoa(sheet, [["CÓDIGO", "CONCEPTO", null, null, null, null, "AL INICIO (Gs.)", "AL CIERRE (Gs.)"]], { origin: "A13" });
    merges.push("B13:F13");
    extra.A13 = extra.B13 = extra.G13 = extra.H13 = 11;
    let line = 14;
    for (const row of inventoryBookRows(report, notes.inventory || stock?.filename)) {
      if (row.section) {
        XLSX.utils.sheet_add_aoa(sheet, [[row.label]], { origin: `A${line}` });
        merges.push(`A${line}:H${line}`);
        extra[`A${line}`] = 11;
      } else {
        XLSX.utils.sheet_add_aoa(sheet, [[row.code, row.label, null, null, null, null, row.opening, row.closing]], { origin: `A${line}` });
        merges.push(`B${line}:F${line}`);
        extra[`G${line}`] = extra[`H${line}`] = 23;
      }
      line++;
    }
    if (stock) {
      XLSX.utils.sheet_add_aoa(sheet, [[`Planilla de mercaderías · ${stock.filename}`]], { origin: `A${++line}` });
      merges.push(`A${line}:H${line}`);
      extra[`A${line++}`] = 11;
      XLSX.utils.sheet_add_aoa(sheet, [["Código", "Descripción", null, null, "Unidad", "Cantidad", "Costo unitario Gs.", "Importe Gs."]],
        { origin: `A${line}` });
      merges.push(`B${line}:D${line}`);
      for (const col of "ABEFGH") extra[`${col}${line}`] = 11;
      line++;
      const first = line;
      for (const row of stock.rows) {
        XLSX.utils.sheet_add_aoa(sheet, [[row.code, row.description, null, null, row.unit, row.quantity, row.unitCost, row.amount]],
          { origin: `A${line}` });
        merges.push(`B${line}:D${line}`);
        extra[`H${line}`] = 23;
        sheet[`H${line}`].f = `ROUND(F${line}*G${line},2)`;
        line++;
      }
      const summaryLine = line;
      for (const { label, value } of inventoryStockTotals(stock, report.trial)) {
        XLSX.utils.sheet_add_aoa(sheet, [[label, null, null, null, null, null, null, value]], { origin: `A${line}` });
        merges.push(`A${line}:G${line}`);
        extra[`H${line++}`] = 23;
      }
      if (line > first + 3) sheet[`H${summaryLine}`].f = `ROUND(SUM(H${first}:H${summaryLine - 1}),2)`;
      sheet[`H${summaryLine + 2}`].f = `ROUND(H${summaryLine}-H${summaryLine + 1},2)`;
    }
    XLSX.utils.sheet_add_aoa(sheet, [["Creado por SUMMA"]], { origin: `A${line + 1}` });
    applyTemplateCells(sheet, styles);
    sheet["!merges"] = merges.map(XLSX.utils.decode_range);
    sheet["!cols"] = template.balance.widths.map((width) => ({ width }));
    XLSX.utils.book_append_sheet(book, sheet, "LIBRO INVENTARIO");
    sheetStyles.push({ color: "FF205C67", breaks: [], styles, extra, landscape: true });
  }

  const trial = XLSX.utils.aoa_to_sheet([
    ...identityRows("BALANCE DE COMPROBACIÓN", null),
    ["CÓDIGO", "CUENTA", null, null, null, null, "SALDO INICIAL", "DEBE", "HABER", "SALDO FINAL"],
    ...report.trial.map(({ code, name, opening, debit, credit, closing }) =>
      [code, name, null, null, null, null, opening, debit, credit, closing]),
  ]);
  trial["!cols"] = [...template.balance.widths, 20, 20].map((width) => ({ width }));
  trial["!merges"] = [
    ...template.balance.merges.filter((range) => Number(range.match(/\d+$/)?.[0]) < 13)
      .map((range) => /^A[123]:H[123]$/.test(range) ? range.replace(":H", ":J") : range),
    ...Array.from({ length: report.trial.length + 1 }, (_, i) => `B${i + 13}:F${i + 13}`),
  ].map(XLSX.utils.decode_range);
  const lastRow = report.trial.length + 14;
  const rowStyles = Object.fromEntries(Object.entries(template.balance.styles).filter(([row]) => Number(row) < 13));
  const extra: Record<string, number> = status ? {} : { A3: 0 };
  const trialColumns = ["G", "H", "I", "J"] as const;
  XLSX.utils.sheet_add_aoa(trial, [["TOTALES"]], { origin: `A${lastRow}` });
  trial["!merges"].push(XLSX.utils.decode_range(`A${lastRow}:F${lastRow}`));
  extra[`A${lastRow}`] = 6;
  for (const [index, key] of (["opening", "debit", "credit", "closing"] as const).entries()) {
    const column = trialColumns[index];
    const address = `${column}${lastRow}`;
    XLSX.utils.sheet_add_aoa(trial, [[report.trial.reduce((sum, row) => sum + row[key], 0)]], { origin: address });
    if (lastRow > 14) trial[address].f = `SUM(${column}14:${column}${lastRow - 1})`;
    for (let row = 14; row < lastRow; row++) extra[`${column}${row}`] = 8;
    extra[address] = 7;
    extra[`${column}13`] = 5;
  }
  extra.A13 = extra.B13 = 5;
  applyTemplateCells(trial, rowStyles);
  XLSX.utils.book_append_sheet(book, trial, "B. COMPROB.");
  sheetStyles.push({ color: "FF44788A", breaks: [], styles: rowStyles, extra });
  return writeFormattedWorkbook(book, sheetStyles);
}
