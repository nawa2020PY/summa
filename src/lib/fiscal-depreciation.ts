import { formatBookDate } from "@/lib/purchase-vat-book";
import { buildReportPdf, type ReportHeader } from "@/lib/report-pdf";
import { writeFormattedWorkbook } from "@/lib/financial-statements-xlsx";
import XLSX from "@/lib/xlsx-vendor";
import { roundGs } from "@/lib/asset-revaluation";

export const fiscalDepreciationTitle = "CUADRO DE DEPRECIACIÓN DE BIENES DEL ACTIVO FIJO";

const columns = [
  "Descripción del bien", "Costo de adquisición", "Fecha de adquisición", "Coef. revalúo",
  "% residual fiscal", "Residual fiscal", "Vida útil fiscal", "Vida fiscal restante",
  "Neto fiscal anterior", "Base fiscal", "Cuota fiscal", "Acumulada fiscal", "Neto fiscal al cierre",
  "Residual contable", "Vida útil contable", "Vida contable restante", "Neto contable anterior",
  "Base contable", "Cuota contable", "Cuota no deducible", "Acumulada contable", "Neto contable al cierre",
];
const groups = [
  { label: "BIENES", span: 4 },
  { label: "VALORES FISCALES", span: 9 },
  { label: "VALORES CONTABLES", span: 9 },
];
const moneyColumns = new Set([1, 5, 8, 9, 10, 11, 12, 13, 16, 17, 18, 19, 20, 21]);
const widths = columns.map((_, index) => index === 0 ? 42 : moneyColumns.has(index) ? 19 : index === 2 ? 16 : 13);
const number = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 8 });

type SavedLine = {
  assetId: string;
  groupName: string;
  code: string;
  description: string;
  residualPercent: number;
  residualFiscal: number;
  fiscalLifeYears: number;
  remainingYears: number;
  yearsDepreciated: number;
  netInitialFiscal: number;
  netInitialAccounting: number;
  coefficient: number;
  revaluedFiscal: number;
  revaluedAccounting: number;
  depreciationFiscal: number;
  depreciationAccounting: number;
  netFinalFiscal: number;
  netFinalAccounting: number;
};

type AssetInputs = {
  purchaseDate: string | null;
  fiscalCost: number;
  accountingCost: number;
  accountingLife: number;
};

type HistoricalLine = {
  from: string;
  to: string;
  depreciationFiscal: number;
  depreciationAccounting: number;
  netInitialFiscal: number;
  netInitialAccounting: number;
  netFinalFiscal: number;
  netFinalAccounting: number;
};

