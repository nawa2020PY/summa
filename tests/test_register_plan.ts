/**
 * Volver a la página principal y registro de cliente con plan.
 * Uso: npx tsx --env-file=.env tests/test_register_plan.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";

const root = process.cwd();
const BASE = process.env.SUMMA_TEST_BASE || "http://127.0.0.1:4310";
const prisma = new PrismaClient();
const createdEmails: string[] = [];

function read(path: string) {
  return readFileSync(join(root, path), "utf8");
}

async function postRegister(body: Record<string, unknown>) {
  const res = await fetch(`${BASE}/api/auth/register`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { res, data };
}

async function main() {
  const home = read("src/app/page.tsx");
  assert.ok(home.includes("Registrarse con un plan"));
  assert.ok(home.includes('href="/registro"'));
  assert.ok(home.includes('href="/registro?plan=trial"'));
  assert.ok(home.includes("Crear cuenta Trial"));

  for (const file of [
    "src/app/ingresar/page.tsx",
    "src/app/registro/page.tsx",
    "src/app/app/seleccionar-empresa/page.tsx",
    "src/app/confirmar/page.tsx",
  ]) {
    assert.ok(read(file).includes("BackHomeLink"), `${file} vuelve a la página principal`);
  }
  const appShell = read("src/components/summa/app-shell.tsx");
  assert.ok(appShell.includes("Página principal"));
  assert.ok(appShell.includes('href="/"'));
  assert.ok(read("src/components/summa/back-home-link.tsx").includes("Volver a la página principal"));
  const registerPage = read("src/app/registro/page.tsx");
  assert.ok(registerPage.includes("/api/plans"));
  assert.ok(registerPage.includes("planCode"));
  assert.ok(registerPage.includes("PublicPageShell"));
  assert.equal(registerPage.split("<BackHomeLink").length - 1, 2);
  assert.ok(registerPage.indexOf("<BackHomeLink") < registerPage.indexOf("<BrandLogo"));
  const shell = read("src/components/summa/public-page-shell.tsx");
  assert.ok(shell.includes("h-dvh overflow-y-auto"));
  assert.ok(shell.includes("data-public-scroll"));
  assert.ok(read("src/app/ingresar/page.tsx").includes("PublicPageShell"));
  assert.ok(read("src/app/page.tsx").includes("h-dvh overflow-y-auto"));

  const plansRes = await fetch(`${BASE}/api/plans`);
  assert.equal(plansRes.status, 200);
  const plansBody = await plansRes.json();
  const codes = (plansBody.plans as Array<{ code: string }>).map((plan) => plan.code);
  assert.ok(codes.includes("trial"));
  assert.ok(codes.includes("profesional"));
  assert.ok(codes.includes("estudio"));
  assert.equal(codes[0], "trial");

  const stamp = Date.now();
  const trialEmail = `alta-trial-${stamp}@summa.py`;
  createdEmails.push(trialEmail);
  const trial = await postRegister({
    name: "Cliente Trial",
    email: trialEmail,
    password: "PasswordLarga1",
  });
  assert.equal(trial.res.status, 200, JSON.stringify(trial.data));
  assert.equal(trial.data.planCode, "trial");
  const trialUser = await prisma.user.findUnique({
    where: { email: trialEmail },
    include: { subscription: { include: { plan: true } } },
  });
  assert.equal(trialUser?.subscription.plan.code, "trial");
  assert.equal(trialUser?.subscription.status, "trial");
  assert.ok(trialUser?.subscription.trialEndsAt);

  const proEmail = `alta-pro-${stamp}@summa.py`;
  createdEmails.push(proEmail);
  const pro = await postRegister({
    name: "Cliente Profesional",
    email: proEmail,
    password: "PasswordLarga1",
    planCode: "profesional",
  });
  assert.equal(pro.res.status, 200, JSON.stringify(pro.data));
  assert.equal(pro.data.planCode, "profesional");
  const proUser = await prisma.user.findUnique({
    where: { email: proEmail },
    include: { subscription: { include: { plan: true } } },
  });
  assert.equal(proUser?.subscription.plan.code, "profesional");
  assert.equal(proUser?.subscription.status, "active");
  assert.equal(proUser?.subscription.trialEndsAt, null);
  assert.equal(proUser?.subscription.billingManual, true);
  assert.equal(proUser?.kind, "SUBSCRIBER");

  const studyEmail = `alta-estudio-${stamp}@summa.py`;
  createdEmails.push(studyEmail);
  const study = await postRegister({
    name: "Cliente Estudio",
    email: studyEmail,
    password: "PasswordLarga1",
    planCode: "ESTUDIO",
  });
  assert.equal(study.res.status, 200, JSON.stringify(study.data));
  const studyUser = await prisma.user.findUnique({
    where: { email: studyEmail },
    include: { subscription: { include: { plan: true } } },
  });
  assert.equal(studyUser?.subscription.plan.code, "estudio");
  assert.equal(studyUser?.subscription.status, "active");

  const unknown = await postRegister({
    name: "Cliente Desconocido",
    email: `alta-desconocido-${stamp}@summa.py`,
    password: "PasswordLarga1",
    planCode: "inexistente",
  });
  assert.equal(unknown.res.status, 400);
  assert.match(String(unknown.data.error), /plan/i);

  const duplicate = await postRegister({
    name: "Cliente Duplicado",
    email: proEmail,
    password: "PasswordLarga1",
    planCode: "profesional",
  });
  assert.equal(duplicate.res.status, 409);

  const short = await postRegister({
    name: "Cliente Corto",
    email: `alta-corto-${stamp}@summa.py`,
    password: "corta",
    planCode: "profesional",
  });
  assert.equal(short.res.status, 400);

  const inactive = await prisma.plan.findUnique({ where: { code: "profesional" } });
  assert.ok(inactive);
  await prisma.plan.update({ where: { code: "profesional" }, data: { active: false } });
  try {
    const blocked = await postRegister({
      name: "Cliente Inactivo",
      email: `alta-inactivo-${stamp}@summa.py`,
      password: "PasswordLarga1",
      planCode: "profesional",
    });
    assert.equal(blocked.res.status, 400);
    const listed = await fetch(`${BASE}/api/plans`).then((res) => res.json());
    assert.equal(
      (listed.plans as Array<{ code: string }>).some((plan) => plan.code === "profesional"),
      false,
    );
  } finally {
    await prisma.plan.update({ where: { code: "profesional" }, data: { active: true } });
  }

  console.log("OK página principal y registro de cliente con plan");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const email of createdEmails) {
      const user = await prisma.user.findUnique({ where: { email } });
      if (user) await prisma.subscription.delete({ where: { id: user.subscriptionId } });
    }
    await prisma.plan.update({ where: { code: "profesional" }, data: { active: true } }).catch(() => undefined);
    await prisma.$disconnect();
  });
