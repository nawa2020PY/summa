/** DV RUC Paraguay (módulo 11), lógica compatible con OpenOrange/Colossus. */
export function rucCheckDigit(base: string): number {
  const digits = base.replace(/\D/g, "");
  let sum = 0;
  let factor = 2;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    sum += Number(digits[i]) * factor;
    factor = factor === 9 ? 2 : factor + 1;
  }
  const mod = 11 - (sum % 11);
  if (mod === 11) return 0;
  if (mod === 10) return 1;
  return mod;
}

export function normalizeRuc(input: string): { ok: boolean; formatted?: string; message?: string } {
  const raw = input.trim().replace(/\s+/g, "");
  if (!raw) return { ok: false, message: "RUC requerido" };
  const parts = raw.split("-");
  const base = parts[0].replace(/\D/g, "");
  if (base.length < 5) return { ok: false, message: "RUC inválido" };
  const expected = rucCheckDigit(base);
  if (parts.length === 1) {
    return { ok: true, formatted: `${base}-${expected}` };
  }
  const dv = Number(parts[1]);
  if (Number.isNaN(dv)) return { ok: false, message: "Dígito verificador inválido" };
  if (dv !== expected) {
    return { ok: true, formatted: `${base}-${expected}`, message: `DV corregido a ${expected}` };
  }
  return { ok: true, formatted: `${base}-${dv}` };
}
