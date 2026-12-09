const STORAGE_KEY = "summa_recent_emails";
const MAX_EMAILS = 5;

function normalize(email: string) {
  return email.trim().toLowerCase();
}

export function readRecentEmails(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is string => typeof v === "string" && v.includes("@"))
      .map(normalize)
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .slice(0, MAX_EMAILS);
  } catch {
    return [];
  }
}

/** Guarda el correo al frente y deja como máximo 5. */
export function rememberRecentEmail(email: string) {
  if (typeof window === "undefined") return;
  const next = normalize(email);
  if (!next.includes("@")) return;
  const prev = readRecentEmails().filter((e) => e !== next);
  const list = [next, ...prev].slice(0, MAX_EMAILS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // almacenamiento bloqueado (modo privado, etc.)
  }
  return list;
}
