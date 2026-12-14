import { withCompanyAccess } from "@/lib/company-route-access";
import { closedAccountingPeriodMessage } from "@/lib/accounting-period-errors";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { guardMutation } from "@/lib/security";
import { normalizeRuc } from "@/lib/ruc";
import { validateJournalLines } from "@/lib/journals";
import {
  PURCHASE_MERCHANDISE_TEMPLATES,
  PURCHASE_SERVICE_TEMPLATES,
  presetsForMode,
  presetLinesForCreate,
  partyPurchasePresetsFromCompanyLines,
  resolvePresetTemplates,
  inferPurchaseFamilyFromAccountCode,
  type PartyPresetRoleValue,
  type PurchaseJournalFamily,
} from "@/lib/party-presets";
import {
  buildPurchaseJournalLines,
  derivePurchaseAmounts,
  normalizeCdc,
  normalizeInvoiceNumber,
  purchaseMode,
  purchaseTotal,
  validateCdc,
  validatePurchaseInput,
} from "@/lib/purchases";
import {
  isDateInPeriod,
  journalFamilyLabel,
  purchaseDuplicateKey,
  stampTypeFromMarangatuOrigin,
  type MarangatuOrigin,
} from "@/lib/marangatu-compras";
import { roundPyg } from "@/lib/money";
import { refreshInvoiceBalance } from "@/lib/invoice-balance";
import {
  attachAccountsToProposed,
  normalizeProposedJournal,
} from "@/lib/voucher-journal";

async function companyOfUser(companyId: string, subscriptionId: string) {
  return prisma.company.findFirst({
    where: { id: companyId, subscriptionId, active: true },
  });
}

const rowSchema = z.object({
  rowNumber: z.number().int().positive(),
  supplierDocument: z.string().min(1),
  supplierName: z.string().min(1),
  date: z.string().min(1),
  timbrado: z.string().min(1),
  number: z.string().min(1),
  cdc: z.string().nullable().optional(),
  base10Inclusive: z.number().nonnegative(),
  base5Inclusive: z.number().nonnegative(),
  exempt: z.number().nonnegative(),
  cash: z.boolean(),
  /** Columna AC: MERCADERIA (vacío) o GASTO (S). */
  journalFamily: z.enum(["MERCADERIA", "GASTO"]).default("MERCADERIA"),
  /** Columna AB: ELECTRONICO / MANUAL. */
  origin: z
    .enum(["ELECTRONICO", "MANUAL", "DESCONOCIDO"])
    .default("DESCONOCIDO"),
});

const bodySchema = z.object({
  companyId: z.string().min(1),
  periodFrom: z.string().min(1),
  periodTo: z.string().min(1),
  /** Borrador (default) o Contabilizado al importar. */
  processAs: z.enum(["DRAFT", "POSTED"]).default("DRAFT"),
  rows: z.array(rowSchema).min(1),
});

function templatesForFamily(family: PurchaseJournalFamily) {
  return family === "GASTO"
    ? PURCHASE_SERVICE_TEMPLATES
    : PURCHASE_MERCHANDISE_TEMPLATES;
}

async function resolvePresetsForParty(
  partyId: string,
  companyId: string,
  cash: boolean,
  journalFamily: PurchaseJournalFamily,
) {
  const mode = purchaseMode(cash);
  const saved = await prisma.partyPresetLine.findMany({
    where: { partyId, mode },
    include: {
      account: {
        select: { id: true, code: true, name: true, requiresAuxiliary: true },
      },
    },
    orderBy: { sortOrder: "asc" },
  });
  if (saved.length) {
    const sample = saved.find(
      (l) =>
        l.role === "GRAVADAS_10" ||
        l.role === "GRAVADAS_5" ||
        l.role === "EXENTAS",
    );
    const inferred = inferPurchaseFamilyFromAccountCode(sample?.account?.code);
    if (inferred === journalFamily) {
      return saved.map((l) => ({
        role: l.role as PartyPresetRoleValue,
        accountId: l.accountId,
        account: l.account,
        sortOrder: l.sortOrder,
      }));
    }
  }
  const accounts = await prisma.account.findMany({
    where: { companyId, active: true },
    select: { id: true, code: true, name: true, requiresAuxiliary: true },
  });
  return presetsForMode(
    resolvePresetTemplates(accounts, templatesForFamily(journalFamily)),
    mode,
  )
    .filter((l) => l.accountId)
    .map((l) => ({
      role: l.role,
      accountId: l.accountId!,
      account: accounts.find((a) => a.id === l.accountId) || null,
      sortOrder: l.sortOrder ?? 0,
    }));
}

