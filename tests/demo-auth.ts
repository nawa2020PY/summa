/** Credenciales demo solo desde entorno local; nunca hardcodear la clave. */
export const DEMO_EMAIL = "demo@summa.py";

export function demoPassword(): string {
  const password = process.env.SEED_DEMO_PASSWORD?.trim();
  if (!password) {
    throw new Error(
      "Falta SEED_DEMO_PASSWORD en el entorno (.env). Definila para tests HTTP.",
    );
  }
  return password;
}

export function demoLoginBody() {
  return { email: DEMO_EMAIL, password: demoPassword() };
}
