import { readFileSync } from "fs";
import { join } from "path";
import { prisma } from "@/lib/db";
import type { AccountType, Prisma } from "@prisma/client";

type PlanRow = { code: string; desc: string; tipo: string };

function mapType(t: string): AccountType {
  if (t === "IMPUTABLE") return "IMPUTABLE";
  if (t === "FORMULADO") return "FORMULADO";
  return "MAYORIZADOR";
}

export function loadMasterPlanRows(): PlanRow[] {
  const planPath = join(process.cwd(), "data/plan-cuentas-49-14.json");
  const raw = JSON.parse(readFileSync(planPath, "utf8")) as { cuentas: PlanRow[] };
  return raw.cuentas;
}

export async function importMasterPlan(companyId: string, tx?: Prisma.TransactionClient) {
  const db = tx ?? prisma;
  const rows = loadMasterPlanRows();
  await db.account.createMany({
    data: rows.map((c) => {
      const parts = c.code.split(".");
      const parentCode = parts.length > 1 ? parts.slice(0, -1).join(".") : null;
      return {
        companyId,
        code: c.code,
        name: c.desc,
        type: mapType(c.tipo),
        parentCode,
      };
    }),
    skipDuplicates: true,
  });
}

export { money, formatPyg } from "@/lib/money";
