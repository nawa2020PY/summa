import { NextRequest, NextResponse } from "next/server";
import { getSessionUser, isSubscriber } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { companyPermissions, permittedCompanyIds, type AccessKey } from "@/lib/operator-access";
import { authorizedCompanyRequest } from "@/lib/permissions";

const documentAccess = [
  "compras", "ventas", "nc_compras", "nc_ventas", "cobros", "pagos", "ret_emitidas", "ret_recibidas",
] as const satisfies readonly AccessKey[];

const routeAccess: Record<string, AccessKey> = {
  accounts: "plan_cuentas", parties: "personas", "exchange-rates": "cotizaciones",
  "asset-groups": "grupos_bienes", "fixed-assets": "bienes_uso",
  "revaluation-coefficients": "coeficientes_revaluo", stamps: "timbrados", journals: "asientos",
  purchases: "compras", sales: "ventas", "purchase-credit-notes": "nc_compras", "sale-credit-notes": "nc_ventas",
  "purchase-payments": "pagos", "sale-receipts": "cobros", "issued-withholdings": "ret_emitidas",
  "received-withholdings": "ret_recibidas", "asset-revaluations": "revaluo_depreciacion",
  "currency-revaluations": "revaluo_moneda", "accounting-periods": "cierre_mensual",
  "fiscal-year-closings": "cierre_fiscal", rutinas: "marangatu",
  "financial-statements": "estados_financieros", "inventory-stock": "estados_financieros",
  "chart-report": "informe_plan_cuentas",
  "fixed-asset-report": "informe_bienes_uso",
  "used-stamps-report": "informe_timbrados_utilizados",
  "stamp-expiry-report": "informe_vencimientos_timbrados",
  "rg55-report": "informe_rg55",
};

const readReferenceAccess: Record<string, readonly AccessKey[]> = {
  accounts: [...documentAccess, "asientos", "bienes_uso", "grupos_bienes", "personas", "iva_compras", "iva_ventas"],
  parties: [...documentAccess, "asientos", "bienes_uso", "marangatu", "iva_compras", "iva_ventas"],
  "asset-groups": ["bienes_uso", "revaluo_depreciacion"],
  "fixed-assets": ["revaluo_depreciacion"],
  "revaluation-coefficients": ["revaluo_depreciacion"],
};

const recordTables: Record<string, string> = {
  accounts: "Account", parties: "Party", "exchange-rates": "ExchangeRatePeriod",
  "asset-groups": "AssetGroup", "fixed-assets": "FixedAsset", "revaluation-coefficients": "RevaluationCoefficient",
  stamps: "Stamp", journals: "JournalEntry", "asset-revaluations": "AssetRevaluation",
  purchases: "FiscalVoucher", sales: "FiscalVoucher", "purchase-credit-notes": "FiscalVoucher",
  "sale-credit-notes": "FiscalVoucher", "purchase-payments": "FiscalVoucher", "sale-receipts": "FiscalVoucher",
  "issued-withholdings": "FiscalVoucher", "received-withholdings": "FiscalVoucher",
};

