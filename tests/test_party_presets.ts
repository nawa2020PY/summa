import assert from "node:assert/strict";
import {
  ALL_PURCHASE_PRESET_TEMPLATES,
  PURCHASE_CASH_TEMPLATE,
  PURCHASE_CREDIT_TEMPLATE,
  PURCHASE_MERCHANDISE_TEMPLATES,
  presetLineKey,
  presetLinesForCreate,
  presetsForMode,
  resolvePresetTemplates,
  roleLabel,
  validatePresetRolesUnique,
} from "../src/lib/party-presets";

assert.equal(PURCHASE_CASH_TEMPLATE.length, 11);
assert.equal(PURCHASE_CREDIT_TEMPLATE.length, 11);
assert.equal(ALL_PURCHASE_PRESET_TEMPLATES.length, 22);

// Orden: mercadería 10 → IVA 10 → mercadería 5 → IVA 5 → exentas → gastos…
const cash = PURCHASE_CASH_TEMPLATE;
assert.equal(cash[0].label, "Mercaderías Gravadas 10");
assert.equal(cash[1].label, "Iva 10");
assert.equal(cash[1].family, "MERCADERIA");
assert.equal(cash[2].label, "Mercaderías Gravadas 5");
assert.equal(cash[3].label, "Iva 5");
assert.equal(cash[4].label, "Mercaderías Exentas");
assert.equal(cash[5].label, "Gastos Gravadas 10");
assert.equal(cash[5].defaultCode, "11.04");
assert.equal(cash[6].label, "Iva 10");
assert.equal(cash[6].family, "GASTO");
assert.equal(cash[7].label, "Gastos Gravadas 5");
assert.equal(cash[8].label, "Iva 5");
assert.equal(cash[9].label, "Gastos Exentas");
assert.equal(cash[10].role, "CONTRAPARTIDA");
assert.equal(cash[10].removable, false);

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
  { id: "a8", code: "11.04", name: "HONORARIOS PROFESIONALES" },
];

const resolved = resolvePresetTemplates(accounts);
assert.equal(resolved.length, 22);
assert.ok(resolved.every((r) => r.accountId));

const cashResolved = presetsForMode(resolved, "PURCHASE_CASH");
assert.equal(cashResolved.length, 11);
assert.equal(cashResolved[0].label, "Mercaderías Gravadas 10");
assert.equal(cashResolved[1].label, "Iva 10");
assert.equal(cashResolved[10].account?.code, "01.01.01.02.01");

// Keys distintas aunque el rol se repita (IVA bajo mercadería y bajo gasto)
assert.notEqual(
  presetLineKey(cashResolved[1]),
  presetLineKey(cashResolved[6]),
);

// Modelo completo tiene roles duplicados → no se puede guardar tal cual
assert.ok(validatePresetRolesUnique(cashResolved));

// Tras borrar familia gasto, queda válido
const onlyMerc = cashResolved.filter((l) => l.family !== "GASTO");
assert.equal(validatePresetRolesUnique(onlyMerc), null);

const onlyGasto = cashResolved.filter((l) => l.family !== "MERCADERIA");
assert.equal(validatePresetRolesUnique(onlyGasto), null);

// Default automático / Marangatu: solo mercaderías (sin duplicados)
assert.equal(PURCHASE_MERCHANDISE_TEMPLATES.length, 12); // 5+1 por modalidad × 2
const forCreate = presetLinesForCreate(accounts);
assert.equal(forCreate.length, 12);
assert.equal(validatePresetRolesUnique(forCreate), null);
assert.equal(forCreate.filter((p) => p.mode === "PURCHASE_CASH").length, 6);
assert.equal(forCreate.filter((p) => p.mode === "PURCHASE_CREDIT").length, 6);

const merchResolved = resolvePresetTemplates(
  accounts,
  PURCHASE_MERCHANDISE_TEMPLATES,
);
assert.equal(presetsForMode(merchResolved, "PURCHASE_CASH").length, 6);

console.log(
  "OK test_party_presets: modelo mercadería+gastos, orden IVA, unique, create",
);
