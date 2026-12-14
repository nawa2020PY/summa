import { NextResponse } from "next/server";

export function closedAccountingPeriodMessage(error: unknown) {
  if (!(error instanceof Error)) return null;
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
