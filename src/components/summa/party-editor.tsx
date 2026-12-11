"use client";

import { useEffect, useMemo, useState } from "react";
import { RecordFormShell } from "@/components/summa/record-form";
import { PartyPresetGrid } from "@/components/summa/party-preset-grid";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  presetLineKey,
  presetsForMode,
  resolvePresetTemplates,
  resolvedFromSavedPresetLine,
  validatePresetRolesUnique,
  type PartyPresetModeValue,
  type PartyPresetRoleValue,
  type ResolvedPresetLine,
} from "@/lib/party-presets";
import { normalizeRuc } from "@/lib/ruc";

export type PartyEditorAccount = { id: string; code: string; name: string };

export type PartyEditorParty = {
  id: string;
  kind: string;
  docType: string;
  document: string;
  name: string;
  address: string | null;
  phone: string | null;
  presetLines?: Array<{
    mode: PartyPresetModeValue;
    role: PartyPresetRoleValue;
    accountId: string;
    locked: boolean;
    sortOrder: number;
    sampleDebit: string | number;
    sampleCredit: string | number;
    account: PartyEditorAccount;
  }>;
};

function partyPresetsToResolved(party: PartyEditorParty): ResolvedPresetLine[] {
  if (!party.presetLines?.length) return [];
  return party.presetLines.map((l) => resolvedFromSavedPresetLine(l));
}

function presetsPayload(lines: ResolvedPresetLine[]) {
  return lines
    .filter((l) => l.accountId)
    .map((l) => ({
      mode: l.mode,
      role: l.role,
      accountId: l.accountId,
      locked: l.locked,
      sortOrder: l.sortOrder,
      sampleDebit: l.sampleDebit,
      sampleCredit: l.sampleCredit,
    }));
}

