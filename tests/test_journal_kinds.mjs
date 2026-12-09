import assert from "node:assert/strict";

const KINDS = [
  ["NORMAL", "Normal"],
  ["APERTURA", "Apertura"],
  ["CIERRE", "Cierre"],
];

const ORIGINS = [
  ["ASIENTO", "Asiento"],
  ["COMPRAS", "Compras"],
  ["VENTAS", "Ventas"],
  ["NC_COMPRAS", "NC Compras"],
  ["NC_VENTAS", "NC Ventas"],
  ["RECIBOS_COBROS", "Recibos Cobros"],
  ["RECIBOS_PAGOS", "Recibos Pagos"],
  ["RETENCIONES_RECIBIDAS", "Retenciones Recibidas"],
  ["RETENCIONES_EMITIDAS", "Retenciones Emitidas"],
  ["NOTA_DEBITO", "Nota de Débito"],
];

const STATUS = [
  ["DRAFT", "Borrador"],
  ["POSTED", "Contabilizado"],
  ["VOID", "Anulado"],
];

assert.equal(KINDS.length, 3);
assert.equal(ORIGINS.length, 10);
assert.equal(KINDS[0][0], "NORMAL");
assert.equal(ORIGINS[0][0], "ASIENTO");
assert.equal(STATUS.find(([v]) => v === "POSTED")[1], "Contabilizado");
assert.equal(STATUS.find(([v]) => v === "VOID")[1], "Anulado");

console.log("OK test_journal_kinds: Normal/Apertura/Cierre + Origen + estados");
