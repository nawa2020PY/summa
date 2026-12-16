import { readFile } from "node:fs/promises";
import path from "node:path";
import XLSX from "@/lib/xlsx-vendor";

type CellValue = string | number;
type Boxes = Record<number, number>;

function fillCells(xml: string, values: Record<string, CellValue>) {
  const remaining = new Set(Object.keys(values));
  const result = xml.replace(/<c\s+r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
    (cell, address: string, attributes: string, body?: string) => {
      if (!remaining.delete(address)) return cell;
      if (body?.includes("<f")) throw new Error(`La celda ${address} contiene una fórmula.`);
      const value = values[address];
      const style = attributes.replace(/\s+t="[^"]*"/, "");
      if (typeof value === "number") return `<c r="${address}"${style}><v>${value}</v></c>`;
      const escaped = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return `<c r="${address}"${style} t="inlineStr"><is><t xml:space="preserve">${escaped}</t></is></c>`;
    });
  if (remaining.size) throw new Error(`Faltan celdas del F120: ${[...remaining].join(", ")}.`);
  return result;
}

function clearFormulaCache(xml: string) {
  return xml.replace(/(<f(?:\s[^>]*)?>[\s\S]*?<\/f>)<v>[^<]*<\/v>/g, "$1<v></v>");
}

export async function buildForm120Workbook(
  company: { ruc: string; legalName: string },
  period: string,
  boxes: Boxes,
  history: Boxes[],
) {
  const [year, month] = period.split("-").map(Number);
  const [ruc, dv = ""] = company.ruc.trim().split(/\s*-\s*/, 2);
  const get = (box: number) => boxes[box] ?? 0;
  const first: Record<string, CellValue> = {
    I3: ruc, S3: dv, C7: company.legalName, M12: month, O12: year,
    H17: get(10), P17: get(22), H18: get(150), K18: get(156),
    H19: get(151), K19: get(157), H20: get(12), H21: get(152),
    H22: get(153), H23: get(14), H24: get(15), H25: get(154),
    H26: get(155), H27: get(17),
  };
  const monthName = new Intl.DateTimeFormat("es-PY", { month: "long", timeZone: "UTC" });
  for (const [index, column] of [..."UVWXY"].entries()) {
    const label = monthName.format(new Date(Date.UTC(year, month - 2 - index, 1)));
    first[`${column}30`] = label.charAt(0).toUpperCase() + label.slice(1);
    for (const [row, box] of [[31, 160], [32, 161], [33, 26], [35, 162], [36, 163], [37, 29]]) {
      first[`${column}${row}`] = history[index]?.[box] ?? 0;
    }
  }
  const second = {
    H3: get(32), K3: get(35), H4: get(33), K4: get(36), H7: get(34), K7: get(37),
    K26: get(52), K34: get(59), K35: get(60), K37: get(62), K38: get(63),
  };

  const template = await readFile(path.join(process.cwd(), "data", "form-120-template.xlsx"));
  const archive = XLSX.CFB.read(template, { type: "buffer" });
  for (const [filename, update] of [
    ["/xl/worksheets/sheet1.xml", (xml: string) => clearFormulaCache(fillCells(xml, first))],
    ["/xl/worksheets/sheet2.xml", (xml: string) => clearFormulaCache(fillCells(xml, second))],
    ["/xl/worksheets/sheet3.xml", clearFormulaCache],
    ["/xl/worksheets/sheet4.xml", clearFormulaCache],
    ["/xl/workbook.xml", (xml: string) => xml.replace(/fullCalcOnLoad="(?:0|false)"/, 'fullCalcOnLoad="1"')],
  ] as const) {
    const entry = XLSX.CFB.find(archive, filename);
    if (!entry) throw new Error(`No se encontró ${filename} en el modelo F120.`);
    entry.content = Buffer.from(update(Buffer.from(entry.content).toString("utf8")));
    entry.size = entry.content.length;
  }
  return XLSX.CFB.write(archive, { type: "buffer", fileType: "zip", compression: true }) as Buffer;
}
