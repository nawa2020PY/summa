import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import {
  STAMP_GENERATION_MEDIA,
  findDocumentType,
  parseDateOnly,
  validateStampInput,
} from "@/lib/stamps";

async function loadOwned(id: string, subscriptionId: string) {
  return prisma.stamp.findFirst({
    where: { id, company: { subscriptionId, active: true } },
  });
}

function serializeStamp(row: NonNullable<Awaited<ReturnType<typeof loadOwned>>>) {
  return {
    ...row,
    validFrom: row.validFrom.toISOString().slice(0, 10),
    authorizationDate: row.authorizationDate
      ? row.authorizationDate.toISOString().slice(0, 10)
      : null,
  };
}

const mediaCodes = STAMP_GENERATION_MEDIA.map((m) => m.code) as [
  string,
  ...string[],
];

const updateSchema = z.object({
  number: z.string().min(1).optional(),
  generationMedium: z.enum(mediaCodes).optional(),
  documentTypeCode: z.string().min(1).optional(),
  establishmentNumber: z.string().min(1).optional(),
  expeditionPointCode: z.string().min(1).optional(),
  validFrom: z.string().min(1).optional(),
  initialNumber: z.number().int().positive().optional(),
  authorizationDate: z.string().nullable().optional(),
  authorizationNumber: z.string().nullable().optional(),
  controlsCorrelativity: z.boolean().optional(),
  forInvoicing: z.boolean().optional(),
  decommissioned: z.boolean().optional(),
  economicActivities: z.string().nullable().optional(),
});

export async function GET(
  _request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "timbrados")) {
    return NextResponse.json({ error: "Sin permiso de timbrados" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const stamp = await loadOwned(id, user.subscriptionId);
  if (!stamp) return NextResponse.json({ error: "Timbrado no encontrado" }, { status: 404 });
  return NextResponse.json({ stamp: serializeStamp(stamp) });
}

export async function PATCH(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "timbrados")) {
    return NextResponse.json({ error: "Sin permiso de timbrados" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Timbrado no encontrado" }, { status: 404 });

  const body = updateSchema.safeParse(await request.json());
  if (!body.success) return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });

  const generationMedium = body.data.generationMedium ?? existing.generationMedium;
  const documentTypeCode = (
    body.data.documentTypeCode ?? existing.documentTypeCode
  ).trim();

  const input = {
    number: (body.data.number ?? existing.number).trim(),
    generationMedium,
    documentTypeCode,
    establishmentNumber: (
      body.data.establishmentNumber ?? existing.establishmentNumber
    )
      .trim()
      .padStart(3, "0")
      .slice(-3),
    expeditionPointCode: (
      body.data.expeditionPointCode ?? existing.expeditionPointCode
    )
      .trim()
      .padStart(3, "0")
      .slice(-3),
    validFrom:
      body.data.validFrom ?? existing.validFrom.toISOString().slice(0, 10),
    initialNumber: body.data.initialNumber ?? existing.initialNumber,
    authorizationDate:
      body.data.authorizationDate !== undefined
        ? body.data.authorizationDate
        : existing.authorizationDate
          ? existing.authorizationDate.toISOString().slice(0, 10)
          : null,
    authorizationNumber:
      body.data.authorizationNumber !== undefined
        ? body.data.authorizationNumber?.trim() || null
        : existing.authorizationNumber,
    controlsCorrelativity:
      body.data.controlsCorrelativity ?? existing.controlsCorrelativity,
    forInvoicing: body.data.forInvoicing ?? existing.forInvoicing,
    decommissioned: body.data.decommissioned ?? existing.decommissioned,
    economicActivities:
      body.data.economicActivities !== undefined
        ? body.data.economicActivities?.trim() || null
        : existing.economicActivities,
  };

  const validationError = validateStampInput(input);
  if (validationError) {
    return NextResponse.json({ error: validationError }, { status: 400 });
  }

  const doc = findDocumentType(input.generationMedium, input.documentTypeCode)!;

  const keyChanged =
    input.number !== existing.number ||
    input.documentTypeCode !== existing.documentTypeCode ||
    input.establishmentNumber !== existing.establishmentNumber ||
    input.expeditionPointCode !== existing.expeditionPointCode;

  if (keyChanged) {
    const clash = await prisma.stamp.findUnique({
      where: {
        companyId_number_documentTypeCode_establishmentNumber_expeditionPointCode:
          {
            companyId: existing.companyId,
            number: input.number,
            documentTypeCode: input.documentTypeCode,
            establishmentNumber: input.establishmentNumber,
            expeditionPointCode: input.expeditionPointCode,
          },
      },
    });
    if (clash && clash.id !== id) {
      return NextResponse.json(
        {
          error:
            "Ya existe un timbrado con ese número, tipo de documento, establecimiento y punto.",
        },
        { status: 409 },
      );
    }
  }

  const stamp = await prisma.stamp.update({
    where: { id },
    data: {
      number: input.number,
      generationMedium: input.generationMedium,
      documentTypeCode: doc.code,
      documentTypeLabel: doc.label,
      sifenCode: doc.sifenCode ?? null,
      establishmentNumber: input.establishmentNumber,
      expeditionPointCode: input.expeditionPointCode,
      validFrom: parseDateOnly(input.validFrom)!,
      initialNumber: input.initialNumber,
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

export async function DELETE(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  if (!hasPermission(user, "timbrados")) {
    return NextResponse.json({ error: "Sin permiso de timbrados" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const existing = await loadOwned(id, user.subscriptionId);
  if (!existing) return NextResponse.json({ error: "Timbrado no encontrado" }, { status: 404 });

  await prisma.stamp.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
