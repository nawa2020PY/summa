export const notesTitle = "NOTAS A LOS ESTADOS FINANCIEROS";

export const noteFields = [
  ["entity", "Información general de la entidad", "Actividad, domicilio y demás datos relevantes."],
  ["basis", "Bases de preparación", "Marco contable, moneda de presentación y comparabilidad."],
  ["policies", "Políticas contables", "Criterios de reconocimiento, medición y exposición."],
  ["material", "Detalle de rubros significativos", "Desagregación y explicación de cuentas relevantes."],
  ["adjustments", "Ajustes de ejercicios anteriores", "Importe, ejercicio de origen y explicación, o indicá si no aplica."],
  ["distributable", "Utilidades susceptibles de distribución", "Indicá por separado los importes del ejercicio y los acumulados de ejercicios anteriores."],
  ["allocation", "Distribución o destino de las utilidades", "Detallá dividendos distribuidos, utilidades capitalizadas, destinadas a reservas y pendientes de distribución."],
  ["reserves", "Composición y detalle societario de las reservas", "Separá reserva legal, facultativas, estatutarias y otras. Por cada una indicá saldo inicial, aumentos, disminuciones, saldo final, objeto, origen, ejercicio de generación, cuenta de uso, órgano que aprobó y posibilidad de distribución."],
] as const;

export const inventoryNoteField = ["inventory", "Detalle de inventario o referencia al registro auxiliar"] as const;
export type NoteKey = typeof noteFields[number][0] | typeof inventoryNoteField[0];
export type FinancialNotes = Partial<Record<NoteKey, string>>;

export const missingNote = "Pendiente de completar";
export const maxNoteLength = 8000;

export function noteLines(value: string | undefined, width = 105): string[] {
  const lines: string[] = [];
  for (const paragraph of (value?.trim() || missingNote).split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      if (line && line.length + word.length + 1 > width) {
        lines.push(line);
        line = "";
      }
      let remainder = word;
      while (remainder.length > width) {
        lines.push(remainder.slice(0, width));
        remainder = remainder.slice(width);
      }
      line += line ? ` ${remainder}` : remainder;
    }
    lines.push(line);
  }
  return lines;
}