export function PartyEditor({
  companyId,
  accounts,
  initial,
  defaultKind = "BOTH",
  onSaved,
  onCancel,
}: {
  companyId: string;
  accounts: PartyEditorAccount[];
  initial?: PartyEditorParty | null;
  /** Tipo inicial en altas (p. ej. SUPPLIER desde Compras). */
  defaultKind?: "CUSTOMER" | "SUPPLIER" | "BOTH";
  onSaved: (party: PartyEditorParty) => void;
  onCancel: () => void;
}) {
  const isExisting = Boolean(initial?.id);
  const [tab, setTab] = useState("encabezado");
  const [kind, setKind] = useState(initial?.kind || defaultKind);
  const [document, setDocument] = useState(initial?.document || "");
  const [rucHint, setRucHint] = useState<string | null>(null);
  const [name, setName] = useState(initial?.name || "");
  const [address, setAddress] = useState(initial?.address || "");
  const [phone, setPhone] = useState(initial?.phone || "");
  const [presets, setPresets] = useState<ResolvedPresetLine[]>(() => {
    if (initial?.presetLines?.length) return partyPresetsToResolved(initial);
    return resolvePresetTemplates(accounts);
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  /** Aplica DV DNIT (módulo 11) y deja el RUC formateado base-DV. */
  function applyDocumentDv(raw: string): {
    ok: boolean;
    formatted?: string;
    message?: string;
  } {
    const ruc = normalizeRuc(raw);
    if (!ruc.ok || !ruc.formatted) {
      const message = ruc.message || "RUC inválido";
      setRucHint(message);
      return { ok: false, message };
    }
    const before = raw.trim().replace(/\s+/g, "");
    setDocument(ruc.formatted);
    if (ruc.message || before !== ruc.formatted) {
      const message =
        ruc.message ||
        `Dígito verificador corregido según DNIT: ${ruc.formatted}`;
      setRucHint(message);
      return { ok: true, formatted: ruc.formatted, message };
    }
    setRucHint(null);
    return { ok: true, formatted: ruc.formatted };
  }

  useEffect(() => {
    if (isExisting) return;
    setPresets(resolvePresetTemplates(accounts));
  }, [kind, accounts, isExisting]);

  // Al abrir edición/alta, normalizar DV DNIT del documento cargado.
  useEffect(() => {
    const raw = (initial?.document || "").trim();
    if (!raw) return;
    applyDocumentDv(raw);
    // Solo al montar / cambiar persona inicial
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial?.id, initial?.document]);

  const cashLines = useMemo(
    () => presetsForMode(presets, "PURCHASE_CASH"),
    [presets],
  );
  const creditLines = useMemo(
    () => presetsForMode(presets, "PURCHASE_CREDIT"),
    [presets],
  );

  function changeAccount(lineKey: string, accountId: string) {
    const acc = accounts.find((a) => a.id === accountId) || null;
    setPresets((prev) =>
      prev.map((l) =>
        presetLineKey(l) === lineKey
          ? { ...l, accountId, account: acc }
          : l,
      ),
    );
  }

  function removeLine(lineKey: string) {
    setPresets((prev) => prev.filter((l) => presetLineKey(l) !== lineKey));
  }

  async function save() {
    setSaving(true);
    setError(null);
    const dv = applyDocumentDv(document);
    if (!dv.ok || !dv.formatted) {
      setError(dv.message || "RUC inválido. Revisá el documento.");
      setSaving(false);
      setTab("encabezado");
      return;
    }

    const payloadLines = presetsPayload(presets);
    const dup = validatePresetRolesUnique(payloadLines);
    if (!isExisting && dup) {
      setError(dup);
      setSaving(false);
      setTab("contado");
      return;
    }

    // Documento (con DV DNIT) siempre se guarda. Los asientos solo se envían
    // si son válidos; en edición no se borran presets si hay conflicto.
    const payload: Record<string, unknown> = {
      kind,
      docType: "RUC",
      document: dv.formatted,
      name,
      address: address || undefined,
      phone: phone || undefined,
    };
    if (payloadLines.length && !dup) {
      payload.presets = payloadLines;
    } else if (!isExisting) {
      setError(
        dup ||
          "Completá las cuentas de asientos (borrá mercaderías o gastos) antes de guardar.",
      );
      setSaving(false);
      setTab("contado");
      return;
    }

    const res = await fetch(
      isExisting ? `/api/parties/${initial!.id}` : "/api/parties",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExisting ? payload : { companyId, ...payload },
        ),
      },
    );
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) {
      setError(
        (data as { error?: string }).error ||
          `No se pudo guardar (HTTP ${res.status}).`,
      );
      return;
    }
    if (isExisting && dup) {
      setRucHint(
        `${dv.message ? `${dv.message}. ` : ""}Documento guardado con DV DNIT. Revisá asientos: ${dup}`,
      );
    }
    onSaved((data as { party: PartyEditorParty }).party);
  }

  return (
    <RecordFormShell
      badge={isExisting ? `Persona - ${initial?.name}` : "Nueva persona"}
      tabs={[
        { id: "encabezado", label: "Encabezado" },
        { id: "contado", label: "Asientos Compra - Contado" },
        { id: "credito", label: "Asientos Compra - Crédito" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onCancel}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={saving}
            className="bg-teal-700 text-white hover:bg-teal-600"
            onClick={() => void save()}
          >
            Guardar
          </Button>
        </>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {error && (
          <p className="mb-3 shrink-0 text-sm text-rose-600">{error}</p>
        )}

        {tab === "encabezado" && (
          <div className="space-y-4 overflow-auto">
            <div>
              <div className="flex w-full flex-nowrap items-end gap-x-3">
                <div className="shrink-0">
                  <Label>Tipo</Label>
                  <select
                    className="mt-1 flex h-9 w-48 items-center rounded-lg border border-black/10 bg-white px-3 text-sm"
                    value={kind}
                    onChange={(e) => setKind(e.target.value)}
                  >
                    <option value="CUSTOMER">Cliente</option>
                    <option value="SUPPLIER">Proveedor</option>
                    <option value="BOTH">Cliente y proveedor</option>
                  </select>
                </div>
                <div className="shrink-0">
                  <Label>Documento</Label>
                  <Input
                    className="mt-1 h-9 w-40 font-mono"
                    value={document}
                    onChange={(e) => {
                      setDocument(e.target.value);
                      setRucHint(null);
                    }}
                    onBlur={() => {
                      if (document.trim()) applyDocumentDv(document);
                    }}
                    placeholder="80000000-0"
                    required
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <Label>Nombre</Label>
                  <Input
                    className="mt-1 h-9 w-full"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                </div>
              </div>
              {rucHint ? (
                <p className="mt-1 text-[11px] text-amber-800">{rucHint}</p>
              ) : (
                <p className="mt-1 text-[11px] text-black/45">
                  RUC editable (también con letra); el DV se corrige con DNIT
                  (módulo 11).
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
              <div className="min-w-0 flex-1 basis-[16rem]">
                <Label>Dirección</Label>
                <Input
                  className="mt-1 h-9 w-full"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>
              <div className="shrink-0">
                <Label>Teléfono</Label>
                <Input
                  className="mt-1 h-9 w-40"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
            </div>
          </div>
        )}

        {tab === "contado" && (
          <PartyPresetGrid
            title="Asientos Predefinidos para Compras al Contado"
            description="Se proponen mercaderías y gastos (cada neto con su IVA). Borrá las filas que no correspondan; el asiento de compra usa siempre el modelo de esta Persona."
            mode="PURCHASE_CASH"
            lines={cashLines}
            accounts={accounts}
            editable
            onChangeAccount={changeAccount}
            onRemoveLine={removeLine}
          />
        )}

        {tab === "credito" && (
          <PartyPresetGrid
            title="Asientos Predefinidos para Compras a Crédito"
            description="Se proponen mercaderías y gastos (cada neto con su IVA). Borrá las filas que no correspondan; el asiento de compra usa siempre el modelo de esta Persona."
            mode="PURCHASE_CREDIT"
            lines={creditLines}
            accounts={accounts}
            editable
            onChangeAccount={changeAccount}
            onRemoveLine={removeLine}
          />
        )}
      </div>
    </RecordFormShell>
  );
}
