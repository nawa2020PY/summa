import { NextResponse } from "next/server";

export function closedAccountingPeriodMessage(error: unknown) {
  if (!(error instanceof Error)) return null;
  if (error.message.includes("SUMMA_FISCAL_JOURNAL_LOCKED")) {
    return "Este asiento pertenece a un cierre de ejercicio contabilizado.";
  }
  if (error.message.includes("SUMMA_FISCAL_PERIOD_LOCKED")) {
    return "El ejercicio fiscal ya está contabilizado. Sus períodos permanecen cerrados.";
  }
  const match = /SUMMA_PERIOD_CLOSED:(\d{2}\/\d{4})/.exec(error.message);
  return match ? `El período contable ${match[1]} está cerrado.` : null;
}

export function withAccountingPeriodError<Args extends unknown[], Result extends Response | undefined>(
  handler: (...args: Args) => Promise<Result>,
) {
  return async (...args: Args) => {
    try {
      return await handler(...args);
    } catch (error) {
      const message = closedAccountingPeriodMessage(error);
      if (!message) throw error;
      return NextResponse.json({ error: message }, { status: 409 });
    }
  };
}
