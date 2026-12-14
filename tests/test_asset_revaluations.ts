/**
 * Revalúo y depreciación: fórmulas del cuadro y API.
 * Uso: npx tsx --env-file=.env tests/test_asset_revaluations.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { DEMO_EMAIL, demoLoginBody } from "./demo-auth";
import {
  applyRevaluationEdit,
  calculateRevaluationLine,
  coefficientForPeriod,
  decreeFiscalDefaults,
  defaultFiscalPeriod,
  depreciatedYears,
  depreciationMonths,
  sumRevaluationLines,
} from "../src/lib/asset-revaluation";

const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:8090";
const prisma = new PrismaClient();
const root = process.cwd();

function cookieJar() {
  let cookie = "";
  return {
    store(res: Response) {
      for (const c of res.headers.getSetCookie?.() || []) {
        const part = c.split(";")[0];
        if (part.startsWith("summa_session=")) cookie = part;
      }
    },
    header() {
      return cookie;
    },
  };
}

async function jsonFetch(
  path: string,
  {
    method = "GET",
    body,
    cookie,
  }: { method?: string; body?: unknown; cookie?: string } = {},
) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      "sec-fetch-site": "same-origin",
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

function assertUnit() {
  const first = calculateRevaluationLine({
    fiscalCost: 5_000_000,
    accountingCost: 5_000_000,
    residualPercent: 10,
    fiscalLifeYears: 5,
    accountingLifeYears: 10,
    coefficient: 1.0822,
    applyCoefficient: true,
    yearsDepreciated: 1,
    depreciationMonths: 12,
  });
  assert.equal(first.residualFiscal, 500_000);
  assert.equal(first.revaluedFiscal, 4_869_900);
  assert.equal(first.remainingYears, 4);
  assert.equal(first.depreciationFiscal, 973_980);
  assert.equal(first.depreciationAccounting, 486_990);
  assert.equal(first.netFinalFiscal, 4_395_920);
  assert.equal(first.netFinalAccounting, 4_882_910);

  const second = calculateRevaluationLine({
    fiscalCost: 12_000_000,
    accountingCost: 12_000_000,
    residualPercent: 10,
    fiscalLifeYears: 5,
    accountingLifeYears: 5,
    coefficient: 1.0822,
    applyCoefficient: true,
    yearsDepreciated: 1,
    depreciationMonths: 12,
  });
  assert.equal(second.residualFiscal, 1_200_000);
  assert.equal(second.revaluedFiscal, 11_687_760);
  assert.equal(second.depreciationFiscal, 2_337_552);
  assert.equal(second.depreciationAccounting, 2_337_552);
  assert.equal(second.netFinalFiscal, 10_550_208);
  assert.equal(second.netFinalAccounting, 10_550_208);

  const totals = sumRevaluationLines([first, second]);
  assert.equal(totals.netInitialFiscal, 17_000_000);
  assert.equal(totals.revaluedFiscal, 16_557_660);
  assert.equal(totals.depreciationFiscal, 3_311_532);
  assert.equal(totals.depreciationAccounting, 2_824_542);
  assert.equal(totals.netFinalFiscal, 14_946_128);
  assert.equal(totals.netFinalAccounting, 15_433_118);

  const precise = calculateRevaluationLine({
    fiscalCost: 5_000_000,
    accountingCost: 5_000_000,
    residualPercent: 10,
    fiscalLifeYears: 5,
    accountingLifeYears: 10,
    coefficient: 1.08225,
    applyCoefficient: true,
    yearsDepreciated: 1,
    depreciationMonths: 12,
  });
  assert.equal(precise.revaluedFiscal, Math.round(4_500_000 * 1.08225));
  assert.equal(precise.revaluedFiscal, 4_870_125);

  const toyota = calculateRevaluationLine({
    fiscalCost: 26_000_000,
    accountingCost: 26_000_000,
    residualPercent: 20,
    fiscalLifeYears: 5,
    accountingLifeYears: 5,
    coefficient: 1.0822,
    applyCoefficient: true,
    yearsDepreciated: 1,
    depreciationMonths: 11,
  });
  assert.equal(toyota.residualFiscal, 5_200_000);
  assert.equal(toyota.revaluedFiscal, 22_509_760);
  assert.equal(toyota.depreciationFiscal, 4_126_789);
  assert.equal(toyota.netFinalFiscal, 23_582_971);

  const server = calculateRevaluationLine({
    fiscalCost: 5_000_000,
    accountingCost: 5_000_000,
    residualPercent: 10,
    fiscalLifeYears: 2,
    accountingLifeYears: 2,
    coefficient: 1.0822,
    applyCoefficient: true,
    yearsDepreciated: 1,
    depreciationMonths: 11,
  });
  assert.equal(server.residualFiscal, 500_000);
  assert.equal(server.revaluedFiscal, 4_869_900);
  assert.equal(server.depreciationFiscal, 2_232_038);
  assert.equal(server.netFinalFiscal, 3_137_862);

  const nextYear = calculateRevaluationLine({
    fiscalCost: 26_000_000,
    accountingCost: 26_000_000,
    residualPercent: 20,
    fiscalLifeYears: 5,
    accountingLifeYears: 5,
    coefficient: 1.0822,
    applyCoefficient: true,
    yearsDepreciated: 0,
    depreciationMonths: 0,
  });
  assert.equal(nextYear.depreciationFiscal, 0);
  assert.equal(nextYear.revaluedFiscal, 22_509_760);
  assert.equal(nextYear.netFinalFiscal, 27_709_760);

  assert.deepEqual(decreeFiscalDefaults("automotores", "Automotores de categoría general"), {
    usefulLifeYears: 5,
    residualPercent: 20,
  });
  assert.deepEqual(decreeFiscalDefaults("informatica", "Equipos de informática"), {
    usefulLifeYears: 2,
    residualPercent: 10,
  });
  assert.deepEqual(decreeFiscalDefaults("herramientas", "Herramientas y equipos"), {
    usefulLifeYears: 5,
    residualPercent: 10,
  });
  assert.equal(
    depreciationMonths({
      acquisitionDate: "2026-01-12",
      periodEnd: "2026-12-31",
      computeFrom: "CURRENT_FISCAL_PERIOD",
      yearsDepreciated: 1,
    }),
    11,
  );
  assert.equal(
    depreciationMonths({
      acquisitionDate: "2026-02-02",
      periodEnd: "2026-12-31",
      computeFrom: "CURRENT_FISCAL_PERIOD",
      yearsDepreciated: 1,
    }),
    10,
  );
  assert.equal(
    depreciationMonths({
      acquisitionDate: "2026-01-12",
      periodEnd: "2026-12-31",
      computeFrom: "NEXT_FISCAL_PERIOD",
      yearsDepreciated: 0,
    }),
    0,
  );

  const editedDep = applyRevaluationEdit(
    {
      ...first,
      residualAccounting: 500_000,
      accountingLifeYears: 10,
      fiscalLifeYears: 5,
    },
    "depreciationAccounting",
    400_000,
  );
  assert.equal(editedDep.depreciationAccounting, 400_000);
  assert.equal(editedDep.netFinalAccounting, 4_869_900 + 500_000 - 400_000);
  assert.equal(editedDep.depreciationFiscal, first.depreciationFiscal);

  assert.equal(
    depreciatedYears({
      acquisitionDate: "2026-01-12",
      periodEnd: "2026-12-31",
      fiscalYearStart: 1,
      computeFrom: "CURRENT_FISCAL_PERIOD",
    }),
    1,
  );
  assert.equal(
    depreciatedYears({
      acquisitionDate: "2026-01-12",
      periodEnd: "2026-12-31",
      fiscalYearStart: 1,
      computeFrom: "NEXT_FISCAL_PERIOD",
    }),
    0,
  );
  assert.equal(coefficientForPeriod("2026-12-31", 1.0822, 1.0815), 1.0822);
  assert.equal(coefficientForPeriod("2026-06-30", 1.0822, 1.0815), 1.0815);
  assert.deepEqual(defaultFiscalPeriod(2026, 1), {
    startDate: "2026-01-01",
    endDate: "2026-12-31",
  });

  const page = readFileSync(
    join(root, "src/app/app/movimientos/revaluo-depreciacion/page.tsx"),
    "utf8",
  );
  assert.ok(page.includes("RecordsChrome"));
  assert.ok(page.includes("Agregar cuadro"));
  assert.ok(page.includes("Calcular"));
  assert.ok(page.includes("¿Desea limpiar y recalcular?"));
  assert.ok(page.includes("Confirmar recálculo"));
  assert.ok(page.includes("Confirmar anulación"));
  assert.ok(page.includes("Confirmar eliminación"));
  assert.ok(!page.includes("window.confirm"));
  assert.ok(!page.includes("confirm(\"¿Eliminar"));
  assert.ok(page.includes("Nro. de Formulario"));
  assert.ok(page.includes("Nro. de Orden"));
  assert.ok(page.includes("Fecha Inicial"));
  assert.ok(page.includes("Fecha Final"));
  assert.ok(page.includes("Valor neto inicial"));
  assert.ok(page.includes("Valor neto final"));
  assert.ok(page.includes("table-fixed"));
  assert.ok(page.includes("Contabilizar"));
  assert.ok(page.includes("Descontabilizar"));
  assert.ok(page.includes("Anular"));
  assert.ok(page.includes("Asiento a generar"));
  assert.ok(page.includes("15.01"));
  assert.ok(page.includes("01.02.04.99"));
  assert.ok(!page.includes("Cancelar"));
  assert.ok(page.includes("VR fiscal"));
  assert.ok(page.includes("overflow-y-auto"));
  assert.ok(page.includes('height: "92%"'));
  assert.ok(page.includes("maximumFractionDigits: 8"));

  const shell = readFileSync(
    join(root, "src/components/summa/app-shell.tsx"),
    "utf8",
  );
  assert.ok(shell.includes("/app/movimientos/revaluo-depreciacion"));
  assert.ok(shell.includes("Revalúo y Depreciación"));
  console.log("OK unit: revalúo y depreciación");
}

async function assertHttp() {
  const jar = cookieJar();
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify(demoLoginBody()),
  });
  jar.store(login);
  assert.equal(login.status, 200, "login demo");

  const user = await prisma.user.findUnique({ where: { email: DEMO_EMAIL } });
  assert.ok(user);
  const company = await prisma.company.findFirst({
    where: { subscriptionId: user.subscriptionId, active: true },
    orderBy: { createdAt: "asc" },
  });
  assert.ok(company);

  const previousCoefficient = await prisma.revaluationCoefficient.findUnique({
    where: { companyId_year: { companyId: company.id, year: 2026 } },
  });
  await prisma.revaluationCoefficient.upsert({
    where: { companyId_year: { companyId: company.id, year: 2026 } },
    update: { decemberCoefficient: 1.0822, juneCoefficient: 1.0815 },
    create: {
      companyId: company.id,
      year: 2026,
      decemberCoefficient: 1.0822,
      juneCoefficient: 1.0815,
    },
  });

  const activity = company.activity || "IRE-GENERAL/IRACIS";
  const group = await prisma.assetGroup.create({
    data: {
      companyId: company.id,
      code: `rev-test-${Date.now()}`,
      name: "HERRAMIENTAS Y EQUIPOS TEST",
      fiscalRules: {
        create: {
          activity,
          enabled: true,
          usefulLifeYears: 5,
          residualPercent: 10,
          validFrom: new Date("2020-01-01"),
        },
      },
    },
  });

  const stamp = Date.now();
  const assetA = await prisma.fixedAsset.create({
    data: {
      companyId: company.id,
      groupId: group.id,
      code: `RA${stamp}`,
      description: "Equipos informaticos",
      invoiceDate: new Date("2026-01-12"),
      quantity: 1,
      fiscalCostWithoutVat: 5_000_000,
      accountingCostWithoutVat: 5_000_000,
      accountingUsefulLifeYears: 10,
      computeFrom: "CURRENT_FISCAL_PERIOD",
    },
  });
  const assetB = await prisma.fixedAsset.create({
    data: {
      companyId: company.id,
      groupId: group.id,
      code: `RB${stamp}`,
      description: "PC Servidor Summa",
      invoiceDate: new Date("2026-02-02"),
      quantity: 1,
      fiscalCostWithoutVat: 12_000_000,
      accountingCostWithoutVat: 12_000_000,
      accountingUsefulLifeYears: 5,
      computeFrom: "CURRENT_FISCAL_PERIOD",
    },
  });

  let createdId = "";
  try {
    const preview = await jsonFetch(
      `/api/asset-revaluations?companyId=${company.id}&preview=1&startDate=2026-01-01&endDate=2026-12-31`,
      { cookie: jar.header() },
    );
    assert.equal(preview.res.status, 200, JSON.stringify(preview.data));
    const lines = preview.data.lines as Array<{
      assetId: string;
      residualFiscal: number;
      revaluedFiscal: number;
      depreciationFiscal: number;
      depreciationAccounting: number;
      netFinalFiscal: number;
      netFinalAccounting: number;
      coefficient: number;
      remainingYears: number;
    }>;
    const rowA = lines.find((l) => l.assetId === assetA.id);
    const rowB = lines.find((l) => l.assetId === assetB.id);
    assert.ok(rowA && rowB);
    assert.equal(rowA.coefficient, 1.0822);
    assert.equal(rowA.residualFiscal, 500_000);
    assert.equal(rowA.revaluedFiscal, 4_869_900);
    assert.equal(rowA.remainingYears, 4);
    assert.equal(rowA.depreciationFiscal, 892_815);
    assert.equal(rowA.depreciationAccounting, 446_408);
    assert.equal(rowA.netFinalFiscal, 4_477_085);
    assert.equal(rowA.netFinalAccounting, 4_923_492);
    assert.equal(rowB.revaluedFiscal, 11_687_760);
    assert.equal(rowB.depreciationFiscal, 1_947_960);
    assert.equal(rowB.netFinalFiscal, 10_939_800);

    const created = await jsonFetch("/api/asset-revaluations", {
      method: "POST",
      cookie: jar.header(),
      body: {
        companyId: company.id,
        formNumber: "125",
        orderNumber: 900000 + (stamp % 1000),
        startDate: "2026-01-01",
        endDate: "2026-12-31",
      },
    });
    assert.equal(created.res.status, 200, JSON.stringify(created.data));
    createdId = created.data.revaluation.id;
    const savedA = created.data.revaluation.lines.find(
      (l: { assetId: string }) => l.assetId === assetA.id,
    );
    assert.equal(savedA.netFinalFiscal, 4_477_085);
    assert.equal(savedA.coefficient, 1.0822);
    assert.equal(created.data.revaluation.status, "DRAFT");
    assert.equal(created.data.revaluation.journal.lines[0].code, "15.01");
    assert.equal(created.data.revaluation.journal.lines[1].code, "01.02.04.99");
    const accountingDep = created.data.revaluation.totals.depreciationAccounting;
    assert.equal(created.data.revaluation.journal.lines[0].debit, accountingDep);
    assert.equal(created.data.revaluation.journal.lines[1].credit, accountingDep);

    const editedLines = created.data.revaluation.lines.map(
      (line: { assetId: string; depreciationAccounting: number; revaluedAccounting: number; residualAccounting: number; netFinalAccounting: number }) =>
        line.assetId === assetA.id
          ? {
              ...line,
              depreciationAccounting: 400_000,
              netFinalAccounting:
                line.revaluedAccounting + line.residualAccounting - 400_000,
            }
          : line,
    );
    const patched = await jsonFetch(`/api/asset-revaluations/${createdId}`, {
      method: "PATCH",
      cookie: jar.header(),
      body: {
        formNumber: "125",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        lines: editedLines,
      },
    });
    assert.equal(patched.res.status, 200, JSON.stringify(patched.data));
    const patchedA = patched.data.revaluation.lines.find(
      (l: { assetId: string }) => l.assetId === assetA.id,
    );
    assert.equal(patchedA.depreciationAccounting, 400_000);
    assert.equal(
      patchedA.netFinalAccounting,
      patchedA.revaluedAccounting + patchedA.residualAccounting - 400_000,
    );
    const restored = await jsonFetch(`/api/asset-revaluations/${createdId}`, {
      method: "PATCH",
      cookie: jar.header(),
      body: {
        formNumber: "125",
        startDate: "2026-01-01",
        endDate: "2026-12-31",
        lines: created.data.revaluation.lines,
      },
    });
    assert.equal(restored.res.status, 200, JSON.stringify(restored.data));

    const posted = await jsonFetch(`/api/asset-revaluations/${createdId}`, {
      method: "POST",
      cookie: jar.header(),
      body: { action: "post" },
    });
    assert.equal(posted.res.status, 200, JSON.stringify(posted.data));
    assert.equal(posted.data.revaluation.status, "POSTED");
    const journalId = posted.data.revaluation.journal.id as string;
    assert.ok(journalId);
    assert.equal(posted.data.revaluation.journal.lines[0].code, "15.01");
    assert.equal(
      Number(posted.data.revaluation.journal.lines[0].debit),
      accountingDep,
    );
    assert.equal(posted.data.revaluation.journal.lines[1].code, "01.02.04.99");
    assert.equal(
      Number(posted.data.revaluation.journal.lines[1].credit),
      accountingDep,
    );
    const stored = await prisma.journalEntry.findUnique({
      where: { id: journalId },
      include: { lines: { include: { account: true } } },
    });
    assert.ok(stored);
    assert.equal(stored.origin, "REVALUO_DEPRECIACION");
    assert.equal(stored.status, "POSTED");
    assert.equal(stored.revaluationId, createdId);

    const blockedEdit = await jsonFetch(`/api/asset-revaluations/${createdId}`, {
      method: "PATCH",
      cookie: jar.header(),
      body: { formNumber: "125" },
    });
    assert.equal(blockedEdit.res.status, 400);

    const unposted = await jsonFetch(`/api/asset-revaluations/${createdId}`, {
      method: "POST",
      cookie: jar.header(),
      body: { action: "unpost" },
    });
    assert.equal(unposted.res.status, 200, JSON.stringify(unposted.data));
    assert.equal(unposted.data.revaluation.status, "DRAFT");
    assert.equal(unposted.data.revaluation.journal.id, null);
    const deletedJournal = await prisma.journalEntry.findUnique({
      where: { id: journalId },
    });
    assert.equal(deletedJournal, null);
    const leftoverLines = await prisma.journalLine.count({
      where: { journalId },
    });
    assert.equal(leftoverLines, 0);

    const postedAgain = await jsonFetch(`/api/asset-revaluations/${createdId}`, {
      method: "POST",
      cookie: jar.header(),
      body: { action: "post" },
    });
    assert.equal(postedAgain.res.status, 200, JSON.stringify(postedAgain.data));
    const voided = await jsonFetch(`/api/asset-revaluations/${createdId}`, {
      method: "POST",
      cookie: jar.header(),
      body: { action: "void" },
    });
    assert.equal(voided.res.status, 200, JSON.stringify(voided.data));
    assert.equal(voided.data.revaluation.status, "VOID");
    const voidJournal = await prisma.journalEntry.findUnique({
      where: { id: postedAgain.data.revaluation.journal.id },
    });
    assert.equal(voidJournal?.status, "VOID");
    const blockedDelete = await jsonFetch(`/api/asset-revaluations/${createdId}`, {
      method: "DELETE",
      cookie: jar.header(),
    });
    assert.equal(blockedDelete.res.status, 400);

    const listed = await jsonFetch(
      `/api/asset-revaluations?companyId=${company.id}`,
      { cookie: jar.header() },
    );
    assert.equal(listed.res.status, 200);
    assert.ok(
      (listed.data.revaluations as Array<{ id: string }>).some(
        (r) => r.id === createdId,
      ),
    );
    console.log("OK http: revalúo y depreciación");
  } finally {
    if (createdId) {
      const linked = await prisma.journalEntry.findMany({
        where: { revaluationId: createdId },
        select: { id: true },
      });
      if (linked.length) {
        await prisma.journalLine.deleteMany({
          where: { journalId: { in: linked.map((item) => item.id) } },
        });
        await prisma.journalEntry.deleteMany({
          where: { id: { in: linked.map((item) => item.id) } },
        });
      }
      await prisma.assetRevaluation.delete({ where: { id: createdId } }).catch(() => undefined);
    }
    await prisma.fixedAsset.deleteMany({
      where: { id: { in: [assetA.id, assetB.id] } },
    });
    await prisma.assetGroup.delete({ where: { id: group.id } });
    if (previousCoefficient) {
      await prisma.revaluationCoefficient.update({
        where: { id: previousCoefficient.id },
        data: {
          decemberCoefficient: previousCoefficient.decemberCoefficient,
          juneCoefficient: previousCoefficient.juneCoefficient,
        },
      });
    } else {
      await prisma.revaluationCoefficient.deleteMany({
        where: { companyId: company.id, year: 2026 },
      });
    }
  }
}

async function main() {
  assertUnit();
  await assertHttp();
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
