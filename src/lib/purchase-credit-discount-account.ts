import type { Prisma, PrismaClient } from "@prisma/client";

/** Cuenta de ganancia predefinida para N.C. de compras por descuento. */
export const DEFAULT_PURCHASE_CREDIT_DISCOUNT_CODE = "08.03";
export const DEFAULT_PURCHASE_CREDIT_DISCOUNT_NAME = "DESCUENTOS OBTENIDOS";

type AccountDb = PrismaClient | Prisma.TransactionClient;

export async function findDefaultPurchaseCreditDiscountAccount(
  db: AccountDb,
  companyId: string,
) {
  const byCode = await db.account.findFirst({
    where: {
      companyId,
      active: true,
      type: "IMPUTABLE",
      code: DEFAULT_PURCHASE_CREDIT_DISCOUNT_CODE,
    },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
  if (byCode) return byCode;
  return db.account.findFirst({
    where: {
      companyId,
      active: true,
      type: "IMPUTABLE",
      name: {
        equals: DEFAULT_PURCHASE_CREDIT_DISCOUNT_NAME,
        mode: "insensitive",
      },
    },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
}

/** Asigna 08.03 DESCUENTOS OBTENIDOS cuando la empresa todavía no tiene cuenta. */
export async function assignDefaultPurchaseCreditDiscountAccount(
  db: AccountDb,
  companyId: string,
) {
  const account = await findDefaultPurchaseCreditDiscountAccount(db, companyId);
  if (!account) return null;
  await db.company.update({
    where: { id: companyId },
    data: { purchaseCreditDiscountAccountId: account.id },
  });
  return account;
}
