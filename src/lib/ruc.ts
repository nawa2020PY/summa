/**
 * DV RUC Paraguay (SET/DNIT, módulo 11).
 *
 * - Entrada alfanumérica: cada letra se reemplaza por su código ASCII
 *   (A→65, …); los dígitos se mantienen.
 * - Pesos de derecha a izquierda: 2..11 (basemax 11), luego vuelve a 2.
 * - resto = suma % 11; si resto > 1 → DV = 11 − resto; si no → 0.
 *
 * Fuente: función oficial DNIT Pa_Calcular_Dv_11_A / getDV.
 */

/** Expande la base: dígitos tal cual; letras → decimal ASCII (mayúsculas). */
export function rucBaseToDigitString(base: string): string {
  let out = "";
  for (const ch of base.trim().toUpperCase()) {
    if (ch >= "0" && ch <= "9") {
      out += ch;
    } else if (/[A-Z]/.test(ch)) {
      out += String(ch.charCodeAt(0));
    }
    // Ignora guiones/espacios u otros símbolos en la base.
  }
  return out;
}

export function rucCheckDigit(base: string, basemax = 11): number {
  const digits = rucBaseToDigitString(base);
  if (!digits.length) return 0;
  let sum = 0;
  let k = 2;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    if (k > basemax) k = 2;
    sum += Number(digits[i]) * k;
    k += 1;
  }
  const remainder = sum % 11;
  return remainder > 1 ? 11 - remainder : 0;
}

/**
 * Normaliza RUC a `base-DV`.
 * La base puede traer letras (cédulas antiguas); el DV es siempre numérico.
 */
export function normalizeRuc(input: string): {
  ok: boolean;
  formatted?: string;
  message?: string;
} {
  const raw = input.trim().replace(/\s+/g, "");
  if (!raw) return { ok: false, message: "RUC requerido" };

  const parts = raw.split("-");
  const baseRaw = parts[0].replace(/[^0-9A-Za-z]/g, "");
  const digitExpanded = rucBaseToDigitString(baseRaw);
  if (digitExpanded.length < 3) {
    return { ok: false, message: "RUC inválido" };
  }

  const expected = rucCheckDigit(baseRaw);
  const baseDisplay = baseRaw.toUpperCase();

  if (parts.length === 1 || parts[1] === "") {
    return { ok: true, formatted: `${baseDisplay}-${expected}` };
  }

  const dv = Number(parts[1]);
  if (Number.isNaN(dv) || !/^\d$/.test(parts[1])) {
    return { ok: false, message: "Dígito verificador inválido" };
  }
  if (dv !== expected) {
    return {
      ok: true,
      formatted: `${baseDisplay}-${expected}`,
      message: `DV corregido a ${expected}`,
    };
  }
  return { ok: true, formatted: `${baseDisplay}-${dv}` };
}
