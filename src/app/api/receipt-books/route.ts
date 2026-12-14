import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { ensureDefaultReceiptBook } from "@/lib/sale-receipt-server";

const createSchema = z.object({
  companyId: z.string().min(1),
  kind: z.enum(["COBROS", "PAGOS"]).default("COBROS"),
  name: z.string().trim().min(1),
  establishment: z.string().trim().min(1).max(3).default("001"),
  expeditionPoint: z.string().trim().min(1).max(3).default("001"),
  nextNumber: z.number().int().positive().default(1),
});

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

function serialize(b: {
  id: string;
  kind: string;
  name: string;
  establishment: string;
  expeditionPoint: string;
  nextNumber: number;
}) {
  return {
    id: b.id,
    kind: b.kind,
    name: b.name,
    establishment: b.establishment.padStart(3, "0"),
    expeditionPoint: b.expeditionPoint.padStart(3, "0"),
    nextNumber: b.nextNumber,
  };
}

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });
  const kind = request.nextUrl.searchParams.get("kind") === "PAGOS" ? "PAGOS" : "COBROS";
  await ensureDefaultReceiptBook(companyId, kind);
  const books = await prisma.receiptBook.findMany({
    where: { companyId, kind, active: true },
    orderBy: { name: "asc" },
  });
  return NextResponse.json({ books: books.map(serialize) });
}

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
  }
  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });
  const clash = await prisma.receiptBook.findFirst({
    where: { companyId: company.id, kind: body.data.kind, name: body.data.name },
  });
  if (clash) {
    return NextResponse.json({ error: "Ya existe un talonario con ese nombre." }, { status: 409 });
  }
  const book = await prisma.receiptBook.create({
    data: {
      companyId: company.id,
      kind: body.data.kind,
      name: body.data.name,
      establishment: body.data.establishment.padStart(3, "0"),
      expeditionPoint: body.data.expeditionPoint.padStart(3, "0"),
      nextNumber: body.data.nextNumber,
    },
  });
  return NextResponse.json({ book: serialize(book) });
}

export const GET = withCompanyAccess(handleGet);
export const POST = withCompanyAccess(handlePost);
