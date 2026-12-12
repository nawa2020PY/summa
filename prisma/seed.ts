import { PrismaClient, AccountType } from "@prisma/client";
import bcrypt from "bcryptjs";
import { config as loadEnv } from "dotenv";
import { readFileSync } from "fs";
import { join } from "path";
import { resolveCompanyPresetTemplates } from "../src/lib/company-presets";
import { assignDefaultPurchaseCreditDiscountAccount } from "../src/lib/purchase-credit-discount-account";
import { assignDefaultSaleCreditDiscountAccount } from "../src/lib/sale-credit-discount-account";

loadEnv();

const prisma = new PrismaClient();

function demoSeedPassword(): string | null {
  const password = process.env.SEED_DEMO_PASSWORD?.trim() || "";
  if (!password) return null;
  if (process.env.NODE_ENV === "production") return null;
  if (process.env.ALLOW_DEMO_SEED === "0") return null;
  return password;
}

type PlanRow = {
  code: string;
  desc: string;
  tipo: string;
};

async function main() {
  await prisma.appSetting.upsert({
    where: { key: "trial_days" },
    update: { value: "14" },
    create: { key: "trial_days", value: "14" },
  });

  const trial = await prisma.plan.upsert({
    where: { code: "trial" },
    update: {
      name: "Trial",
      maxCompanies: 2,
      maxUsers: 3,
      trialDays: 14,
      active: true,
    },
    create: {
      code: "trial",
      name: "Trial",
      maxCompanies: 2,
      maxUsers: 3,
      trialDays: 14,
    },
  });

  await prisma.plan.upsert({
    where: { code: "profesional" },
    update: {
      name: "Profesional",
      maxCompanies: 5,
      maxUsers: 10,
      trialDays: 0,
      active: true,
    },
    create: {
      code: "profesional",
      name: "Profesional",
      maxCompanies: 5,
      maxUsers: 10,
      trialDays: 0,
    },
  });

  await prisma.plan.upsert({
    where: { code: "estudio" },
    update: {
      name: "Estudio",
      maxCompanies: 20,
      maxUsers: 25,
      trialDays: 0,
      active: true,
    },
    create: {
      code: "estudio",
      name: "Estudio",
      maxCompanies: 20,
      maxUsers: 25,
      trialDays: 0,
    },
  });

  const planPath = join(process.cwd(), "data/plan-cuentas-49-14.json");
  const raw = JSON.parse(readFileSync(planPath, "utf8")) as {
    cuentas: PlanRow[];
  };

  // Demo subscription + subscriber solo en local, con clave desde SEED_DEMO_PASSWORD.
  const demoPassword = demoSeedPassword();
  let demo = await prisma.user.findUnique({ where: { email: "demo@summa.py" } });
  if (!demoPassword) {
    if (process.env.NODE_ENV === "production") {
      console.log("Seed: cuenta demo omitida en producción.");
    } else {
      console.log(
        "Seed: cuenta demo omitida (definí SEED_DEMO_PASSWORD fuera de producción).",
      );
    }
  } else if (demo) {
    await prisma.user.update({
      where: { id: demo.id },
      data: { passwordHash: await bcrypt.hash(demoPassword, 10) },
    });
  } else {
    const sub = await prisma.subscription.create({
      data: {
        planId: trial.id,
        status: "trial",
        trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
        billingManual: true,
      },
    });
    demo = await prisma.user.create({
      data: {
        subscriptionId: sub.id,
        email: "demo@summa.py",
        name: "Suscriptor Demo",
        passwordHash: await bcrypt.hash(demoPassword, 10),
        kind: "SUBSCRIBER",
        emailConfirmedAt: new Date(),
      },
    });

    const company = await prisma.company.create({
      data: {
        subscriptionId: sub.id,
        legalName: "DEMO SUMMA S.A.",
        tradeName: "SUMMA Demo",
        ruc: "80012345-0",
        address: "Asunción",
        city: "Asunción",
        activity: "IRE-GENERAL/IRACIS",
      },
    });

    const mapType = (t: string): AccountType => {
      if (t === "IMPUTABLE") return "IMPUTABLE";
      if (t === "FORMULADO") return "FORMULADO";
      return "MAYORIZADOR";
    };

    await prisma.account.createMany({
      data: raw.cuentas.map((c) => {
        const parts = c.code.split(".");
        const parentCode = parts.length > 1 ? parts.slice(0, -1).join(".") : null;
        return {
          companyId: company.id,
          code: c.code,
          name: c.desc,
          type: mapType(c.tipo),
          parentCode,
        };
      }),
    });

    const seededAccounts = await prisma.account.findMany({
      where: { companyId: company.id, active: true },
      select: { id: true, code: true, name: true },
    });
    const companyPresets = resolveCompanyPresetTemplates(seededAccounts).filter(
      (p) => p.accountId,
    );
    if (companyPresets.length) {
      await prisma.companyPresetLine.createMany({
        data: companyPresets.map((p) => ({
          companyId: company.id,
          mode: p.mode,
          role: p.role,
          family: p.family,
          accountId: p.accountId,
          locked: p.locked,
          sortOrder: p.sortOrder,
          sampleDebit: p.sampleDebit,
          sampleCredit: p.sampleCredit,
        })),
      });
    }
    await assignDefaultPurchaseCreditDiscountAccount(prisma, company.id);
    await assignDefaultSaleCreditDiscountAccount(prisma, company.id);

    await prisma.party.createMany({
      data: [
        {
          companyId: company.id,
          kind: "CUSTOMER",
          docType: "RUC",
          document: "80099999-1",
          name: "Cliente Demo",
        },
        {
          companyId: company.id,
          kind: "SUPPLIER",
          docType: "RUC",
          document: "80088888-0",
          name: "Proveedor Demo",
        },
      ],
    });
  }

  console.log(
    demoPassword
      ? "Seed OK. Cuenta demo lista (correo demo@summa.py; clave = SEED_DEMO_PASSWORD)."
      : "Seed OK (planes; sin cuenta demo).",
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
