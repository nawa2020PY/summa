import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { buildPurchasePaymentJournalLines } from "../src/lib/purchase-payments";
import { buildSaleReceiptJournalLines } from "../src/lib/sale-receipts";
import { postPaymentTx, resolvePaymentApplications } from "../src/lib/purchase-payment-server";
import { postReceiptTx, resolveReceiptApplications } from "../src/lib/sale-receipt-server";
import { changeCurrencyRevaluationStatus, CurrencyRevaluationError, currencyRevaluationPreview,
  writeCurrencyRevaluation, invoiceAccountingRate } from "../src/lib/currency-revaluation-server";
import { valuationPosting } from "../src/lib/currency-revaluation";

async function main() {
  assert.deepEqual(valuationPosting(-100000), { debit: 0, credit: 100000, exchangeCode: "13.04" });
  const tag = randomUUID();
  const plan = await prisma.plan.create({ data: { code: tag, name: "Prueba de revalúo", maxCompanies: 1, maxUsers: 1 } });
  const subscription = await prisma.subscription.create({ data: { planId: plan.id } });
  const user = await prisma.user.create({ data: { subscriptionId: subscription.id, name: "Prueba", email: `${tag}@example.test`, passwordHash: "test", emailConfirmedAt: new Date() } });
  const company = await prisma.company.create({ data: { subscriptionId: subscription.id, legalName: "Prueba", ruc: "90000000-0" } });
  const companyId = company.id;
  try {
    const party = await prisma.party.create({ data: { companyId, name: "Contraparte", document: "1000", kind: "BOTH" } });
    const all = await Promise.all([
      ["01.01.03.01", "Clientes"], ["02.01.01.02", "Proveedores"], ["01.01.01.03", "Banco USD"],
      ["01.01.01.02.01", "Caja PYG"], ["08.05", "Ganancias"], ["13.04", "Pérdidas"], ["11.04", "Gasto"],
      ["04.01.01.01", "Ventas"], ["03.01.01.01", "Capital"],
    ].map(([code, name]) => prisma.account.create({ data: {
      companyId, code, name, type: "IMPUTABLE",
      ...(code === "01.01.01.03" ? { originCurrency: "USD", revalueBalance: true } : {}),
    } })));
    const [customer, supplier, bank, cash, gain, loss, expense, revenue, capital] = all;
    const docDate = new Date("2026-10-01");
    const purchase = await prisma.fiscalVoucher.create({ data: {
      companyId, partyId: party.id, number: "1", date: docDate, kind: "PURCHASE",
      cash: false, currency: "USD", exchangeRate: 6200, total: 1000, documentType: "FACTURA",
    } });
    const sale = await prisma.fiscalVoucher.create({ data: {
      companyId, partyId: party.id, number: "2", date: docDate, kind: "SALE",
      cash: false, currency: "USD", exchangeRate: 6200, total: 500,
    } });
    for (const { voucherId, debitAccount, creditAccount, amount, isPurchase } of [
      { voucherId: purchase.id, debitAccount: expense.id, creditAccount: supplier.id, amount: 6200000, isPurchase: true },
      { voucherId: sale.id, debitAccount: customer.id, creditAccount: revenue.id, amount: 3100000, isPurchase: false },
      { voucherId: null, debitAccount: bank.id, creditAccount: capital.id, amount: 6200000, isPurchase: false },
    ]) await prisma.journalEntry.create({ data: {
      companyId, voucherId, date: docDate, status: "POSTED",
      lines: { create: [
        { accountId: debitAccount, debit: amount, memo: isPurchase ? undefined : "CONTRAPARTIDA" },
        { accountId: creditAccount, credit: amount, memo: isPurchase ? "CONTRAPARTIDA" : undefined },
      ] },
    } });
    const input = {
      companyId, date: new Date("2026-10-31"), currency: "USD", buyRate: 6250, sellRate: 6300,
      accounts: [{ accountId: bank.id, foreignBalance: 1000, reference: "Extracto USD" }],
    };
    const preview = await currencyRevaluationPreview(prisma, input);
    assert.deepEqual(preview.issues, []);
    assert.deepEqual(preview.lines.map(({ kind, carryingAmount, targetAmount }) => [kind, carryingAmount, targetAmount]), [
      ["PURCHASE", -6200000, -6300000], ["SALE", 3100000, 3125000], ["CASH", 6200000, 6250000],
    ]);
    const draft = await prisma.$transaction((tx) => writeCurrencyRevaluation(tx, input, "save", user.id));
    await assert.rejects(prisma.$transaction((tx) => writeCurrencyRevaluation(tx, { ...input, sellRate: 6310 }, "post", user.id, draft.id)), CurrencyRevaluationError);
    const posted = await prisma.$transaction((tx) => writeCurrencyRevaluation(tx, input, "post", user.id, draft.id));
    assert.equal(posted.journal?.status, "POSTED");
    assert.equal((await prisma.journalEntry.findUniqueOrThrow({ where: { currencyRevaluationId: posted.id } })).origin, "REVALUO_MONEDA_EXTRANJERA");
    assert.equal(Number((await prisma.fiscalVoucher.findUniqueOrThrow({ where: { id: purchase.id } })).exchangeRate), 6200);
    await assert.rejects(invoiceAccountingRate(prisma, purchase.id, 6200, input.date), CurrencyRevaluationError);
    if (process.env.SUMMA_TEST_BASE) {
      await prisma.session.create({ data: { token: tag, userId: user.id, expiresAt: new Date(Date.now() + 3600000) } });
      const headers = { cookie: `summa_session=${tag}` };
      const params = new URLSearchParams({ companyId, desde: "2026-10-01", hasta: "2026-10-31" });
      const list = await fetch(`${process.env.SUMMA_TEST_BASE}/api/currency-revaluations?companyId=${companyId}`, { headers });
      assert.equal(list.status, 200);
      assert.equal((await list.json()).records[0].journal.status, "POSTED");
      const response = await fetch(`${process.env.SUMMA_TEST_BASE}/api/financial-statements?${params}`, { headers });
      if (!response.ok) throw new Error(`Estado de flujo HTTP ${response.status}: ${await response.text()}`);
      const report = await response.json();
      assert.equal(report.cashFlow.find((row: { code: string }) => row.code === "35").current, 50000);
      assert.equal(report.cashChecks.current, 0);
      const excel = await fetch(`${process.env.SUMMA_TEST_BASE}/api/financial-statements?${params}&format=xlsx`, { headers });
      assert.equal(excel.status, 200);
      assert.ok((await excel.arrayBuffer()).byteLength > 1000);
    }

    const date = "2026-11-01";
    const resolvedPayment = await resolvePaymentApplications({
      companyId, partyId: party.id, currency: "USD", date, applications: [{ invoiceId: purchase.id, amount: 1000 }],
    });
    assert.ok("applications" in resolvedPayment);
    assert.equal(resolvedPayment.applications[0].invoiceRate, 6300);
    const payment = await prisma.fiscalVoucher.create({ data: {
      companyId, date: new Date(date), partyId: party.id, kind: "PURCHASE_PAYMENT", currency: "USD",
      total: 1000, exchangeRate: 6350,
      receiptApplications: { create: { invoiceId: purchase.id, amount: 1000, accountingRate: 6200 } },
    } });
    const payLines = buildPurchasePaymentJournalLines({
      partyId: party.id, foreign: true, gainAccountId: gain.id, lossAccountId: loss.id,
      debits: [{ accountId: supplier.id, amountGs: 1000 * resolvedPayment.applications[0].invoiceRate }],
      credits: [{ accountId: cash.id, amountGs: 6350000 }],
    });
    assert.ok("lines" in payLines);
    assert.equal(payLines.lines.find(({ accountId }) => accountId === loss.id)?.debit, 50000);
    const payArgs = { receipt: payment, lines: payLines.lines.map((line) => ({ ...line, partyId: line.partyId ?? null })), journalNumber: 20, userId: user.id };
    await assert.rejects(prisma.$transaction((tx) => postPaymentTx(tx, payArgs)), CurrencyRevaluationError);
    await prisma.receiptApplication.updateMany({ where: { receiptId: payment.id }, data: { accountingRate: 6300 } });
    await prisma.$transaction((tx) => postPaymentTx(tx, payArgs));

    const resolvedReceipt = await resolveReceiptApplications({
      companyId, partyId: party.id, currency: "USD", date, applications: [{ invoiceId: sale.id, amount: 200 }],
    });
    assert.ok("applications" in resolvedReceipt);
    assert.equal(resolvedReceipt.applications[0].invoiceRate, 6250);
    const receipt = await prisma.fiscalVoucher.create({ data: {
      companyId, date: new Date(date), partyId: party.id, kind: "SALE_RECEIPT", currency: "USD",
      total: 200, exchangeRate: 6270,
      receiptApplications: { create: { invoiceId: sale.id, amount: 200, accountingRate: 6250 } },
    } });
    const receiptLines = buildSaleReceiptJournalLines({
      partyId: party.id, foreign: true, gainAccountId: gain.id, lossAccountId: loss.id,
      debits: [{ accountId: cash.id, amountGs: 1254000 }],
      credits: [{ accountId: customer.id, amountGs: 1250000 }],
    });
    assert.ok("lines" in receiptLines);
    assert.equal(receiptLines.lines.find(({ accountId }) => accountId === gain.id)?.credit, 4000);
    await prisma.$transaction((tx) => postReceiptTx(tx, {
      receipt, lines: receiptLines.lines.map((line) => ({ ...line, partyId: line.partyId ?? null })), journalNumber: 21, userId: user.id,
    }));
    assert.equal(Number((await prisma.fiscalVoucher.findUniqueOrThrow({ where: { id: sale.id } })).balanceAmount), 300);
    const next = await currencyRevaluationPreview(prisma, { ...input, accounts: [], date: new Date("2026-11-30") });
    assert.deepEqual(next.lines.map(({ invoiceId, foreignBalance, carryingAmount }) => [invoiceId, foreignBalance, carryingAmount]), [
      [sale.id, 300, 1875000],
    ]);
    await assert.rejects(prisma.$transaction((tx) => changeCurrencyRevaluationStatus(tx, companyId, posted.id, "unpost")), CurrencyRevaluationError);
    console.log("Revalúo, pago por Gs. 50.000 de diferencia, cobro parcial y protección del período verificados.");
  } finally {
    await prisma.journalLine.deleteMany({ where: { journal: { companyId } } });
    await prisma.journalEntry.deleteMany({ where: { companyId } });
    await prisma.currencyRevaluation.deleteMany({ where: { companyId } });
    await prisma.company.delete({ where: { id: companyId } });
    await prisma.subscription.delete({ where: { id: subscription.id } });
    await prisma.plan.delete({ where: { id: plan.id } });
  }
}

main().finally(() => prisma.$disconnect());
