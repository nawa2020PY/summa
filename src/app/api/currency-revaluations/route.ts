import { withCompanyAccess } from "@/lib/company-route-access";
import { withAccountingPeriodError } from "@/lib/accounting-period-errors";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { parseIsoDate } from "@/lib/exchange-rate-lookup";
import {
  CurrencyRevaluationError, changeCurrencyRevaluationStatus, currencyRevaluationPreview,
  loadCurrencyRevaluations, serializeCurrencyRevaluation, writeCurrencyRevaluation,
} from "@/lib/currency-revaluation-server";

const identity = z.object({ companyId: z.string().min(1), id: z.string().min(1).optional() });
const inputs = identity.extend({
  action: z.enum(["preview", "save", "post"]),
  date: z.string().refine((date) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Boolean(parseIsoDate(date))),
  currency: z.string().regex(/^[A-Z]{3}$/).refine((currency) => currency !== "PYG"),
  buyRate: z.number().positive().max(1e8),
  sellRate: z.number().positive().max(1e8),
  accounts: z.array(z.object({
    accountId: z.string().min(1), partyId: z.string().min(1).nullable().optional(),
    reference: z.string().trim().min(1).max(200),
    foreignBalance: z.number().min(-1e11).max(1e11),
  })).max(500),
});
const mutation = z.union([inputs, identity.extend({
  id: z.string().min(1), action: z.enum(["delete", "unpost", "void"]),
})]);

async function authorize(companyId: string) {
  const user = await getSessionUser();
  if (!user) return { error: NextResponse.json({ error: "No autenticado." }, { status: 401 }) };
  if (!hasPermission(user, "asientos")) return { error: NextResponse.json({ error: "Sin permiso de asientos." }, { status: 403 }) };
  const company = await prisma.company.findFirst({
    where: { id: companyId, subscriptionId: user.subscriptionId, active: true }, select: { id: true },
  });
  if (!company) return { error: NextResponse.json({ error: "Empresa no encontrada." }, { status: 404 }) };
  return { user };
}

async function handleGet(request: NextRequest) {
  const companyId = request.nextUrl.searchParams.get("companyId") ?? "";
  const auth = await authorize(companyId);
  if ("error" in auth) return auth.error;
  const [rows, accounts, parties] = await Promise.all([
    loadCurrencyRevaluations(companyId),
    prisma.account.findMany({
      where: { companyId, active: true, type: "IMPUTABLE", revalueBalance: true, originCurrency: { not: null } },
      select: { id: true, code: true, name: true, originCurrency: true, requiresAuxiliary: true }, orderBy: { code: "asc" },
    }),
    prisma.party.findMany({ where: { companyId, active: true },
      select: { id: true, name: true, document: true }, orderBy: { name: "asc" } }),
  ]);
  return NextResponse.json({ records: rows.map(serializeCurrencyRevaluation), accounts, parties });
}

async function post(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const parsed = mutation.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Revisá la fecha, moneda, tasas y saldos respaldados." }, { status: 400 });
  const data = parsed.data;
  const auth = await authorize(data.companyId);
  if ("error" in auth) return auth.error;
  try {
    if (!("date" in data)) {
      await prisma.$transaction((tx) => changeCurrencyRevaluationStatus(tx, data.companyId, data.id, data.action));
      return NextResponse.json({ ok: true });
    }
    const input = { ...data, date: new Date(data.date) };
    if (data.action === "preview") {
      const result = await prisma.$transaction((tx) => currencyRevaluationPreview(tx, input), {
        isolationLevel: "RepeatableRead",
      });
      return NextResponse.json({ lines: result.details, issues: result.issues });
    }
    const row = await prisma.$transaction((tx) =>
      writeCurrencyRevaluation(tx, input, data.action as "save" | "post", auth.user.id, data.id), { timeout: 20000 });
    return NextResponse.json({ record: serializeCurrencyRevaluation(row) });
  } catch (error) {
    if (error instanceof CurrencyRevaluationError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "Ya existe un registro para esa moneda y fecha." }, { status: 409 });
    }
    throw error;
  }
}

export const POST = withCompanyAccess(withAccountingPeriodError(post));

export const GET = withCompanyAccess(handleGet);
