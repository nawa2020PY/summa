"use client";

import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useWindowManager } from "@/components/summa/window-manager";
import {
  RecordsChrome,
  RecordsHint,
  RecordsSearch,
  RecordsTable,
  type ColumnDef,
} from "@/components/summa/records-list";
import { RecordFormShell } from "@/components/summa/record-form";
import { RecordFinderModal } from "@/components/summa/record-finder-modal";
import { MoneyInput } from "@/components/summa/money-input";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatCurrencyReportAmount } from "@/lib/money";
import { Label } from "@/components/ui/label";
import { useActiveCompany } from "@/hooks/use-active-company";
import {
  COMPUTE_FROM_LABELS,
  FIXED_ASSET_COMPUTE_FROM,
  computeFromLabel,
  formatMoneyPy,
  parseMoneyInput,
  type FixedAssetComputeFromValue,
} from "@/lib/fixed-assets";

type GroupOpt = { id: string; code: string; name: string; active: boolean };
type PartyOpt = {
  id: string;
  document: string;
  name: string;
  kind: string;
};

type AssetRow = {
  id: string;
  code: string;
  description: string;
  groupId: string;
  group: { id: string; code: string; name: string } | null;
  partyId: string | null;
  party: { id: string; document: string; name: string; kind: string } | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  stampNumber: string | null;
  stampExpiry: string | null;
  quantity: number;
  fiscalCostWithoutVat: number;
  accountingUsefulLifeYears: number;
  accountingCostWithoutVat: number;
  computeFrom: FixedAssetComputeFromValue;
  decommissioned: boolean;
  decommissionedAt: string | null;
};

const columns: ColumnDef<AssetRow>[] = [
  {
    key: "code",
    header: "Código",
    cell: (a) => <span className="font-mono text-[12px]">{a.code}</span>,
    sortValue: (a) => a.code,
    filterValue: (a) => a.code,
  },
  {
    key: "description",
    header: "Descripción",
    cell: (a) => a.description,
    sortValue: (a) => a.description,
    filterValue: (a) => a.description,
  },
  {
    key: "group",
    header: "Grupo",
    cell: (a) => a.group?.name || "—",
    sortValue: (a) => a.group?.name || "",
    filterValue: (a) => a.group?.name || "",
  },
  {
    key: "quantity",
    header: "Cantidad",
    cell: (a) => a.quantity,
    sortValue: (a) => a.quantity,
    filterValue: (a) => String(a.quantity),
  },
  {
    key: "fiscal",
    header: "Costo fiscal s/IVA",
    cell: (a) => formatCurrencyReportAmount(a.fiscalCostWithoutVat),
    sortValue: (a) => a.fiscalCostWithoutVat,
    exportValue: (a) => a.fiscalCostWithoutVat,
    filterValue: (a) => formatCurrencyReportAmount(a.fiscalCostWithoutVat),
  },
  {
    key: "status",
    header: "Estado",
    cell: (a) => (a.decommissioned ? "Baja" : "Activo"),
    sortValue: (a) => (a.decommissioned ? 1 : 0),
    filterValue: (a) => (a.decommissioned ? "Baja" : "Activo"),
  },
];