/**
 * Preferir asiento Compra de la Empresa (cuentas + orden + IVA bajo cada
 * mercadería/gasto). Si no hay líneas de empresa, plantilla por familia.
 */
async function loadDefaultPresets(
  companyId: string,
  journalFamily: PurchaseJournalFamily,
) {
  const companyLines = await prisma.companyPresetLine.findMany({
    where: {
      companyId,
      mode: { in: ["PURCHASE_CASH", "PURCHASE_CREDIT"] },
    },
    orderBy: [{ mode: "asc" }, { sortOrder: "asc" }, { role: "asc" }],
  });
  const fromCompany = partyPurchasePresetsFromCompanyLines(
    companyLines,
    journalFamily,
  );
  if (fromCompany.length > 0) return fromCompany;

  const accounts = await prisma.account.findMany({
    where: { companyId, active: true },
    select: { id: true, code: true, name: true },
  });
  return presetLinesForCreate(accounts, journalFamily);
}

/** Si la persona no tiene asientos predeterminados de compra, los crea. */
async function ensurePurchasePresets(
  partyId: string,
  companyId: string,
  journalFamily: PurchaseJournalFamily,
) {
  const existingCount = await prisma.partyPresetLine.count({
    where: { partyId },
  });
  if (existingCount > 0) return { added: false, count: existingCount };

  const presets = await loadDefaultPresets(companyId, journalFamily);
  if (!presets.length) {
    throw new Error(
      "No se pudieron armar los asientos predeterminados: faltan cuentas del plan.",
    );
  }
  await prisma.partyPresetLine.createMany({
    data: presets.map((p) => ({
      partyId,
      mode: p.mode,
      role: p.role,
      accountId: p.accountId,
      locked: p.locked,
      sortOrder: p.sortOrder,
      sampleDebit: p.sampleDebit,
      sampleCredit: p.sampleCredit,
    })),
  });
  return { added: true, count: presets.length };
}

async function ensureSupplier(
  companyId: string,
  documentRaw: string,
  name: string,
  journalFamily: PurchaseJournalFamily,
) {
  const ruc = normalizeRuc(documentRaw);
  if (!ruc.ok || !ruc.formatted) {
    throw new Error(ruc.message || "RUC inválido");
  }

  const existing = await prisma.party.findFirst({
    where: {
      companyId,
      active: true,
      document: ruc.formatted,
    },
  });

  if (existing) {
    if (existing.kind === "CUSTOMER") {
      const updated = await prisma.party.update({
        where: { id: existing.id },
        data: { kind: "BOTH" },
      });
      await ensurePurchasePresets(updated.id, companyId, journalFamily);
      return { party: updated, created: false, upgraded: true };
    }
    if (existing.kind === "SUPPLIER" || existing.kind === "BOTH") {
      await ensurePurchasePresets(existing.id, companyId, journalFamily);
      return { party: existing, created: false, upgraded: false };
    }
  }

  const presets = await loadDefaultPresets(companyId, journalFamily);
  if (!presets.length) {
    throw new Error(
      "No se pudo crear el proveedor: faltan cuentas para asientos predeterminados en el plan.",
    );
  }

  const party = await prisma.$transaction(async (tx) => {
    const created = await tx.party.create({
      data: {
        companyId,
        kind: "SUPPLIER",
        docType: "RUC",
        document: ruc.formatted!,
        name: name.trim() || ruc.formatted!,
      },
    });
    await tx.partyPresetLine.createMany({
      data: presets.map((p) => ({
        partyId: created.id,
        mode: p.mode,
        role: p.role,
        accountId: p.accountId,
        locked: p.locked,
        sortOrder: p.sortOrder,
        sampleDebit: p.sampleDebit,
        sampleCredit: p.sampleCredit,
      })),
    });
    return created;
  });

  return { party, created: true, upgraded: false };
}

