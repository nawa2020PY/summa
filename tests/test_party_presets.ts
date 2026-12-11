import assert from "node:assert/strict";
import {
  ALL_PURCHASE_PRESET_TEMPLATES,
  PURCHASE_CASH_TEMPLATE,
  PURCHASE_CREDIT_TEMPLATE,
  presetLinesForCreate,
  presetsForMode,
  resolvePresetTemplates,
  roleLabel,
} from "../src/lib/party-presets";

assert.equal(PURCHASE_CASH_TEMPLATE.length, 6);
assert.equal(PURCHASE_CREDIT_TEMPLATE.length, 6);
assert.equal(ALL_PURCHASE_PRESET_TEMPLATES.length, 12);

const iva = PURCHASE_CASH_TEMPLATE.filter((t) => t.locked);
assert.equal(iva.length, 2);
assert.equal(iva[0].role, "IVA_10");
assert.equal(iva[0].defaultCode, "01.01.03.05.03.01");

assert.equal(roleLabel("CONTRAPARTIDA", "PURCHASE_CASH"), "Activo");
assert.equal(roleLabel("CONTRAPARTIDA", "PURCHASE_CREDIT"), "Pasivo");

const accounts = [
  { id: "a1", code: "01.01.03.05.03.01", name: "IVA CRÉDITO 10%" },
  { id: "a2", code: "01.01.03.05.03.02", name: "IVA CRÉDITO 05%" },
  { id: "a3", code: "01.01.04.01.01", name: "MERCADERÍAS GRAVADAS 10%" },
  { id: "a4", code: "01.01.04.01.02", name: "MERCADERÍAS GRAVADAS 5%" },
  { id: "a5", code: "01.01.04.01.03", name: "MERCADERÍAS EXENTAS" },
  { id: "a6", code: "01.01.01.02.01", name: "CAJA GUARANÍES" },
  { id: "a7", code: "02.01.01.01", name: "PROVEEDORES LOCALES" },
];

const resolved = resolvePresetTemplates(accounts);
assert.equal(resolved.length, 12);
assert.ok(resolved.every((r) => r.accountId));

const cash = presetsForMode(resolved, "PURCHASE_CASH");
assert.equal(cash.length, 6);
assert.equal(cash[5].account?.code, "01.01.01.02.01");
assert.equal(cash[5].sampleCredit, 315000);

const credit = presetsForMode(resolved, "PURCHASE_CREDIT");
assert.equal(credit[5].account?.code, "02.01.01.01");

const missing = resolvePresetTemplates([{ id: "x", code: "99", name: "X" }]);
assert.equal(missing.filter((m) => !m.accountId).length, 12);

const forCreate = presetLinesForCreate(accounts);
assert.equal(forCreate.length, 12);
assert.ok(forCreate.every((p) => p.accountId));
assert.equal(forCreate.filter((p) => p.mode === "PURCHASE_CASH").length, 6);
assert.equal(forCreate.filter((p) => p.mode === "PURCHASE_CREDIT").length, 6);

console.log("OK test_party_presets: plantillas contado/crédito + resolve");
