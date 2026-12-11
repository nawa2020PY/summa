/**
 * Propuesta de asiento en borrador vs JournalEntry al contabilizar.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8");
}

function main() {
  const schema = read("prisma/schema.prisma");
  assert.ok(schema.includes("proposedJournal"));
  assert.match(schema, /proposedJournal\s+Json\?/);

  const helper = read("src/lib/voucher-journal.ts");
  assert.ok(helper.includes("serializeVoucherLines"));
  assert.ok(helper.includes("parseProposedJournal"));
  assert.ok(helper.includes("voucherAccountingStatus"));
  assert.ok(helper.includes("proposedFromJournalLines"));

  for (const rel of [
    "src/app/api/purchases/route.ts",
    "src/app/api/purchases/[id]/route.ts",
    "src/app/api/sales/route.ts",
    "src/app/api/sales/[id]/route.ts",
  ]) {
    const src = read(rel);
    assert.ok(
      src.includes("proposedJournal"),
      `${rel} debe usar proposedJournal`,
    );
    assert.ok(
      src.includes("serializeVoucherLines") || src.includes("parseProposedJournal"),
      `${rel} debe usar helpers de voucher-journal`,
    );
  }

  const purchasesCreate = read("src/app/api/purchases/route.ts");
  assert.ok(purchasesCreate.includes("if (post)"));
  assert.ok(purchasesCreate.includes('status: "POSTED"'));
  // Borrador: no crear JournalEntry DRAFT
  assert.ok(!purchasesCreate.includes('status: post ? "POSTED" : "DRAFT"'));
  assert.ok(!purchasesCreate.includes('status: "DRAFT"'));

  const salesCreate = read("src/app/api/sales/route.ts");
  assert.ok(salesCreate.includes("if (post)"));
  assert.ok(!salesCreate.includes('status: post ? "POSTED" : "DRAFT"'));
  assert.ok(!salesCreate.includes('status: "DRAFT"'));

  const purchasesId = read("src/app/api/purchases/[id]/route.ts");
  assert.ok(purchasesId.includes('body.data.action === "post"'));
  assert.ok(purchasesId.includes('body.data.action === "unpost"'));
  assert.ok(purchasesId.includes("journalEntry.delete"));
  assert.ok(purchasesId.includes("Prisma.DbNull"));
  assert.ok(purchasesId.includes("proposedJournal: proposedWithAcc"));

  const salesId = read("src/app/api/sales/[id]/route.ts");
  assert.ok(salesId.includes("journalEntry.delete"));
  assert.ok(salesId.includes("Prisma.DbNull"));
  assert.ok(salesId.includes("proposedJournal: proposedWithAcc"));

  const marangatu = read(
    "src/app/api/rutinas/marangatu/compras/process/route.ts",
  );
  assert.ok(marangatu.includes("proposedJournal"));
  assert.ok(!marangatu.includes("journalEntry.create"));

  console.log("OK unit: asiento solo al contabilizar (proposedJournal)");
}

main();
