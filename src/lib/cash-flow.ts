import template from "../../data/flujo-efectivo-49-14.json";

export const cashFlowLayout = template;
export type CashExchange = {
  gain: number; loss: number; invalid: number;
  nonCash?: { gain: number; loss: number; accounts: { code: string; adjustment: number }[] };
};

type Balances = {
  open: Map<string, number>;
  close: Map<string, number>;
  result: Map<string, number>;
  exchange?: CashExchange;
};

export function calculateCashFlow(balances: Balances) {
  const aux = new Map<number, number>();
  const flow = new Map<number, number>();
  const value = (ref: string) => {
    const [source, key] = ref.split(":");
    if (source === "aux" || source === "flow") {
      const values = source === "aux" ? aux : flow;
      const number = Number(key);
      if (!values.has(number)) {
        const row = template[source].find((item) => item.row === number);
        if (!row) throw new Error(`Fila de flujo inválida: ${ref}`);
        values.set(number, row.terms.reduce((sum, term) =>
          term.startsWith("-") ? sum - value(term.slice(1)) : sum + value(term), 0));
      }
      return values.get(number)!;
    }
    if (source === "open" || source === "close" || source === "result") return balances[source].get(key) ?? 0;
    if (source === "exchange" && (key === "gain" || key === "loss")) return balances.exchange?.[key] ?? 0;
    throw new Error(`Referencia de flujo inválida: ${ref}`);
  };
  for (const section of ["aux", "flow"] as const) {
    for (const row of template[section]) value(`${section}:${row.row}`);
  }
  return {
    aux, flow,
    opening: balances.open.get("01.01.01") ?? 0,
    difference: (flow.get(38) ?? 0) - (balances.close.get("01.01.01") ?? 0),
    openingByCode: Object.fromEntries(balances.open),
  };
}