async function handlePost(request: NextRequest) {
  const blocked = await guardMutation(request);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }
  if (!hasPermission(user, "libros_iva")) {
    return NextResponse.json({ error: "Sin permiso" }, { status: 403 });
  }

  const body = bodySchema.safeParse(await request.json());
  if (!body.success) {
    return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const company = await companyOfUser(body.data.companyId, user.subscriptionId);
  if (!company) {
    return NextResponse.json({ error: "Empresa no encontrada" }, { status: 404 });
  }

  const period = {
    from: body.data.periodFrom.slice(0, 10),
    to: body.data.periodTo.slice(0, 10),
  };
  if (!period.from || !period.to || period.from > period.to) {
    return NextResponse.json(
      { error: "Periodo inválido (Desde / Hasta)." },
      { status: 400 },
    );
  }

  const processAs = body.data.processAs;
  const postNow = processAs === "POSTED";

  const results: Array<{
    rowNumber: number;
    status: "created" | "duplicate" | "error";
    message: string;
    purchaseId?: string;
    partyCreated?: boolean;
    posted?: boolean;
  }> = [];

  const seenInBatch = new Set<string>();

  for (const row of body.data.rows) {
    try {
      const journalFamily = row.journalFamily;
      const familyLabel = journalFamilyLabel(journalFamily);
      const dateIso = row.date.slice(0, 10);
      if (!isDateInPeriod(dateIso, period)) {
        results.push({
          rowNumber: row.rowNumber,
          status: "error",
          message: `Fecha ${dateIso} fuera del periodo ${period.from} a ${period.to}.`,
        });
        continue;
      }

      const number = normalizeInvoiceNumber(row.number);
      if (!number) {
        results.push({
          rowNumber: row.rowNumber,
          status: "error",
          message: "Número de factura inválido.",
        });
        continue;
      }
      const timbrado = row.timbrado.replace(/\D/g, "");
      if (timbrado.length !== 8) {
        results.push({
          rowNumber: row.rowNumber,
          status: "error",
          message: "Timbrado inválido.",
        });
        continue;
      }

      const ruc = normalizeRuc(row.supplierDocument);
      if (!ruc.ok || !ruc.formatted) {
        results.push({
          rowNumber: row.rowNumber,
          status: "error",
          message: ruc.message || "RUC inválido.",
        });
        continue;
      }

      const dupKey = purchaseDuplicateKey({
        supplierDocument: ruc.formatted,
        timbrado,
        number,
      });
      if (!dupKey) {
        results.push({
          rowNumber: row.rowNumber,
          status: "error",
          message: "No se pudo armar la clave de duplicado (timbrado/RUC/número).",
        });
        continue;
      }
      if (seenInBatch.has(dupKey)) {
        results.push({
          rowNumber: row.rowNumber,
          status: "duplicate",
          message: "Duplicado en el lote: mismo timbrado, RUC y número.",
        });
        continue;
      }

      const dup = await prisma.fiscalVoucher.findFirst({
        where: {
          companyId: company.id,
          kind: "PURCHASE",
          number,
          timbrado,
          party: { document: ruc.formatted },
        },
      });
      if (dup) {
        results.push({
          rowNumber: row.rowNumber,
          status: "duplicate",
          message: "Duplicado: ya existe compra con mismo timbrado, RUC y número.",
          purchaseId: dup.id,
        });
        continue;
      }
      seenInBatch.add(dupKey);

      const { party, created: partyCreated } = await ensureSupplier(
        company.id,
        ruc.formatted,
        row.supplierName,
        journalFamily,
      );

      // Marangatu es PYG: redondear importes a entero antes de desglosar/guardar.
      const amounts = derivePurchaseAmounts({
        base10: roundPyg(row.base10Inclusive),
        base5: roundPyg(row.base5Inclusive),
        exempt: roundPyg(row.exempt),
        rounding: 0,
      });
      const total = roundPyg(purchaseTotal(amounts));
      if (total <= 0) {
        results.push({
          rowNumber: row.rowNumber,
          status: "error",
          message: "Total debe ser mayor a cero.",
        });
        continue;
      }

      const cdcDigits = row.cdc ? normalizeCdc(row.cdc) : "";
      let cdc: string | null = null;
      if (cdcDigits) {
        const cdcErr = validateCdc(cdcDigits);
        if (cdcErr) {
          results.push({
            rowNumber: row.rowNumber,
            status: "error",
            message: cdcErr,
          });
          continue;
        }
        cdc = cdcDigits;
      }
      const origin = row.origin as MarangatuOrigin;
      const stampType = stampTypeFromMarangatuOrigin(origin, cdc);

      const observation = `Importado desde Marangatu (${familyLabel.toLowerCase()})`;
      const input = {
        date: dateIso,
        partyId: party.id,
        stampType,
        documentType: "FACTURA" as const,
        timbrado,
        number,
        series: null as string | null,
        cdc,
        currency: "PYG",
        exchangeRate: 1,
        form120: "DIRECTO" as const,
        form145: "ORIGINAL" as const,
        cash: row.cash,
        dueDate: row.cash ? null : dateIso,
        installments: row.cash ? null : 1,
        observation,
        annexF120: null,
        ...amounts,
      };
      const validationError = validatePurchaseInput(input);
      if (validationError) {
        results.push({
          rowNumber: row.rowNumber,
          status: "error",
          message: validationError,
        });
        continue;
      }

      const presets = await resolvePresetsForParty(
        party.id,
        company.id,
        row.cash,
        journalFamily,
      );
      const built = buildPurchaseJournalLines({
        presets,
        amounts,
        partyId: party.id,
      });
      if ("error" in built) {
        results.push({
          rowNumber: row.rowNumber,
          status: "error",
          message: built.error,
        });
        continue;
      }
      const validated = await validateJournalLines(company.id, built.lines);
      if ("error" in validated && validated.error) {
        results.push({
          rowNumber: row.rowNumber,
          status: "error",
          message: validated.error,
        });
        continue;
      }

      const accountIds = [...new Set(built.lines.map((l) => l.accountId))];
      const accounts = await prisma.account.findMany({
        where: { companyId: company.id, id: { in: accountIds } },
        select: { id: true, code: true, name: true, requiresAuxiliary: true },
      });
      const proposed = attachAccountsToProposed(
        normalizeProposedJournal(built.lines),
        accounts,
      );

      const voucher = await prisma.$transaction(async (tx) => {
        const created = await tx.fiscalVoucher.create({
          data: {
            companyId: company.id,
            kind: "PURCHASE",
            date: new Date(dateIso),
            partyId: party.id,
            cdc,
            stampType,
            documentType: "FACTURA",
            timbrado,
            number,
            currency: "PYG",
            exchangeRate: 1,
            form120: "DIRECTO",
            form145: "ORIGINAL",
            base10: amounts.base10,
            vat10: amounts.vat10,
            base5: amounts.base5,
            vat5: amounts.vat5,
            exempt: amounts.exempt,
            rounding: 0,
            total,
            cash: row.cash,
            observation,
            dueDate: row.cash ? null : new Date(dateIso),
            installments: row.cash ? null : 1,
            proposedJournal: postNow ? undefined : proposed,
          },
        });

        if (postNow) {
          const last = await tx.journalEntry.findFirst({
            where: { companyId: company.id, number: { not: null } },
            orderBy: { number: "desc" },
          });
          const journalNumber = (last?.number || 0) + 1;
          await tx.journalEntry.create({
            data: {
              companyId: company.id,
              voucherId: created.id,
              date: new Date(dateIso),
              memo: `Compra ${number}`.trim(),
              origin: "COMPRAS",
              status: "POSTED",
              number: journalNumber,
              partyId: party.id,
              authorId: user.id,
              lines: {
                create: built.lines.map((l) => ({
                  accountId: l.accountId,
                  partyId: l.partyId,
                  debit: l.debit,
                  credit: l.credit,
                  memo: l.memo || null,
                })),
              },
            },
          });
        }

        await refreshInvoiceBalance(tx, created.id);
        return created;
      });

      const modeLabel = postNow ? "contabilizada" : "en borrador";
      results.push({
        rowNumber: row.rowNumber,
        status: "created",
        message: partyCreated
          ? `Compra ${modeLabel} (${familyLabel.toLowerCase()}); proveedor creado con asientos predeterminados.`
          : `Compra ${modeLabel} (${familyLabel.toLowerCase()}).`,
        purchaseId: voucher.id,
        partyCreated,
        posted: postNow,
      });
    } catch (e) {
      results.push({
        rowNumber: row.rowNumber,
        status: "error",
        message: closedAccountingPeriodMessage(e) ?? (e instanceof Error ? e.message : "Error al procesar la fila."),
      });
    }
  }

  const created = results.filter((r) => r.status === "created").length;
  const duplicates = results.filter((r) => r.status === "duplicate").length;
  const errors = results.filter((r) => r.status === "error").length;

  return NextResponse.json({
    summary: { created, duplicates, errors, total: results.length },
    results,
  });
}

export const POST = withCompanyAccess(handlePost);
