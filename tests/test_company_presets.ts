import assert from "node:assert/strict";
import {
  ALL_SALE_PRESET_TEMPLATES,
  SALE_CASH_TEMPLATE,
  SALE_CREDIT_TEMPLATE,
  companyRoleLabel,
  resolveSalePresetTemplates,
  salePresetsForMode,
} from "../src/lib/company-presets";

assert.equal(SALE_CASH_TEMPLATE.length, 6);
assert.equal(SALE_CREDIT_TEMPLATE.length, 6);
assert.equal(ALL_SALE_PRESET_TEMPLATES.length, 12);

assert.equal(SALE_CASH_TEMPLATE[0].defaultCode, "01.01.01.02.01");
assert.equal(SALE_CREDIT_TEMPLATE[0].defaultCode, "01.01.03.01");
assert.equal(companyRoleLabel("CONTRAPARTIDA", "SALE_CASH"), "Activo");

const locked = SALE_CASH_TEMPLATE.filter((t) => t.locked);
assert.equal(locked.length, 2);

const accounts = [
  { id: "1", code: "01.01.01.02.01", name: "CAJA" },
  { id: "2", code: "01.01.03.01", name: "DEUDORES" },
  { id: "3", code: "02.01.03.01.02.01", name: "IVA 10" },
  { id: "4", code: "02.01.03.01.02.02", name: "IVA 5" },
  { id: "5", code: "04.01.02", name: "EXENTAS" },
  { id: "6", code: "04.01.01.02", name: "GRAV 5" },
  { id: "7", code: "04.01.01.01", name: "GRAV 10" },
];

const resolved = resolveSalePresetTemplates(accounts);
assert.equal(resolved.filter((r) => r.accountId).length, 12);
assert.equal(salePresetsForMode(resolved, "SALE_CASH")[0].account?.code, "01.01.01.02.01");
assert.equal(salePresetsForMode(resolved, "SALE_CREDIT")[0].account?.code, "01.01.03.01");

console.log("OK test_company_presets: venta contado/crédito");
