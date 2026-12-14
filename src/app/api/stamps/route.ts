import { withCompanyAccess } from "@/lib/company-route-access";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import {
  STAMP_GENERATION_MEDIA,
  findDocumentType,
  isElectronicMedium,
  parseDateOnly,
  validateStampInput,
} from "@/lib/stamps";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

function serializeStamp(row: {
  id: string;
  companyId: string;
  number: string;
  generationMedium: string;
  documentTypeCode: string;
  documentTypeLabel: string;
  sifenCode: string | null;
  establishmentNumber: string;
  expeditionPointCode: string;
  validFrom: Date;
  validTo: Date | null;
  initialNumber: number;
  finalNumber: number | null;
  authorizationDate: Date | null;
  authorizationNumber: string | null;
  controlsCorrelativity: boolean;
  forInvoicing: boolean;
  decommissioned: boolean;
  economicActivities: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...row,
    validFrom: row.validFrom.toISOString().slice(0, 10),
    validTo: row.validTo ? row.validTo.toISOString().slice(0, 10) : null,
    authorizationDate: row.authorizationDate
      ? row.authorizationDate.toISOString().slice(0, 10)
      : null,
  };
}

const mediaCodes = STAMP_GENERATION_MEDIA.map((m) => m.code) as [
  string,
  ...string[],
];

const createSchema = z.object({
  companyId: z.string().min(1),
  number: z.string().min(1),
  generationMedium: z.enum(mediaCodes),
  documentTypeCode: z.string().min(1),
  establishmentNumber: z.string().min(1),
  expeditionPointCode: z.string().min(1),
  validFrom: z.string().min(1),
  validTo: z.string().nullable().optional(),
  initialNumber: z.number().int().positive(),
  finalNumber: z.number().int().positive().nullable().optional(),
  authorizationDate: z.string().nullable().optional(),
  authorizationNumber: z.string().nullable().optional(),
  controlsCorrelativity: z.boolean().optional(),
  forInvoicing: z.boolean().optional(),
  decommissioned: z.boolean().optional(),
  economicActivities: z.string().nullable().optional(),
});

async function handleGet(request: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  const forSaleCreditNote =
    request.nextUrl.searchParams.get("forSaleCreditNote") === "1";
  const forWithholding =
    request.nextUrl.searchParams.get("forWithholding") === "1";
  const forSale =
    request.nextUrl.searchParams.get("forSale") === "1" ||
    forSaleCreditNote ||
    forWithholding;
  if (forSale) {
    if (
      !hasPermission(user, "libros_iva") &&
      !hasPermission(user, "timbrados")
    ) {
      return NextResponse.json({ error: "Sin permiso de ventas" }, { status: 403 });
    }
  } else if (!hasPermission(user, "timbrados")) {
    return NextResponse.json({ error: "Sin permiso de timbrados" }, { status: 403 });
  }
  const companyId = request.nextUrl.searchParams.get("companyId");
  if (!companyId) return NextResponse.json({ error: "companyId requerido" }, { status: 400 });
  const company = await companyOfUser(companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const stamps = await prisma.stamp.findMany({
    where: forWithholding
      ? {
          companyId,
          decommissioned: false,
          documentTypeCode: { in: ["8", "16", "24"] },
        }
      : forSale
        ? {
            companyId,
            decommissioned: false,
            ...(forSaleCreditNote ? {} : { forInvoicing: true }),
            documentTypeCode: {
              in: forSaleCreditNote ? ["6", "5020"] : ["1", "15", "60"],
            },
          }
        : { companyId },
    orderBy: [{ decommissioned: "asc" }, { number: "desc" }, { documentTypeCode: "asc" }],
  });

  return NextResponse.json({ stamps: stamps.map(serializeStamp) });
}

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "timbrados")) {
    return NextResponse.json({ error: "Sin permiso de timbrados" }, { status: 403 });
  }

  const body = createSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const electronic = isElectronicMedium(body.data.generationMedium);
  const input = {
    number: body.data.number.trim(),
    generationMedium: body.data.generationMedium,
    documentTypeCode: body.data.documentTypeCode.trim(),
    establishmentNumber: body.data.establishmentNumber.trim().padStart(3, "0").slice(-3),
    expeditionPointCode: body.data.expeditionPointCode.trim().padStart(3, "0").slice(-3),
    validFrom: body.data.validFrom,
    validTo: body.data.validTo || null,
    initialNumber: body.data.initialNumber,
    finalNumber: body.data.finalNumber ?? null,
    authorizationDate: body.data.authorizationDate || null,
    authorizationNumber: body.data.authorizationNumber?.trim() || null,
    controlsCorrelativity: body.data.controlsCorrelativity ?? true,
    forInvoicing: body.data.forInvoicing ?? true,
    decommissioned: body.data.decommissioned ?? false,
    economicActivities: body.data.economicActivities?.trim() || null,
  };

  const validationError = validateStampInput(input);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  // Electrónico: forzar null aunque el cliente omita los campos.
  if (electronic) {
    input.validTo = null;
    input.finalNumber = null;
  }

  const doc = findDocumentType(input.generationMedium, input.documentTypeCode)!;

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });

  const exists = await prisma.stamp.findUnique({
    where: {
      companyId_number_documentTypeCode_establishmentNumber_expeditionPointCode: {
        companyId: company.id,
        number: input.number,
        documentTypeCode: input.documentTypeCode,
        establishmentNumber: input.establishmentNumber,
        expeditionPointCode: input.expeditionPointCode,
      },
    },
  });
  if (exists) {
    return NextResponse.json(
      {
        error:
          "Ya existe un timbrado con ese número, tipo de documento, establecimiento y punto.",
      },
      { status: 409 },
    );
  }

  const stamp = await prisma.stamp.create({
    data: {
      companyId: company.id,
      number: input.number,
      generationMedium: input.generationMedium,
      documentTypeCode: doc.code,
      documentTypeLabel: doc.label,
      sifenCode: doc.sifenCode ?? null,
      establishmentNumber: input.establishmentNumber,
      expeditionPointCode: input.expeditionPointCode,
      validFrom: parseDateOnly(input.validFrom)!,
      validTo: parseDateOnly(input.validTo),
      initialNumber: input.initialNumber,
      finalNumber: input.finalNumber,
      authorizationDate: parseDateOnly(input.authorizationDate),
      authorizationNumber: input.authorizationNumber,
      controlsCorrelativity: input.controlsCorrelativity,
      forInvoicing: input.forInvoicing,
      decommissioned: input.decommissioned,
      economicActivities: input.economicActivities,
    },
  });

  return NextResponse.json({ stamp: serializeStamp(stamp) });
}

export const GET = withCompanyAccess(handleGet);
export const POST = withCompanyAccess(handlePost);
