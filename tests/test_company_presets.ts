import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ALL_PURCHASE_COMPANY_PRESET_TEMPLATES,
  ALL_SALE_PRESET_TEMPLATES,
  SALE_CASH_TEMPLATE,
  SALE_CREDIT_TEMPLATE,
  companyPresetLineKey,
  companyPresetsForMode,
  companyRoleLabel,
  resolveCompanyPresetTemplates,
  resolvePurchasePresetTemplates,
  resolveSalePresetTemplates,
  salePresetsForMode,
} from "../src/lib/company-presets";

assert.equal(SALE_CASH_TEMPLATE.length, 6);
assert.equal(SALE_CREDIT_TEMPLATE.length, 6);
assert.equal(ALL_SALE_PRESET_TEMPLATES.length, 12);
assert.equal(ALL_PURCHASE_COMPANY_PRESET_TEMPLATES.length, 22);

assert.equal(SALE_CASH_TEMPLATE[0].defaultCode, "01.01.01.02.01");
assert.equal(SALE_CREDIT_TEMPLATE[0].defaultCode, "01.01.03.01");
assert.equal(companyRoleLabel("CONTRAPARTIDA", "SALE_CASH"), "Activo");
assert.equal(companyRoleLabel("CONTRAPARTIDA", "PURCHASE_CREDIT"), "Pasivo");

const locked = SALE_CASH_TEMPLATE.filter((t) => t.locked);
assert.equal(locked.length, 2);

const purchaseCash = companyPresetsForMode(
  ALL_PURCHASE_COMPANY_PRESET_TEMPLATES.map((t) => ({
    ...t,
    accountId: "x",
    account: null,
  })),
  "PURCHASE_CASH",
);
assert.equal(purchaseCash.length, 11);
assert.equal(purchaseCash[0].label, "Mercaderías Gravadas 10");
assert.equal(purchaseCash[1].label, "Iva 10");
assert.equal(purchaseCash[5].label, "Gastos Gravadas 10");
assert.notEqual(
  companyPresetLineKey(purchaseCash[1]),
  companyPresetLineKey(purchaseCash[6]),
);

const accounts = [
  { id: "1", code: "01.01.01.02.01", name: "CAJA" },
  { id: "2", code: "01.01.03.01", name: "DEUDORES" },
  { id: "3", code: "02.01.03.01.02.01", name: "IVA 10" },
  { id: "4", code: "02.01.03.01.02.02", name: "IVA 5" },
  { id: "5", code: "04.01.02", name: "EXENTAS" },
  { id: "6", code: "04.01.01.02", name: "GRAV 5" },
  { id: "7", code: "04.01.01.01", name: "GRAV 10" },
  { id: "8", code: "01.01.03.05.03.01", name: "IVA CR 10" },
  { id: "9", code: "01.01.03.05.03.02", name: "IVA CR 5" },
  { id: "10", code: "01.01.04.01.01", name: "MERC 10" },
  { id: "11", code: "01.01.04.01.02", name: "MERC 5" },
  { id: "12", code: "01.01.04.01.03", name: "MERC EX" },
  { id: "13", code: "02.01.01.01", name: "PROVEEDORES" },
  { id: "14", code: "11.04", name: "HONORARIOS" },
];

const resolved = resolveSalePresetTemplates(accounts);
assert.equal(resolved.filter((r) => r.accountId).length, 12);
assert.equal(salePresetsForMode(resolved, "SALE_CASH")[0].account?.code, "01.01.01.02.01");
assert.equal(salePresetsForMode(resolved, "SALE_CREDIT")[0].account?.code, "01.01.03.01");

const purchaseResolved = resolvePurchasePresetTemplates(accounts);
assert.equal(purchaseResolved.filter((r) => r.accountId).length, 22);

const all = resolveCompanyPresetTemplates(accounts);
assert.equal(all.filter((r) => r.accountId).length, 34);

const page = readFileSync(
  join(process.cwd(), "src/app/app/empresas/page.tsx"),
  "utf8",
);
assert.ok(page.includes('label: "Asiento Venta"'));
assert.ok(page.includes('label: "Asiento Compra"'));
assert.ok(page.includes("NestedModeTabs"));
assert.ok(page.includes("PURCHASE_CASH"));
assert.ok(!page.includes('label: "Asientos Venta - Contado"'));
assert.ok(
  !page.includes("imputable=1"),
  "Empresa carga el plan; el check Solo imputables filtra en el buscador",
);
assert.ok(
  readFileSync(
    join(process.cwd(), "src/components/summa/preset-lines-grid.tsx"),
    "utf8",
  ).includes("ACCOUNT_ONLY_IMPUTABLE_TOGGLE"),
);

console.log("OK test_company_presets: venta + compra + pestañas anidadas");
