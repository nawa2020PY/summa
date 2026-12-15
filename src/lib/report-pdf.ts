/**
 * Diseño predeterminado de los informes impresos.
 * Los reportes nuevos usan esta vista previa en PDF: hoja A4 horizontal,
 * título centrado, bloques de identificación y tabla con total.
 */

export type ReportHeader = {
  legalName: string;
  activity?: string;
  ruc: string;
  representativeName: string;
  accountantName: string;
  accountantDocument: string;
  auditor?: { name: string; document: string };
  desde: string;
  hasta: string;
};

export type ReportColumn = {
  label: string;
  weight: number;
  align?: "left" | "center" | "right";
};

export type ReportGroup = {
  label: string;
  span: number;
};

export type ReportPageMode = "pages" | "number" | "hide";

const SUBTITLE_SPACE = 11;
const TRANSPORT_HEIGHT = 12;

export type ReportPdfInput = {
  subtitle?: string;
  title: string;
  header: ReportHeader;
  encabezado?: string;
  omitFiscalPeriod?: boolean;
  alternateRows?: boolean;
  columns: ReportColumn[];
  groups: ReportGroup[];
  rows: (string[] | {
    cells: string[];
    span?: number;
    separator?: boolean;
    center?: boolean;
    grid?: boolean;
    keepWithNext?: boolean;
    transportCents?: readonly [number, number];
  })[];
  transport?: { formatCents: (value: number) => string };
  orientation?: "portrait" | "landscape-a3";
  bodyGrid?: boolean;
  headerRuleOnly?: boolean;
  footer?: string;
  showTotal?: boolean;
  totalLabel?: string;
  totalSpan: number;
  totalValues: string[];
  pageMode?: ReportPageMode;
};

const PAGE_W = 841.89;
const PAGE_H = 595.28;
const pageWidth = (input: ReportPdfInput) =>
  input.orientation === "landscape-a3" ? 1190.55 : input.orientation === "portrait" ? PAGE_H : PAGE_W;
const pageHeight = (input: ReportPdfInput) =>
  input.orientation === "landscape-a3" ? PAGE_W : input.orientation === "portrait" ? PAGE_W : PAGE_H;
const MARGIN_X = 22;
const MARGIN_TOP = 20;
const MARGIN_BOTTOM = 24;

const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const HELVETICA_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

const WINANSI_EXTENDED = "€\0‚ƒ„…†‡ˆ‰Š‹Œ\0Ž\0\0‘’“”•–—˜™š›œ\0žŸ";

function winAnsi(char: string): number {
  const code = char.codePointAt(0) ?? 32;
  if ((code >= 32 && code <= 126) || (code >= 0xa0 && code <= 0xff)) return code;
  const extended = code >= 0x100 ? WINANSI_EXTENDED.indexOf(char) : -1;
  if (extended >= 0) return 0x80 + extended;
  const plain = char.normalize("NFKD").replace(/\p{M}/gu, "").codePointAt(0) ?? 32;
  return plain >= 32 && plain <= 126 ? plain : 32;
}

const EXTENDED_WIDTHS: Record<number, number> = {
  0x80: 556, 0x85: 1000, 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333,
  0x95: 350, 0x96: 556, 0x97: 1000, 0xa0: 278, 0xb7: 278,
};

function glyphWidth(code: number, table: number[]): number {
  if (code >= 32 && code <= 126) return table[code - 32] ?? 556;
  const known = EXTENDED_WIDTHS[code];
  if (known !== undefined) return known;
  const char = code < 0xa0 ? WINANSI_EXTENDED[code - 0x80] : String.fromCharCode(code);
  const plain = char?.normalize("NFD").replace(/\p{M}/gu, "").charCodeAt(0) ?? 0;
  return table[plain - 32] ?? 556;
}

function textWidth(text: string, size: number, bold: boolean): number {
  const table = bold ? HELVETICA_BOLD : HELVETICA;
  let width = 0;
  for (const char of text.normalize("NFC")) {
    width += glyphWidth(winAnsi(char), table);
  }
  return (width * size) / 1000;
}

function pdfLiteral(text: string): string {
  let out = "(";
  for (const char of text.normalize("NFC")) {
    const code = winAnsi(char);
    if (code === 0x28 || code === 0x29 || code === 0x5c) out += `\\${String.fromCharCode(code)}`;
    else if (code < 32 || code > 126) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(code);
  }
  return `${out})`;
}

