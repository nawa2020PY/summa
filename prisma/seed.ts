import { PrismaClient, AccountType } from "@prisma/client";
import bcrypt from "bcryptjs";
import { readFileSync } from "fs";
import { join } from "path";

const prisma = new PrismaClient();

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

  // Demo subscription + subscriber for local preview
  let demo = await prisma.user.findUnique({ where: { email: "demo@summa.py" } });
  if (!demo) {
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
        passwordHash: await bcrypt.hash("SummaDemo123!", 10),
        kind: "SUBSCRIBER",
        emailConfirmedAt: new Date(),
      },
    });

    const company = await prisma.company.create({
      data: {
        subscriptionId: sub.id,
        legalName: "DEMO SUMMA S.A.",
        tradeName: "SUMMA Demo",
        ruc: "80012345-1",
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
          document: "80088888-1",
          name: "Proveedor Demo",
        },
      ],
    });
  }

  console.log("Seed OK. Demo: demo@summa.py / SummaDemo123!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
