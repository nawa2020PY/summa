export const equityTitle = "ESTADO DE CAMBIOS DEL PATRIMONIO NETO";
export const equityColumns = [
  "Capital integrado", "Reserva legal", "Reserva de revalúo", "Otras reservas",
  "Resultados acumulados", "Resultado del ejercicio", "Patrimonio neto",
] as const;

export type EquityTransfers = { dividends: number; accumulated: number };

const codes = ["03.01", "03.02.01", "03.02.02", "03.02.03", "03.03.01", "03.03.02"];

export function equityPeriod(
  opening: Map<string, number>,
  closing: Map<string, number>,
  transfers: EquityTransfers,
) {
  const start = codes.map((code) => opening.get(code) ?? 0);
  const end = codes.map((code) => closing.get(code) ?? 0);
  const change = end.map((value, index) => value - start[index]);
  const dividends = Math.round(transfers.dividends * 100);
  const accumulated = Math.round(transfers.accumulated * 100);
  const income = closing.get("20") ?? 0;
  const row = (code: string, name: string, cells: number[]) => ({
    code, name, values: [...cells, cells.reduce((sum, value) => sum + value, 0)].map((value) => value / 100),
  });
  return [
    row("opening", "SALDO AL INICIO DEL EJERCICIO", start),
    row("capital", "INTEGRACIÓN Y OTROS MOVIMIENTOS DE CAPITAL", [change[0], 0, 0, 0, 0, 0]),
    row("dividends", "TRANSFERENCIA A DIVIDENDOS A PAGAR", [0, 0, 0, 0, -dividends, 0]),
    row("transfer", "TRANSFERENCIA A RESULTADOS ACUMULADOS", [0, 0, 0, 0, accumulated, -accumulated]),
    row("adjustments", "OTROS MOVIMIENTOS DE RESULTADOS", [
      0, 0, 0, 0, change[4] + dividends - accumulated, change[5] + accumulated - income,
    ]),
    row("legal", "RESERVA LEGAL", [0, change[1], 0, 0, 0, 0]),
    row("revaluation", "RESERVA DE REVALÚO", [0, 0, change[2], 0, 0, 0]),
    row("other", "OTRAS RESERVAS", [0, 0, 0, change[3], 0, 0]),
    row("income", "RESULTADO DEL EJERCICIO", [0, 0, 0, 0, 0, income]),
    row("closing", "SALDO AL CIERRE DEL EJERCICIO", end),
    {
      code: "check", name: "DIFERENCIA CON BALANCE GENERAL",
      values: [0, 0, 0, 0, 0, 0, (end.reduce((sum, value) => sum + value, 0) - (closing.get("03") ?? 0)) / 100],
    },
  ];
}