function AssetEditor({
  companyId,
  groups,
  parties,
  initial,
  onSaved,
  onCancel,
  onCopy,
}: {
  companyId: string;
  groups: GroupOpt[];
  parties: PartyOpt[];
  initial?: AssetRow | null;
  onSaved: () => void;
  onCancel: () => void;
  onCopy?: () => void;
}) {
  const isExisting = Boolean(initial?.id);
  const activeGroups = groups.filter((g) => g.active || g.id === initial?.groupId);
  const suppliers = parties.filter(
    (p) => p.kind === "SUPPLIER" || p.kind === "BOTH",
  );

  const [groupId, setGroupId] = useState(
    initial ? initial.groupId : activeGroups[0]?.id || "",
  );
  const [code, setCode] = useState(initial?.code || "");
  const [codeError, setCodeError] = useState("");
  useEffect(() => {
    if (isExisting) return;
    const controller = new AbortController();
    fetch(`/api/fixed-assets?${new URLSearchParams({ companyId, nextCode: "1" })}`, { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "No se pudo consultar el próximo código.");
        if (!controller.signal.aborted) setCode(result.code);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setCodeError(cause instanceof Error ? cause.message : "No se pudo consultar el próximo código.");
      });
    return () => controller.abort();
  }, [companyId, isExisting]);
  const [description, setDescription] = useState(initial?.description || "");
  const [partyId, setPartyId] = useState(initial?.partyId || "");
  const [invoiceNumber, setInvoiceNumber] = useState(initial?.invoiceNumber || "");
  const [invoiceDate, setInvoiceDate] = useState(initial?.invoiceDate || "");
  const [stampNumber, setStampNumber] = useState(initial?.stampNumber || "");
  const [stampExpiry, setStampExpiry] = useState(initial?.stampExpiry || "");
  const [quantity, setQuantity] = useState(String(initial?.quantity ?? 1));
  const [fiscalCost, setFiscalCost] = useState(
    initial?.fiscalCostWithoutVat != null
      ? formatMoneyPy(initial.fiscalCostWithoutVat)
      : "",
  );
  const [usefulLife, setUsefulLife] = useState(
    String(initial?.accountingUsefulLifeYears ?? 10),
  );
  const [accountingCost, setAccountingCost] = useState(
    initial?.accountingCostWithoutVat != null
      ? formatMoneyPy(initial.accountingCostWithoutVat)
      : "",
  );
  const [computeFrom, setComputeFrom] = useState<FixedAssetComputeFromValue>(
    initial?.computeFrom || "CURRENT_FISCAL_PERIOD",
  );
  const [decommissioned, setDecommissioned] = useState(
    initial?.decommissioned ?? false,
  );
  const [decommissionedAt, setDecommissionedAt] = useState(
    initial?.decommissionedAt || "",
  );
  const [partyFinder, setPartyFinder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const selectedParty =
    suppliers.find((p) => p.id === partyId) ||
    parties.find((p) => p.id === partyId) ||
    null;

  async function save() {
    setSaving(true);
    setError(null);

    const qty = Number(quantity);
    const life = Number(usefulLife);
    const fiscal = parseMoneyInput(fiscalCost);
    const accounting = parseMoneyInput(accountingCost);

    if (!groupId) {
      setSaving(false);
      setError("Seleccioná un grupo de bienes.");
      return;
    }
    if (!description.trim() || (isExisting && !code.trim())) {
      setSaving(false);
      setError(isExisting ? "Código y descripción son obligatorios." : "La descripción es obligatoria.");
      return;
    }
    if (!Number.isInteger(qty) || qty < 1) {
      setSaving(false);
      setError("La cantidad debe ser un entero mayor o igual a 1.");
      return;
    }
    if (fiscal == null || fiscal <= 0 || accounting == null || accounting <= 0) {
      setSaving(false);
      setError("Indicá los costos fiscales y contables sin IVA (mayores a cero).");
      return;
    }
    if (!Number.isInteger(life) || life < 1) {
      setSaving(false);
      setError("La vida útil contable debe ser un entero mayor o igual a 1.");
      return;
    }
    if (isExisting && decommissioned && !decommissionedAt) {
      setSaving(false);
      setError("Indicá la fecha de baja.");
      return;
    }

    const payload = {
      companyId,
      groupId,
      code: isExisting ? code.trim() : undefined,
      description: description.trim(),
      partyId: partyId || null,
      invoiceNumber: invoiceNumber.trim() || null,
      invoiceDate: invoiceDate || null,
      stampNumber: stampNumber.trim() || null,
      stampExpiry: stampExpiry || null,
      quantity: qty,
      fiscalCostWithoutVat: fiscal,
      accountingUsefulLifeYears: life,
      accountingCostWithoutVat: accounting,
      computeFrom,
      ...(isExisting
        ? {
            decommissioned,
            decommissionedAt: decommissioned ? decommissionedAt || null : null,
          }
        : {}),
    };

    const res = await fetch(
      isExisting ? `/api/fixed-assets/${initial!.id}` : "/api/fixed-assets",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExisting
            ? {
                groupId: payload.groupId,
                code: payload.code,
                description: payload.description,
                partyId: payload.partyId,
                invoiceNumber: payload.invoiceNumber,
                invoiceDate: payload.invoiceDate,
                stampNumber: payload.stampNumber,
                stampExpiry: payload.stampExpiry,
                quantity: payload.quantity,
                fiscalCostWithoutVat: payload.fiscalCostWithoutVat,
                accountingUsefulLifeYears: payload.accountingUsefulLifeYears,
                accountingCostWithoutVat: payload.accountingCostWithoutVat,
                computeFrom: payload.computeFrom,
                decommissioned: payload.decommissioned,
                decommissionedAt: payload.decommissionedAt,
              }
            : payload,
        ),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "No se pudo guardar");
      return;
    }
    onSaved();
  }

  return (
    <>
      <RecordFormShell
        badge={
          isExisting
            ? `Bien de uso - ${initial?.description || initial?.code}`
            : "Bien de uso - nuevo"
        }
        onBack={onCancel}
        onCopy={isExisting && !saving ? onCopy : undefined}
        actions={
          <>
            <Button
              type="button"
              disabled={saving}
              className="bg-teal-700 text-white hover:bg-teal-600"
              onClick={() => void save()}
            >
              Guardar
            </Button>
            <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
              Cancelar
            </Button>
          </>
        }
      >
        <div className="min-h-0 flex-1 overflow-auto">
          {error && <p className="mb-2 text-sm text-rose-600">{error}</p>}

          <div className="space-y-2">
            <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
              <div>
                <Label>Grupo</Label>
                <select
                  className="mt-1 h-9 w-72 max-w-full rounded-lg border border-black/10 bg-white px-2 text-sm"
                  value={groupId}
                  onChange={(e) => setGroupId(e.target.value)}
                >
                  <option value="">Seleccioná un grupo…</option>
                  {activeGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>Código</Label>
                <Input
                  className="mt-1 w-28 font-mono text-[12px]"
                  value={code}
                  readOnly={!isExisting}
                  placeholder={isExisting ? undefined : "Automático"}
                  onChange={(e) => setCode(e.target.value)}
                />
                {!isExisting && codeError && <p role="alert" className="mt-1 text-xs text-red-700">{codeError}</p>}
              </div>
              <div>
                <Label>Descripción</Label>
                <Input
                  className="mt-1 w-56"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
            </div>

            {isExisting && (
              <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
                <label className="mb-1 flex items-center gap-2 text-sm font-medium text-[oklch(0.22_0.02_250)]">
                  <input
                    type="checkbox"
                    checked={decommissioned}
                    onChange={(e) => {
                      setDecommissioned(e.target.checked);
                      if (!e.target.checked) setDecommissionedAt("");
                    }}
                  />
                  Dar de Baja
                </label>
                <div>
                  <Label>Fecha de baja</Label>
                  <Input
                    className="mt-1 w-36"
                    type="date"
                    disabled={!decommissioned}
                    value={decommissionedAt}
                    onChange={(e) => setDecommissionedAt(e.target.value)}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-end gap-x-2 gap-y-2">
              <div className="min-w-0 flex-1 basis-[28rem]">
                <Label>Proveedor</Label>
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
                  <Input
                    className="w-32 shrink-0 font-mono text-[12px]"
                    readOnly
                    value={selectedParty?.document || ""}
                    placeholder="Documento"
                  />
                  <Input
                    className="min-w-[16rem] flex-1"
                    readOnly
                    value={selectedParty?.name || ""}
                    placeholder="Nombre del proveedor"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    className="h-9 shrink-0"
                    onClick={() => setPartyFinder(true)}
                  >
                    <Search className="mr-1 h-4 w-4" />
                    Buscar
                  </Button>
                  {partyId && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-9 shrink-0 text-sm"
                      onClick={() => setPartyId("")}
                    >
                      Quitar
                    </Button>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
              <div>
                <Label>Factura</Label>
                <Input
                  className="mt-1 w-44 font-mono text-[12px]"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                />
              </div>
              <div>
                <Label>Fecha</Label>
                <Input
                  className="mt-1 w-36"
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                />
              </div>
              <div>
                <Label>Timbrado</Label>
                <Input
                  className="mt-1 w-36 font-mono text-[12px]"
                  value={stampNumber}
                  onChange={(e) => setStampNumber(e.target.value)}
                />
              </div>
              <div>
                <Label>Vencimiento</Label>
                <Input
                  className="mt-1 w-36"
                  type="date"
                  value={stampExpiry}
                  onChange={(e) => setStampExpiry(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
              <div>
                <Label>Cantidad</Label>
                <Input
                  className="mt-1 w-20 font-mono text-[12px]"
                  inputMode="numeric"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </div>
              <div>
                <Label>Costo Total Fiscal sin IVA</Label>
                <MoneyInput
                  className="mt-1 w-40"
                  decimals={2}
                  value={fiscalCost}
                  onChange={setFiscalCost}
                />
              </div>
              <div>
                <Label>Vida Útil Cont.</Label>
                <Input
                  className="mt-1 w-24 font-mono text-[12px]"
                  inputMode="numeric"
                  value={usefulLife}
                  onChange={(e) => setUsefulLife(e.target.value)}
                />
              </div>
              <div>
                <Label>Costo Total Contable sin IVA</Label>
                <MoneyInput
                  className="mt-1 w-40"
                  decimals={2}
                  value={accountingCost}
                  onChange={setAccountingCost}
                />
              </div>
              <div>
                <Label>Computar Desde</Label>
                <select
                  className="mt-1 h-9 w-56 max-w-full rounded-lg border border-black/10 bg-white px-2 text-sm"
                  value={computeFrom}
                  onChange={(e) =>
                    setComputeFrom(e.target.value as FixedAssetComputeFromValue)
                  }
                >
                  {FIXED_ASSET_COMPUTE_FROM.map((key) => (
                    <option key={key} value={key}>
                      {COMPUTE_FROM_LABELS[key]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </div>
      </RecordFormShell>

      <RecordFinderModal
        open={partyFinder}
        onOpenChange={setPartyFinder}
        title="Buscar proveedor"
        filterPlaceholder="Documento o nombre…"
        rows={suppliers}
        getRowId={(p) => p.id}
        columns={[
          {
            key: "document",
            header: "Documento",
            value: (p) => p.document,
            sortValue: (p) => p.document,
          },
          {
            key: "name",
            header: "Nombre",
            value: (p) => p.name,
            sortValue: (p) => p.name,
          },
        ]}
        onSelect={(p) => setPartyId(p.id)}
      />
    </>
  );
}

function BienesUsoWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [groups, setGroups] = useState<GroupOpt[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!companyId) return;
    setBusy(true);
    const [aRes, gRes, pRes] = await Promise.all([
      fetch(`/api/fixed-assets?companyId=${companyId}`),
      fetch(`/api/asset-groups?companyId=${companyId}&reference=1`),
      fetch(`/api/parties?companyId=${companyId}&reference=1`),
    ]);
    const aData = await aRes.json();
    const gData = await gRes.json();
    const pData = await pRes.json();
    setAssets(aData.assets || []);
    setGroups(
      (gData.groups || []).map((g: GroupOpt) => ({
        id: g.id,
        code: g.code,
        name: g.name,
        active: Boolean(g.active),
      })),
    );
    setParties(
      (pData.parties || []).map((p: PartyOpt) => ({
        id: p.id,
        document: p.document,
        name: p.name,
        kind: p.kind,
      })),
    );
    setBusy(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  function openNew(source?: AssetRow) {
    if (!companyId) return;
    const id = source ? `bien-uso-copia-${source.id}` : "bien-uso-nuevo";
    const draft = source ? {
      ...source,
      id: "", code: "",
      groupId: groups.some((group) => group.id === source.groupId && group.active) ? source.groupId : "",
      invoiceNumber: null, invoiceDate: null, stampNumber: null, stampExpiry: null,
      decommissioned: false, decommissionedAt: null,
    } : undefined;
    openWindow({
      id,
      title: source ? `Copiar bien - ${source.code}` : "Registrar bien",
      kind: "form",
      content: (
        <AssetEditor
          companyId={companyId}
          groups={groups}
          parties={parties}
          initial={draft}
          onCancel={() => closeWindow(id)}
          onSaved={() => {
            closeWindow(id);
            void load();
          }}
        />
      ),
    });
  }

  function openEdit(row: AssetRow) {
    openWindow({
      id: `bien-uso-${row.id}`,
      title: `Modificar bien - ${row.code}`,
      kind: "form",
      content: (
        <AssetEditor
          companyId={companyId!}
          groups={groups}
          parties={parties}
          initial={row}
          onCopy={() => openNew(row)}
          onCancel={() => closeWindow(`bien-uso-${row.id}`)}
          onSaved={() => {
            closeWindow(`bien-uso-${row.id}`);
            void load();
          }}
        />
      ),
    });
  }

  const q = filter.toLowerCase();
  const visible = useMemo(
    () =>
      assets.filter(
        (a) =>
          !q ||
          a.code.toLowerCase().includes(q) ||
          a.description.toLowerCase().includes(q) ||
          (a.group?.name || "").toLowerCase().includes(q) ||
          computeFromLabel(a.computeFrom).toLowerCase().includes(q) ||
          (a.decommissioned ? "baja" : "activo").includes(q),
      ),
    [assets, q],
  );

  if (loading || busy) {
    return <div className="p-8 text-sm font-medium text-[oklch(0.35_0.02_250)]">Cargando…</div>;
  }
  if (!companyId) {
    return (
      <div className="p-8 text-sm font-medium text-[oklch(0.35_0.02_250)]">
        Activá una empresa primero.
      </div>
    );
  }

  return (
    <RecordsChrome
      title="Bienes de uso"
      onNew={() => openNew()}
      newLabel="+ Nuevo"
      toolbar={<RecordsSearch placeholder="Buscar bienes…" onSearch={setFilter} />}
    >
      <RecordsHint>
        Maestro de bienes del activo fijo. En edición podés marcar Dar de Baja e indicar la fecha
        de baja. El grupo se elige del maestro Grupos de bienes; el proveedor desde Personas.
      </RecordsHint>
      <RecordsTable
        columns={columns}
        rows={visible}
        onView={openEdit}
        canDelete={() => true}
        onDelete={(row) => {
          void (async () => {
            if (!window.confirm(`¿Eliminar el bien «${row.description}» (${row.code})?`)) {
              return;
            }
            const res = await fetch(`/api/fixed-assets/${row.id}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok) {
              window.alert(data.error || "No se pudo eliminar");
              return;
            }
            closeWindow(`bien-uso-${row.id}`);
            void load();
          })();
        }}
      />
    </RecordsChrome>
  );
}

export default function BienesUsoPage() {
  useLaunchModule(() => ({
    id: "bienes-uso-list",
    title: "Bienes de uso",
    kind: "list",
    content: <BienesUsoWorkspace />,
  }));
  return null;
}
