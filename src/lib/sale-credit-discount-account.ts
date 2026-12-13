import type { Prisma, PrismaClient } from "@prisma/client";

/** Cuenta de pérdida predefinida para N.C. de ventas por descuento. */
export const DEFAULT_SALE_CREDIT_DISCOUNT_CODE = "04.98";
export const DEFAULT_SALE_CREDIT_DISCOUNT_NAME = "DESCUENTOS CONCEDIDOS";

type AccountDb = PrismaClient | Prisma.TransactionClient;

const accountSelect = {
  id: true,
  code: true,
  name: true,
  requiresAuxiliary: true,
} as const;

export async function findDefaultSaleCreditDiscountAccount(
  db: AccountDb,
  companyId: string,
) {
  const byCode = await db.account.findFirst({
    where: {
      companyId,
      active: true,
      type: "IMPUTABLE",
      code: DEFAULT_SALE_CREDIT_DISCOUNT_CODE,
    },
    select: accountSelect,
  });
  if (byCode) return byCode;
  return db.account.findFirst({
    where: {
      companyId,
      active: true,
      type: "IMPUTABLE",
      name: { contains: DEFAULT_SALE_CREDIT_DISCOUNT_NAME, mode: "insensitive" },
    },
    select: accountSelect,
  });
}

/** Asigna 04.98 DESCUENTOS CONCEDIDOS cuando la empresa todavía no tiene cuenta. */
export async function assignDefaultSaleCreditDiscountAccount(
  db: AccountDb,
  companyId: string,
) {
  const account = await findDefaultSaleCreditDiscountAccount(db, companyId);
  if (!account) return null;
  await db.company.update({
    where: { id: companyId },
    data: { saleCreditDiscountAccountId: account.id },
  });
  return account;
}
