import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_FIXED_ASSETS_BRANCH_CODE,
  filterFixedAssetAccounts,
  isAccumulatedDepreciationAccount,
  isUnderAccountBranch,
  resolveFixedAssetsBranchCode,
} from "../src/lib/fixed-assets-branch";

assert.equal(DEFAULT_FIXED_ASSETS_BRANCH_CODE, "01.02.04");
assert.equal(resolveFixedAssetsBranchCode(null), "01.02.04");
assert.equal(resolveFixedAssetsBranchCode(" 01.02.04 "), "01.02.04");
assert.ok(isUnderAccountBranch("01.02.04.01", "01.02.04"));
assert.ok(!isUnderAccountBranch("01.01.01.02.01", "01.02.04"));
assert.ok(
  isAccumulatedDepreciationAccount({
    code: "01.02.04.99",
    name: "(-) DEPRECIACIÓN ACUMULADA",
  }),
);

const plan = JSON.parse(
  readFileSync(join(process.cwd(), "data/plan-cuentas-49-14.json"), "utf8"),
) as {
  cuentas: Array<{ code: string; desc: string; tipo: string }>;
};

const ppe = plan.cuentas.find((c) => c.code === "01.02.04");
assert.ok(ppe);
assert.match(ppe!.desc.toUpperCase(), /PROPIEDAD, PLANTA Y EQUIPO/);

const accounts = plan.cuentas.map((c, i) => ({
  id: String(i),
  code: c.code,
  name: c.desc,
  type: c.tipo,
  active: true,
}));

const filtered = filterFixedAssetAccounts(accounts, null);
assert.ok(filtered.every((a) => a.code.startsWith("01.02.04")));
assert.ok(filtered.every((a) => a.type === "IMPUTABLE"));
assert.ok(!filtered.some((a) => a.code === "01.02.04.99"));
assert.ok(filtered.some((a) => a.code === "01.02.04.01")); // INMUEBLES
assert.ok(filtered.some((a) => a.code === "01.02.04.04")); // MAQUINARIAS
assert.ok(!filtered.some((a) => a.code.startsWith("01.01.")));
assert.ok(!filtered.some((a) => a.code.startsWith("01.02.07"))); // intangibles

console.log(
  `OK test_fixed_assets_branch: rama ${DEFAULT_FIXED_ASSETS_BRANCH_CODE}, ${filtered.length} imputables PPE`,
);
