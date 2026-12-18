export const authOptions = [
  [1, "Usuario y contraseña"],
  [2, "Código por correo"],
  [3, "App autenticadora"],
] as const;

export const paymentOptions = [
  ["BANK_TRANSFER", "Transferencia bancaria"],
  ["CARD", "Tarjeta"],
  ["QR", "QR"],
  ["CASH", "Efectivo"],
] as const;

export const billingCycles = [
  ["MONTHLY", "Mensual"],
  ["QUARTERLY", "Trimestral"],
  ["YEARLY", "Anual"],
] as const;