function formatDate(isoDate: string): string {
  if (!isoDate) return "";
  const [year, month, day] = isoDate.slice(0, 10).split("-");
  if (!year || !month || !day) return isoDate;
  return `${day}/${month}/${year}`;
}

export function formatReportAmount(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? "-" : "";
  return sign + Math.abs(rounded).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

class PageCanvas {
  parts: string[] = [];

  rect(x: number, y: number, w: number, h: number) {
    this.parts.push(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`);
  }

  separator(x: number, y: number, width: number) {
    this.parts.push(`${x.toFixed(2)} ${y.toFixed(2)} m ${(x + width).toFixed(2)} ${y.toFixed(2)} l S`);
  }

  text(
    value: string,
    x: number,
    y: number,
    w: number,
    h: number,
    options: { align?: "left" | "center" | "right"; bold?: boolean; size?: number; pad?: number },
  ) {
    const bold = Boolean(options.bold);
    const pad = options.pad ?? 2.5;
    let size = options.size ?? 7;
    const available = Math.max(4, w - pad * 2);
    while (size > 4.5 && textWidth(value, size, bold) > available) size -= 0.25;
    const width = textWidth(value, size, bold);
    let tx = x + pad;
    if (options.align === "center") tx = x + (w - width) / 2;
    if (options.align === "right") tx = x + w - pad - width;
    const ty = y + (h - size) / 2 + 0.6;
    this.parts.push("q");
    this.parts.push(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re W n`);
    this.parts.push("BT");
    this.parts.push(`/${bold ? "F2" : "F1"} ${size.toFixed(2)} Tf`);
    this.parts.push(`${tx.toFixed(2)} ${ty.toFixed(2)} Td`);
    this.parts.push(`${pdfLiteral(value)} Tj`);
    this.parts.push("ET");
    this.parts.push("Q");
  }

  stream(): string {
    return `0.6 w\n0 0 0 RG\n0 0 0 rg\n${this.parts.join("\n")}\n`;
  }
}

function headerHeight(encabezado: string): number {
  if (encabezado === "SIN_ENCABEZADO") return 0;
  return 12 + 11 + 12 + 14 + 8;
}

function drawIdentity(page: PageCanvas, input: ReportPdfInput, top: number): number {
  const encabezado = input.encabezado || "MOSTRAR_TODO";
  if (encabezado === "SIN_ENCABEZADO") return top;
  const showRest = encabezado !== "SOLO_IDENTIFICACION";
  const gap = 6;
  const boxes = showRest
    ? [
        {
          title: "1. Identificador del Contribuyente",
          labels: ["RAZÓN SOCIAL/NOMBRES Y APELLIDOS", "RUC"],
          values: [input.header.legalName, input.header.ruc],
        },
        {
          title: "2. Período Fiscal",
          labels: ["DESDE", "HASTA"],
          values: [formatDate(input.header.desde), formatDate(input.header.hasta)],
        },
        {
          title: "3. Representante Legal",
          labels: ["NOMBRES Y APELLIDOS"],
          values: [input.header.representativeName],
        },
        {
          title: "4. Identificador del Contador",
          labels: ["NOMBRES Y APELLIDOS", "RUC"],
          values: [input.header.accountantName, input.header.accountantDocument],
        },
        ...(input.header.auditor ? [{
          title: "5. Identificador del Auditor",
          labels: ["NOMBRES Y APELLIDOS", "RUC"],
          values: [input.header.auditor.name, input.header.auditor.document],
        }] : []),
      ]
    : [
        {
          title: "1. Identificador del Contribuyente",
          labels: ["RAZÓN SOCIAL/NOMBRES Y APELLIDOS", "RUC"],
          values: [input.header.legalName, input.header.ruc],
        },
      ];

  const weights = showRest
    ? input.header.auditor ? [1.7, 0.9, 1.05, 1.3, 1.3] : [1.7, 0.9, 1.05, 1.4]
    : [1];
  if (showRest && input.omitFiscalPeriod) {
    boxes.splice(1, 1);
    weights.splice(1, 1);
    boxes.forEach((box, index) => { box.title = box.title.replace(/^\d+/, String(index + 1)); });
  }
  const totalWeight = weights.reduce((sum, item) => sum + item, 0);
  const available = pageWidth(input) - MARGIN_X * 2 - gap * (weights.length - 1);
  const widths = weights.map((weight) => (available * weight) / totalWeight);
  let x = MARGIN_X;
  const labelH = 12;
  const headH = 12;
  const valueH = 13;
  boxes.forEach((box, index) => {
    const w = widths[index];
    page.text(box.title, x, top - labelH, w, labelH, { bold: true, size: 7, pad: 0 });
    const tableTop = top - labelH;
    const colW = box.labels.map((_, col) => {
      if (box.labels.length === 2 && col === 0) return w * 0.72;
      if (box.labels.length === 2) return w * 0.28;
      return w;
    });
    let cx = x;
    box.labels.forEach((label, col) => {
      page.rect(cx, tableTop - headH, colW[col], headH);
      page.text(label, cx, tableTop - headH, colW[col], headH, {
        align: "center",
        bold: true,
        size: 6.2,
      });
      page.rect(cx, tableTop - headH - valueH, colW[col], valueH);
      page.text(box.values[col] || "", cx, tableTop - headH - valueH, colW[col], valueH, {
        align: "center",
        size: 7,
      });
      cx += colW[col];
    });
    x += w + gap;
  });
  return top - headerHeight(encabezado);
}

function columnWidths(input: ReportPdfInput): number[] {
  const { columns } = input;
  const total = columns.reduce((sum, column) => sum + column.weight, 0);
  const available = pageWidth(input) - MARGIN_X * 2;
  return columns.map((column) => (available * column.weight) / total);
}

function drawTableHeader(
  page: PageCanvas,
  input: ReportPdfInput,
  widths: number[],
  top: number,
): number {
  if (input.headerRuleOnly) {
    drawRow(page, input.columns.map((column) => ({ ...column, align: "center" })), widths,
      input.columns.map(({ label }) => label), top, true, false);
    page.separator(MARGIN_X, top - 12, pageWidth(input) - MARGIN_X * 2);
    return top - 12;
  }
  const groupH = 12;
  const subH = 12;
  const bottom = top - groupH - subH;
  let columnIndex = 0;
  let x = MARGIN_X;
  for (const group of input.groups) {
    const spanWidth = widths.slice(columnIndex, columnIndex + group.span).reduce((sum, item) => sum + item, 0);
    if (group.span === 1) {
      page.rect(x, bottom, spanWidth, groupH + subH);
      page.text(group.label, x, bottom, spanWidth, groupH + subH, {
        align: "center",
        bold: true,
        size: 6.4,
      });
    } else {
      page.rect(x, top - groupH, spanWidth, groupH);
      page.text(group.label, x, top - groupH, spanWidth, groupH, {
        align: "center",
        bold: true,
        size: 6.6,
      });
      let sx = x;
      for (let offset = 0; offset < group.span; offset++) {
        const column = input.columns[columnIndex + offset];
        page.rect(sx, bottom, widths[columnIndex + offset], subH);
        page.text(column.label, sx, bottom, widths[columnIndex + offset], subH, {
          align: "center",
          bold: true,
          size: 6,
        });
        sx += widths[columnIndex + offset];
      }
    }
    x += spanWidth;
    columnIndex += group.span;
  }
  return bottom;
}

function drawRow(
  page: PageCanvas,
  columns: ReportColumn[],
  widths: number[],
  values: string[],
  top: number,
  bold: boolean,
  grid: boolean,
) {
  const h = 12;
  const y = top - h;
  let x = MARGIN_X;
  values.forEach((value, index) => {
    if (grid) page.rect(x, y, widths[index], h);
    page.text(value, x, y, widths[index], h, {
      align: columns[index]?.align || "center",
      bold,
      size: 6.4,
    });
    x += widths[index];
  });
  return y;
}

function drawTotal(
  page: PageCanvas,
  input: ReportPdfInput,
  widths: number[],
  top: number,
) {
  const h = 13;
  const y = top - h;
  const spanWidth = widths.slice(0, input.totalSpan).reduce((sum, item) => sum + item, 0);
  page.rect(MARGIN_X, y, spanWidth, h);
  page.text(input.totalLabel || "TOTAL GENERAL", MARGIN_X, y, spanWidth, h, {
    align: "left",
    bold: true,
    size: 6.6,
    pad: 4,
  });
  let x = MARGIN_X + spanWidth;
  input.totalValues.forEach((value, index) => {
    const columnIndex = input.totalSpan + index;
    page.rect(x, y, widths[columnIndex], h);
    page.text(value, x, y, widths[columnIndex], h, {
      align: "right",
      bold: true,
      size: 6.4,
    });
    x += widths[columnIndex];
  });
}

function pageNumberLabel(mode: ReportPageMode, page: number, total: number): string {
  if (mode === "hide") return "";
  if (mode === "number") return String(page);
  return `${page}/${total}`;
}

function renderPage(
  input: ReportPdfInput,
  rows: ReportPdfInput["rows"],
  pageIndex: number,
  pageCount: number,
  includeTotal: boolean,
  transport: { opening?: string[]; closing?: string[] },
): string {
  const canvas = new PageCanvas();
  let top = pageHeight(input) - MARGIN_TOP;
  const title = input.title;
  const titleSize = 13;
  const titleWidth = textWidth(title, titleSize, true);
  canvas.parts.push("BT");
  canvas.parts.push(`/F2 ${titleSize} Tf`);
  canvas.parts.push(`${((pageWidth(input) - titleWidth) / 2).toFixed(2)} ${(top - 14).toFixed(2)} Td`);
  canvas.parts.push(`${pdfLiteral(title)} Tj`);
  canvas.parts.push("ET");
  top -= 26;
  if (input.subtitle) {
    const size = 9;
    const x = (pageWidth(input) - textWidth(input.subtitle, size, false)) / 2;
    canvas.parts.push("BT", `/F1 ${size} Tf`, `${x.toFixed(2)} ${top.toFixed(2)} Td`,
      `${pdfLiteral(input.subtitle)} Tj`, "ET");
    top -= SUBTITLE_SPACE;
  }
  top = drawIdentity(canvas, input, top);
  const widths = columnWidths(input);
  const drawTransport = (values: string[], at: number) => {
    canvas.separator(MARGIN_X, at, pageWidth(input) - MARGIN_X * 2);
    const span = widths.length - values.length;
    const labelWidth = widths.slice(0, span).reduce((sum, width) => sum + width, 0);
    return drawRow(canvas, [{ label: "", weight: 1, align: "left" }, ...input.columns.slice(span)],
      [labelWidth, ...widths.slice(span)], ["Transporte", ...values], at, true, false);
  };
  if (transport.opening) top = drawTransport(transport.opening, top);
  top = drawTableHeader(canvas, input, widths, top);
  for (const [index, row] of rows.entries()) {
    if (input.alternateRows && index % 2 === 1) {
      const width = pageWidth(input) - MARGIN_X * 2;
      canvas.parts.push(`q 0.97 0.94 0.94 rg ${MARGIN_X} ${top - 12} ${width} 12 re f Q`);
    }
    if (Array.isArray(row) || !row.span) {
      const grid = Array.isArray(row) ? undefined : row.grid;
      if (grid) {
        const width = pageWidth(input) - MARGIN_X * 2;
        canvas.parts.push(`q 0.94 0.94 0.94 rg ${MARGIN_X} ${top - 12} ${width} 12 re f Q`);
      }
      top = drawRow(canvas, input.columns, widths, Array.isArray(row) ? row : row.cells,
        top, grid === true, grid ?? (input.bodyGrid !== false));
      continue;
    }
    const firstWidth = widths.slice(0, row.span).reduce((sum, width) => sum + width, 0);
    top = drawRow(canvas, [{ label: "", weight: 1, align: row.center ? "center" : "left" }, ...input.columns.slice(row.span)],
      [firstWidth, ...widths.slice(row.span)], row.cells, top, true, row.grid ?? (input.bodyGrid !== false));
    if (row.separator) canvas.separator(MARGIN_X, top, pageWidth(input) - MARGIN_X * 2);
  }
  if (transport.closing) drawTransport(transport.closing, top);
  if (includeTotal && input.showTotal !== false) drawTotal(canvas, input, widths, top);
  const label = pageNumberLabel(input.pageMode || "pages", pageIndex, pageCount);
  if (input.footer) {
    const width = pageWidth(input) - MARGIN_X * 2;
    if (label) canvas.text(`PÁGINA: ${label}`, MARGIN_X, 15, width / 2, 12, { size: 8, align: "left" });
    canvas.text(input.footer, MARGIN_X + width / 2, 15, width / 2, 12, { size: 8, align: "right" });
  } else if (label) {
    const width = textWidth(label, 8, false);
    canvas.parts.push("BT");
    canvas.parts.push("/F1 8 Tf");
    canvas.parts.push(`${(pageWidth(input) - MARGIN_X - width).toFixed(2)} 12 Td`);
    canvas.parts.push(`${pdfLiteral(label)} Tj`);
    canvas.parts.push("ET");
  }
  return canvas.stream();
}

function paginate(input: ReportPdfInput): ReportPdfInput["rows"][] {
  const encabezado = input.encabezado || "MOSTRAR_TODO";
  const used = MARGIN_TOP + 26 + (input.subtitle ? SUBTITLE_SPACE : 0) + headerHeight(encabezado) + (input.headerRuleOnly ? 12 : 24) + 13 + (input.footer ? 38 : MARGIN_BOTTOM);
  const rowsPerPage = Math.max(1, Math.floor((pageHeight(input) - used) / 12));
  if (input.rows.length === 0) return [[]];
  const pages: ReportPdfInput["rows"][] = [];
  if (input.transport) {
    for (let index = 0; index < input.rows.length;) {
      const opening = pages.length ? TRANSPORT_HEIGHT : 0;
      const available = pageHeight(input) - used - opening;
      const lastCapacity = Math.max(1, Math.floor(available / 12));
      const length = input.rows.length - index <= lastCapacity
        ? lastCapacity : Math.max(1, Math.floor((available - TRANSPORT_HEIGHT) / 12));
      pages.push(input.rows.slice(index, index + length));
      index += length;
    }
    return pages;
  }

  for (let index = 0; index < input.rows.length;) {
    let end = Math.min(index + rowsPerPage, input.rows.length);
    const lastRow = input.rows[end - 1];
    if (end < input.rows.length && end > index + 1 && !Array.isArray(lastRow) && lastRow.keepWithNext) end--;
    pages.push(input.rows.slice(index, end));
    index = end;
  }
  const last = pages[pages.length - 1];
  if (last.length === rowsPerPage && input.showTotal !== false) pages.push([]);
  return pages;
}

function assemble(input: ReportPdfInput, streams: string[]): Buffer {
  const { title } = input;
  const objects: Buffer[] = [];
  const add = (body: string | Buffer) => {
    objects.push(typeof body === "string" ? Buffer.from(body, "latin1") : body);
    return objects.length;
  };

  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PAGES");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

  const pageIds: number[] = [];
  for (const stream of streams) {
    const content = Buffer.from(stream, "latin1");
    const contentId = objects.length + 2;
    const pageId = add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth(input)} ${pageHeight(input)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
    add(Buffer.concat([
      Buffer.from(`<< /Length ${content.length} >>\nstream\n`, "latin1"),
      content,
      Buffer.from("\nendstream", "latin1"),
    ]));
  }

  objects[1] = Buffer.from(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`,
    "latin1",
  );
  const infoId = add(`<< /Title ${pdfLiteral(title)} >>`);

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets = [0];
  let offset = chunks[0].length;
  objects.forEach((object, index) => {
    offsets.push(offset);
    const wrapped = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj\n`, "latin1"),
      object,
      Buffer.from("\nendobj\n", "latin1"),
    ]);
    chunks.push(wrapped);
    offset += wrapped.length;
  });
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index <= objects.length; index++) {
    xref += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(chunks);
}

/** Arma el PDF del informe con el diseño predeterminado. */
export function buildReportPdf(input: ReportPdfInput): Buffer {
  const pages = paginate(input);
  const carried = [0, 0];
  const streams = pages.map((rows, index) => {
    const last = index === pages.length - 1;
    const transport = input.transport;
    const opening = transport && index > 0 ? carried.map(transport.formatCents) : undefined;
    if (transport) {
      for (const row of rows) {
        if (!Array.isArray(row) && row.transportCents) {
          carried[0] += row.transportCents[0];
          carried[1] += row.transportCents[1];
        }
      }
    }
    const closing = transport && !last ? carried.map(transport.formatCents) : undefined;
    return renderPage(input, rows, index + 1, pages.length, last, { opening, closing });
  });
  return assemble(input, streams);
}

export function reportPdfResponse(pdf: Buffer, filename: string): Response {
  return new Response(new Uint8Array(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}

export function pageModeFrom(value: string | null): ReportPageMode {
  if (value === "number" || value === "hide" || value === "pages") return value;
  return "pages";
}
