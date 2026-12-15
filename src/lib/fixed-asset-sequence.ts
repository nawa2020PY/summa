import type { Prisma } from "@prisma/client";

type SequenceConfig = { id: string; fixedAssetCodePrefix: string; fixedAssetCodeDigits: number };
type SequenceReader = Pick<Prisma.TransactionClient, "fixedAsset" | "fixedAssetSequence">;

export async function nextFixedAssetCode(db: SequenceReader, company: SequenceConfig) {
  const { id: companyId, fixedAssetCodePrefix: prefix, fixedAssetCodeDigits: digits } = company;
  const [sequence, assets] = await Promise.all([
    db.fixedAssetSequence.findUnique({ where: { companyId_prefix: { companyId, prefix } } }),
    db.fixedAsset.findMany({
      where: { companyId, code: { startsWith: prefix, mode: "insensitive" } },
      select: { code: true },
    }),
  ]);
  let last = sequence?.lastNumber ?? BigInt(0);
  for (const { code } of assets) {
    const suffix = code.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) continue;
    const value = BigInt(suffix);
    if (value > last) last = value;
  }
  const number = last + BigInt(1);
  if (number.toString().length > digits) return null;
  return { number, code: prefix + number.toString().padStart(digits, "0") };
}
