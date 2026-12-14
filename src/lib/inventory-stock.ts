export const inventoryStockHeaders = ["Código", "Descripción", "Unidad", "Cantidad", "Costo unitario Gs."] as const;

export type InventoryStockRow = {
  code: string;
  description: string;
  unit: string;
  quantity: number;
  unitCost: number;
  amount: number;
};

export type InventoryStockFile = {
  id: string;
  filename: string;
  rows: InventoryStockRow[];
};

export const merchandiseBranches = ["01.01.04.01", "01.01.04.02"] as const;

export function isMerchandiseAccount(code: string) {
  return merchandiseBranches.some((branch) => code === branch || code.startsWith(`${branch}.`));
}

export function reconcileInventoryStock(stock: InventoryStockFile, trial: { code: string; closing: number }[]) {
  const reported = stock.rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0);
  const accounting = trial.reduce((sum, row) => sum + (isMerchandiseAccount(row.code) ? Math.round(row.closing * 100) : 0), 0);
  return { reported: reported / 100, accounting: accounting / 100, difference: (reported - accounting) / 100 };
}

export function inventoryStockTotals(stock: InventoryStockFile, trial: { code: string; closing: number }[]) {
  const totals = reconcileInventoryStock(stock, trial);
  return [
    { label: "Total de la planilla", value: totals.reported },
    { label: "Saldo contable de Mercaderías (01.01.04.01 y 01.01.04.02)", value: totals.accounting },
    { label: "Diferencia · planilla menos contabilidad", value: totals.difference },
  ];
}