function nextDay(date: string) {
  const day = new Date(date);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

export function fiscalDepreciationRow(
  line: SavedLine, start: string, asset: AssetInputs | undefined, history: HistoricalLine[],
) {
  const date = asset?.purchaseDate;
  const isNew = !!date && date >= start;
  const last = history.at(-1);
  const historyComplete = isNew
    ? history.length === 0 && asset?.fiscalCost === line.netInitialFiscal &&
      asset?.accountingCost === line.netInitialAccounting
    : !!date && !!last && history[0].from <= date && history[0].to >= date && nextDay(last.to) === start &&
      history[0].netInitialFiscal === asset?.fiscalCost && history[0].netInitialAccounting === asset?.accountingCost &&
      last.netFinalFiscal === line.netInitialFiscal && last.netFinalAccounting === line.netInitialAccounting &&
      history.every((item, index) => index === 0 || (
        nextDay(history[index - 1].to) === item.from &&
        history[index - 1].netFinalFiscal === item.netInitialFiscal &&
        history[index - 1].netFinalAccounting === item.netInitialAccounting
      ));
  const cells = [
    `${line.code} · ${line.description}`, asset?.fiscalCost ?? null, date ? formatBookDate(date) : null,
    line.coefficient === 1 ? null : line.coefficient, line.residualPercent, line.residualFiscal,
    line.fiscalLifeYears, line.remainingYears, line.netInitialFiscal, line.revaluedFiscal, line.depreciationFiscal,
    historyComplete ? roundGs(history.reduce((sum, item) => sum + item.depreciationFiscal, line.depreciationFiscal)) : null,
    line.netFinalFiscal, roundGs(line.netFinalAccounting - line.revaluedAccounting + line.depreciationAccounting),
    asset?.accountingLife ?? null, asset ? Math.max(0, asset.accountingLife - line.yearsDepreciated) : null,
    line.netInitialAccounting, line.revaluedAccounting, line.depreciationAccounting,
    Math.max(0, roundGs(line.depreciationAccounting - line.depreciationFiscal)),
    historyComplete ? roundGs(history.reduce((sum, item) => sum + item.depreciationAccounting, line.depreciationAccounting)) : null,
    line.netFinalAccounting,
  ];
  return { group: line.groupName, cells };
}

type Report = {
  header: ReportHeader;
  representativeDocument: string;
  form: string;
  order: number;
  status: string;
  journalNumber: number | null;
  journalDebit: number | null;
  ledger: { net: number; accumulated: number; expense: number };
  rows: ReturnType<typeof fiscalDepreciationRow>[];
};

function reportRows(report: Report) {
  const groups = new Map<string, typeof report.rows>();
  for (const row of report.rows) {
    const group = groups.get(row.group) ?? [];
    group.push(row);
    groups.set(row.group, group);
  }
  const totals = columns.map((_, index) => moneyColumns.has(index) &&
    report.rows.length > 0 && report.rows.every(({ cells }) => typeof cells[index] === "number")
    ? roundGs(report.rows.reduce((sum, { cells }) => sum + Number(cells[index]), 0)) : null);
  const missing = report.rows.filter(({ cells }) => cells[11] === null).length;
  const missingIdentity = report.rows.filter(({ cells }) => cells[1] === null || cells[2] === null).length;
  const difference = (index: number, value: number) => totals[index] === null ? "pendiente" : `${number.format(totals[index] - value)} Gs`;
  const messages = [
    `Asiento vinculado: ${report.journalNumber ?? "sin contabilizar"}`,
    ...(report.journalDebit !== null && totals[18] !== null ? [
      `Depreciación del cuadro menos Debe de la cuenta 15.01: ${number.format(totals[18] - report.journalDebit)} Gs.`,
    ] : []),
    ...(missing ? [`Historial incompleto de ${missing} bien(es). Las depreciaciones acumuladas pendientes quedan en blanco.`] : []),
    ...(missingIdentity ? [`${missingIdentity} bien(es) sin costo o fecha de adquisición verificable en el maestro.`] : []),
    `Cuadro menos Mayor · depreciación del período: ${difference(18, report.ledger.expense)} · acumulada: ${difference(20, report.ledger.accumulated)}.`,
    `Neto contable del cuadro menos Propiedad, Planta y Equipo del Balance General: ${difference(21, report.ledger.net)}.`,
    ...(report.rows.some(({ cells }) => cells[3] !== null) ? ["Revisar respaldo del coeficiente de revalúo registrado para este ejercicio."] : []),
    "Costo, fecha documentada y vida útil contable según el maestro de Bienes de Uso.",
  ];
  return { groups, totals, messages };
}

export function buildFiscalDepreciationPdf(report: Report) {
  const { groups: byGroup, totals, messages } = reportRows(report);
  const printValue = (value: string | number | null) => typeof value === "number" ? number.format(value) : value ?? "";
  const rows: Parameters<typeof buildReportPdf>[0]["rows"] = [];
  for (const [group, lines] of byGroup) {
    rows.push({ cells: [group], span: 22 }, ...lines.map(({ cells }) => cells.map(printValue)));
  }
  rows.push([
    "TOTALES", ...totals.slice(1).map(printValue),
  ], ...messages.map((message) => ({ cells: [message], span: 22 })));
  return buildReportPdf({
    title: fiscalDepreciationTitle,
    subtitle: `RG 77/20 · Formulario ${report.form} · Orden ${report.order} · ${report.status}`,
    header: report.header,
    orientation: "landscape-a3",
    columns: columns.map((label, index) => ({ label, weight: widths[index], align: index === 0 ? "left" : "right" })),
    groups, rows, showTotal: false, totalSpan: 0, totalValues: [], footer: "Creado por SUMMA",
  });
}

export function buildFiscalDepreciationXlsx(report: Report) {
  const { header } = report;
  const { groups: byGroup, totals, messages } = reportRows(report);
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([[fiscalDepreciationTitle]]);
  const merges = ["A1:V1", "A3:I3", "J3:R3", "S3:V3", "A4:F4", "G4:I4", "J4:L4", "M4:R4",
    "S4:T4", "U4:V4", "A5:F5", "G5:I5", "J5:L5", "M5:R5", "S5:T5", "U5:V5", "A6:I6", "J6:V6",
    "A7:F7", "G7:I7", "J7:O7", "P7:V7", "A8:F8", "G8:I8", "J8:O8", "P8:V8", "A9:V9",
    "A10:D10", "E10:M10", "N10:V10"];
  const extra: Record<string, number> = { A1: 1, A9: 6, A10: 11, E10: 11, N10: 11 };
  const identity = [
    { A: "IDENTIFICACIÓN DEL CONTRIBUYENTE", J: "DATOS DE LA DECLARACIÓN JURADA", S: "EJERCICIO FISCAL" },
    { A: "RAZÓN SOCIAL O NOMBRES", G: "RUC", J: "FORMULARIO", M: "N° ORDEN", S: "DESDE", U: "HASTA" },
    { A: header.legalName, G: header.ruc, J: report.form, M: report.order, S: formatBookDate(header.desde), U: formatBookDate(header.hasta) },
    { A: "REPRESENTANTE LEGAL", J: "CONTADOR" },
    { A: "NOMBRES Y APELLIDOS", G: "RUC", J: "NOMBRES Y APELLIDOS", P: "RUC/CI" },
    { A: header.representativeName, G: report.representativeDocument, J: header.accountantName, P: header.accountantDocument },
  ];
  for (const [index, row] of identity.entries()) {
    for (const [col, value] of Object.entries(row)) {
      const address = `${col}${index + 3}`;
      XLSX.utils.sheet_add_aoa(sheet, [[value]], { origin: address });
      extra[address] = [0, 1, 3, 4].includes(index) ? 11 : 4;
    }
  }
  XLSX.utils.sheet_add_aoa(sheet, [[report.status], ["BIENES", null, null, null, "VALORES FISCALES",
    ...Array<null>(8).fill(null), "VALORES CONTABLES"], columns.map((_, index) => index + 1), columns], { origin: "A9" });
  for (const [index] of columns.entries()) {
    const col = XLSX.utils.encode_col(index);
    extra[`${col}11`] = extra[`${col}12`] = 11;
  }
  let line = 13;
  for (const [group, lines] of byGroup) {
    XLSX.utils.sheet_add_aoa(sheet, [[group]], { origin: `A${line}` });
    merges.push(`A${line}:V${line}`);
    extra[`A${line++}`] = 6;
    for (const { cells } of lines) {
      XLSX.utils.sheet_add_aoa(sheet, [cells], { origin: `A${line}` });
      for (const index of moneyColumns) extra[`${XLSX.utils.encode_col(index)}${line}`] = 8;
      line++;
    }
  }
  XLSX.utils.sheet_add_aoa(sheet, [["TOTALES", ...totals.slice(1)]], { origin: `A${line}` });
  extra[`A${line}`] = 6;
  for (const index of moneyColumns) {
    const col = XLSX.utils.encode_col(index);
    if (totals[index] === null) continue;
    extra[`${col}${line}`] = 7;
    sheet[`${col}${line}`].f = `SUM(${col}13:${col}${line - 1})`;
  }
  for (const message of [...messages, "Creado por SUMMA"]) {
    XLSX.utils.sheet_add_aoa(sheet, [[message]], { origin: `A${++line}` });
    merges.push(`A${line}:V${line}`);
  }
  sheet["!cols"] = widths.map((wch) => ({ wch }));
  sheet["!merges"] = merges.map(XLSX.utils.decode_range);
  XLSX.utils.book_append_sheet(book, sheet, "Cuadro");
  return writeFormattedWorkbook(book, [{ styles: {}, extra, breaks: [], color: "FF15847E", landscape: true, paperSize: 8 }]);
}