function requiredPermissions(request: NextRequest, resource: string, section: string, kind: unknown): readonly AccessKey[] {
  if (resource === "withholding-report") {
    return [request.nextUrl.searchParams.get("tipo") === "emitidas" ? "informe_ret_emitidas" : "informe_ret_recibidas"];
  }
  if (resource === "receipt-report") {
    return [request.nextUrl.searchParams.get("tipo") === "pagos" ? "informe_pagos" : "informe_cobros"];
  }
  if (resource === "open-invoices") {
    return [request.nextUrl.searchParams.get("tipo") === "pagar" ? "cuentas_pagar" : "cuentas_cobrar"];
  }
  if (resource === "accounting-books") {
    return [request.nextUrl.searchParams.get("libro") === "mayor" ? "mayor" : "diario"];
  }
  if (resource === "vat-book") {
    return [(section || request.nextUrl.searchParams.get("section")) === "ventas" ? "iva_ventas" : "iva_compras"];
  }
  if (resource === "vouchers") {
    switch (kind) {
      case "PURCHASE": return ["compras"];
      case "SALE": return ["ventas"];
      case "PURCHASE_CREDIT_NOTE": return ["nc_compras"];
      case "SALE_CREDIT_NOTE": return ["nc_ventas"];
      default: return [];
    }
  }
  if (resource === "receipt-books") {
    return [(kind ?? request.nextUrl.searchParams.get("kind")) === "PAGOS" ? "pagos" : "cobros"];
  }
  if (resource === "stamps" && request.method === "GET" && !section) {
    const query = request.nextUrl.searchParams;
    if (query.get("forSale") === "1") return ["timbrados", "ventas"];
    if (query.get("forSaleCreditNote") === "1") return ["timbrados", "nc_ventas"];
    if (query.get("forWithholding") === "1") return ["timbrados", "ret_emitidas", "ret_recibidas"];
  }
  if (resource === "exchange-rates" && section === "lookup") {
    return ["cotizaciones", ...documentAccess, "revaluo_moneda"];
  }
  if (request.nextUrl.pathname === "/api/rutinas/marangatu/exportar") return ["marangatu_export"];
  const permission = routeAccess[resource];
  if (!permission) return [];
  return request.method === "GET" && request.nextUrl.searchParams.get("reference") === "1"
    ? [permission, ...(readReferenceAccess[resource] ?? [])] : [permission];
}

export function withCompanyAccess<Args extends unknown[], Result>(
  handler: (request: NextRequest, ...args: Args) => Promise<Result>,
) {
  return async (request: NextRequest, ...args: Args) => {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "No autenticado." }, { status: 401 });
    if (isSubscriber(user)) return handler(request, ...args);

    const [, resource, section = "", nested = ""] = request.nextUrl.pathname.split("/").filter(Boolean);
    const params = await (args[0] as { params?: Promise<{ id?: string }> } | undefined)?.params;
    const id = params?.id;
    const read = request.method === "GET";
    const body = !read && request.method !== "DELETE" && request.headers.get("content-type")?.includes("application/json")
      ? await request.clone().json().catch(() => null) : null;
    const companyIds = new Set<string>();
    for (const queryCompany of request.nextUrl.searchParams.getAll("companyId")) {
      if (queryCompany) companyIds.add(queryCompany);
    }
    if (typeof body?.companyId === "string" && body.companyId) companyIds.add(body.companyId);

    if (id && resource === "companies") companyIds.add(id);
    const table = id ? recordTables[resource] : undefined;
    if (id && table) {
      // Table names are fixed above. Identifiers from the request are bound as parameters.
      const [record] = await prisma.$queryRawUnsafe<{ companyId: string }[]>(
        `SELECT "companyId" FROM "${table}" WHERE id = $1`, id,
      );
      if (!record) return NextResponse.json({ error: "Registro no encontrado." }, { status: 404 });
      companyIds.add(record.companyId);
    }
    if (!companyIds.size && resource === "rutinas" && section === "marangatu" && nested === "parse") {
      const active = request.cookies.get("summa_company")?.value;
      if (active) companyIds.add(active);
    }
    const forbidden = () => NextResponse.json({ error: "Sin acceso a esta opción en la empresa solicitada." }, { status: 403 });
    if (companyIds.size !== 1) return forbidden();
    const [companyId] = companyIds;
    const assigned = permittedCompanyIds(user);
    if (assigned && !assigned.includes(companyId)) return forbidden();
    const company = await prisma.company.findFirst({
      where: { id: companyId, subscriptionId: user.subscriptionId, active: true }, select: { id: true },
    });
    if (!company) return forbidden();

    const required = requiredPermissions(request, resource, section, body?.kind);
    const permissions = companyPermissions(user, companyId);
    // The company card supplies reference data to the forms of the assigned company.
    const allowed = resource === "companies" && read || required.some((key) => permissions.includes(key));
    if (!allowed) return forbidden();
    return authorizedCompanyRequest.run(true, () => handler(request, ...args));
  };
}
