"use client";

import { useEffect, useMemo, useState } from "react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveCompany } from "@/hooks/use-active-company";
import {
  STAMP_GENERATION_MEDIA,
  documentTypeDisplay,
  documentTypesForMedia,
  isElectronicMedium,
  mediaLabel,
  type StampGenerationMedium,
} from "@/lib/stamps";

type StampRow = {
  id: string;
  number: string;
  generationMedium: string;
  documentTypeCode: string;
  documentTypeLabel: string;
  sifenCode: string | null;
  establishmentNumber: string;
  expeditionPointCode: string;
  validFrom: string;
  validTo: string | null;
  initialNumber: number;
  finalNumber: number | null;
  authorizationDate: string | null;
  authorizationNumber: string | null;
  controlsCorrelativity: boolean;
  forInvoicing: boolean;
  decommissioned: boolean;
  economicActivities: string | null;
};

type EstOpt = {
  number: string;
  description: string;
  active: boolean;
  points: Array<{ code: string; name: string; active: boolean }>;
};

const columns: ColumnDef<StampRow>[] = [
  {
    key: "number",
    header: "Timbrado",
    cell: (r) => <span className="font-mono text-[12px]">{r.number}</span>,
    sortValue: (r) => r.number,
    filterValue: (r) => r.number,
  },
  {
    key: "media",
    header: "Medio",
    cell: (r) => mediaLabel(r.generationMedium),
    sortValue: (r) => mediaLabel(r.generationMedium),
    filterValue: (r) => mediaLabel(r.generationMedium),
  },
  {
    key: "doc",
    header: "Tipo de documento",
    cell: (r) => documentTypeDisplay(r.documentTypeCode, r.documentTypeLabel),
    sortValue: (r) => r.documentTypeLabel,
    filterValue: (r) =>
      documentTypeDisplay(r.documentTypeCode, r.documentTypeLabel),
  },
  {
    key: "est",
    header: "Est./Punto",
    cell: (r) => `${r.establishmentNumber}-${r.expeditionPointCode}`,
    sortValue: (r) => `${r.establishmentNumber}${r.expeditionPointCode}`,
    filterValue: (r) => `${r.establishmentNumber}-${r.expeditionPointCode}`,
  },
  {
    key: "validFrom",
    header: "Vigencia",
    cell: (r) => r.validFrom,
    sortValue: (r) => r.validFrom,
    filterValue: (r) => r.validFrom,
  },
  {
    key: "status",
    header: "Estado",
    cell: (r) => (r.decommissioned ? "Baja" : "Activo"),
    sortValue: (r) => (r.decommissioned ? 1 : 0),
    filterValue: (r) => (r.decommissioned ? "Baja" : "Activo"),
  },
];

function Fieldset({
  legend,
  children,
}: {
  legend: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="rounded-lg border border-black/15 px-3 pb-3 pt-1">
      <legend className="px-1 text-xs font-semibold text-[oklch(0.35_0.03_250)]">
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}

function StampEditor({
  companyId,
  establishments,
  initial,
  onSaved,
  onCancel,
}: {
  companyId: string;
  establishments: EstOpt[];
  initial?: StampRow | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const isExisting = Boolean(initial?.id);
  const activeEsts = establishments.filter(
    (e) => e.active || e.number === initial?.establishmentNumber,
  );

  const [number, setNumber] = useState(initial?.number || "");
  const [medium, setMedium] = useState<StampGenerationMedium>(
    (initial?.generationMedium as StampGenerationMedium) || "7",
  );
  const [documentTypeCode, setDocumentTypeCode] = useState(
    initial?.documentTypeCode || "60",
  );
  const [establishmentNumber, setEstablishmentNumber] = useState(
    initial?.establishmentNumber || activeEsts[0]?.number || "001",
  );
  const [expeditionPointCode, setExpeditionPointCode] = useState(
    initial?.expeditionPointCode ||
      activeEsts[0]?.points.find((p) => p.active)?.code ||
      "001",
  );
  const [validFrom, setValidFrom] = useState(initial?.validFrom || "");
  const [validTo, setValidTo] = useState(initial?.validTo || "");
  const [initialNumber, setInitialNumber] = useState(
    String(initial?.initialNumber ?? 1),
  );
  const [finalNumber, setFinalNumber] = useState(
    initial?.finalNumber != null ? String(initial.finalNumber) : "",
  );
  const [authorizationDate, setAuthorizationDate] = useState(
    initial?.authorizationDate || "",
  );
  const [authorizationNumber, setAuthorizationNumber] = useState(
    initial?.authorizationNumber || "",
  );
  const [controlsCorrelativity, setControlsCorrelativity] = useState(
    initial?.controlsCorrelativity ?? true,
  );
  const [forInvoicing, setForInvoicing] = useState(initial?.forInvoicing ?? true);
  const [decommissioned, setDecommissioned] = useState(
    initial?.decommissioned ?? false,
  );
  const [economicActivities, setEconomicActivities] = useState(
    initial?.economicActivities || "",
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const electronic = isElectronicMedium(medium);
  const docTypes = documentTypesForMedia(medium);
  const selectedEst =
    activeEsts.find((e) => e.number === establishmentNumber) || null;
  const points = (selectedEst?.points || []).filter(
    (p) => p.active || p.code === expeditionPointCode,
  );

  useEffect(() => {
    if (!docTypes.some((d) => d.code === documentTypeCode)) {
      setDocumentTypeCode(docTypes[0]?.code || "");
    }
    if (isElectronicMedium(medium)) {
      setValidTo("");
      setFinalNumber("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [medium]);

  useEffect(() => {
    if (!points.some((p) => p.code === expeditionPointCode)) {
      setExpeditionPointCode(points[0]?.code || "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [establishmentNumber]);

  async function save() {
    setSaving(true);
    setError(null);
    const initNum = Number(initialNumber);
    if (!Number.isInteger(initNum) || initNum < 1) {
      setSaving(false);
      setError("El N.º inicial debe ser un entero mayor o igual a 1.");
      return;
    }
    const finalNum = electronic
      ? null
      : finalNumber.trim() === ""
        ? null
        : Number(finalNumber);

    const payload = {
      companyId,
      number: number.trim(),
      generationMedium: medium,
      documentTypeCode,
      establishmentNumber,
      expeditionPointCode,
      validFrom: validFrom || null,
      validTo: electronic ? null : validTo || null,
      initialNumber: initNum,
      finalNumber: finalNum,
      authorizationDate: authorizationDate || null,
      authorizationNumber: authorizationNumber.trim() || null,
      controlsCorrelativity,
      forInvoicing,
      decommissioned,
      economicActivities: economicActivities.trim() || null,
    };

    const res = await fetch(
      isExisting ? `/api/stamps/${initial!.id}` : "/api/stamps",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExisting
            ? {
                number: payload.number,
                generationMedium: payload.generationMedium,
                documentTypeCode: payload.documentTypeCode,
                establishmentNumber: payload.establishmentNumber,
                expeditionPointCode: payload.expeditionPointCode,
                validFrom: payload.validFrom,
                validTo: payload.validTo,
                initialNumber: payload.initialNumber,
                finalNumber: payload.finalNumber,
                authorizationDate: payload.authorizationDate,
                authorizationNumber: payload.authorizationNumber,
                controlsCorrelativity: payload.controlsCorrelativity,
                forInvoicing: payload.forInvoicing,
                decommissioned: payload.decommissioned,
                economicActivities: payload.economicActivities,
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
    <RecordFormShell
      badge={
        isExisting
          ? `Timbrados - ${initial?.number}`
          : "Timbrados - nuevo"
      }
      onBack={onCancel}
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
      <div className="min-h-0 flex-1 space-y-3 overflow-auto">
        {error && <p className="text-sm text-rose-600">{error}</p>}

        <Fieldset legend="Identificación y vigencia">
          <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
            <div>
              <Label>Número de timbrado</Label>
              <Input
                className="mt-1 w-32 font-mono text-[12px]"
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                maxLength={8}
              />
            </div>
            <div>
              <Label>Medio de generación</Label>
              <select
                className="mt-1 h-9 w-40 rounded-lg border border-black/10 bg-white px-2 text-sm"
                value={medium}
                onChange={(e) => setMedium(e.target.value as StampGenerationMedium)}
              >
                {STAMP_GENERATION_MEDIA.map((m) => (
                  <option key={m.code} value={m.code}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="min-w-[14rem] flex-1 basis-[16rem]">
              <Label>Tipo de documento</Label>
              <select
                className="mt-1 h-9 w-full rounded-lg border border-black/10 bg-white px-2 text-sm"
                value={documentTypeCode}
                onChange={(e) => setDocumentTypeCode(e.target.value)}
              >
                {docTypes.map((d) => (
                  <option key={`${d.media}-${d.code}`} value={d.code}>
                    {documentTypeDisplay(d.code, d.label)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label>Establecimiento</Label>
              {activeEsts.length > 0 ? (
                <select
                  className="mt-1 h-9 w-24 rounded-lg border border-black/10 bg-white px-2 font-mono text-[12px]"
                  value={establishmentNumber}
                  onChange={(e) => setEstablishmentNumber(e.target.value)}
                >
                  {activeEsts.map((e) => (
                    <option key={e.number} value={e.number}>
                      {e.number}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  className="mt-1 w-24 font-mono text-[12px]"
                  value={establishmentNumber}
                  onChange={(e) => setEstablishmentNumber(e.target.value)}
                  maxLength={3}
                />
              )}
            </div>
            <div>
              <Label>Punto de expedición</Label>
              {points.length > 0 ? (
                <select
                  className="mt-1 h-9 w-24 rounded-lg border border-black/10 bg-white px-2 font-mono text-[12px]"
                  value={expeditionPointCode}
                  onChange={(e) => setExpeditionPointCode(e.target.value)}
                >
                  {points.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.code}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  className="mt-1 w-24 font-mono text-[12px]"
                  value={expeditionPointCode}
                  onChange={(e) => setExpeditionPointCode(e.target.value)}
                  maxLength={3}
                />
              )}
            </div>
            <div>
              <Label>Inicio de vigencia</Label>
              <Input
                className="mt-1 w-36"
                type="date"
                value={validFrom}
                onChange={(e) => setValidFrom(e.target.value)}
              />
            </div>
            {!electronic && (
              <div>
                <Label>Vencimiento</Label>
                <Input
                  className="mt-1 w-36"
                  type="date"
                  value={validTo}
                  onChange={(e) => setValidTo(e.target.value)}
                />
              </div>
            )}
          </div>
        </Fieldset>

        <Fieldset legend="Numeración y autorización">
          <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
            <div>
              <Label>N.º inicial</Label>
              <Input
                className="mt-1 w-24 font-mono text-[12px]"
                inputMode="numeric"
                value={initialNumber}
                onChange={(e) => setInitialNumber(e.target.value)}
              />
            </div>
            {!electronic && (
              <div>
                <Label>N.º final</Label>
                <Input
                  className="mt-1 w-28 font-mono text-[12px]"
                  inputMode="numeric"
                  value={finalNumber}
                  onChange={(e) => setFinalNumber(e.target.value)}
                />
              </div>
            )}
            <div>
              <Label>Fecha de autorización</Label>
              <Input
                className="mt-1 w-36"
                type="date"
                value={authorizationDate}
                onChange={(e) => setAuthorizationDate(e.target.value)}
              />
            </div>
            <div>
              <Label>N.º de autorización</Label>
              <Input
                className="mt-1 w-44 font-mono text-[12px]"
                value={authorizationNumber}
                onChange={(e) => setAuthorizationNumber(e.target.value)}
              />
            </div>
            <label className="mb-1 flex items-center gap-2 text-sm font-medium text-[oklch(0.22_0.02_250)]">
              <input
                type="checkbox"
                checked={controlsCorrelativity}
                onChange={(e) => setControlsCorrelativity(e.target.checked)}
              />
              Controla correlatividad
            </label>
            <label className="mb-1 flex items-center gap-2 text-sm font-medium text-[oklch(0.22_0.02_250)]">
              <input
                type="checkbox"
                checked={forInvoicing}
                onChange={(e) => setForInvoicing(e.target.checked)}
              />
              De facturación
            </label>
            <label className="mb-1 flex items-center gap-2 text-sm font-medium text-[oklch(0.22_0.02_250)]">
              <input
                type="checkbox"
                checked={decommissioned}
                onChange={(e) => setDecommissioned(e.target.checked)}
              />
              Dar de baja
            </label>
          </div>
          <div className="mt-2">
            <Label>Actividades económicas</Label>
            <textarea
              className="mt-1 min-h-16 w-full rounded-lg border border-black/10 bg-white px-2.5 py-2 text-sm"
              value={economicActivities}
              onChange={(e) => setEconomicActivities(e.target.value)}
              placeholder="Opcional"
            />
          </div>
        </Fieldset>
      </div>
    </RecordFormShell>
  );
}

function TimbradosWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [rows, setRows] = useState<StampRow[]>([]);
  const [establishments, setEstablishments] = useState<EstOpt[]>([]);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    if (!companyId) return;
    setBusy(true);
    const [sRes, cRes] = await Promise.all([
      fetch(`/api/stamps?companyId=${companyId}`),
      fetch(`/api/companies/${companyId}`),
    ]);
    const sData = await sRes.json();
    const cData = await cRes.json();
    setRows(sData.stamps || []);
    setEstablishments(
      (cData.company?.establishments || []).map(
        (e: {
          number: string;
          description: string;
          active: boolean;
          points?: Array<{ code: string; name: string; active: boolean }>;
        }) => ({
          number: e.number,
          description: e.description,
          active: Boolean(e.active),
          points: (e.points || []).map((p) => ({
            code: p.code,
            name: p.name,
            active: Boolean(p.active),
          })),
        }),
      ),
    );
    setBusy(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  function openNew() {
    if (!companyId) return;
    openWindow({
      id: "timbrado-nuevo",
      title: "Timbrados - nuevo",
      kind: "form",
      content: (
        <StampEditor
          companyId={companyId}
          establishments={establishments}
          onCancel={() => closeWindow("timbrado-nuevo")}
          onSaved={() => {
            closeWindow("timbrado-nuevo");
            void load();
          }}
        />
      ),
    });
  }

  function openEdit(row: StampRow) {
    openWindow({
      id: `timbrado-${row.id}`,
      title: `Timbrados - ${row.number}`,
      kind: "form",
      content: (
        <StampEditor
          companyId={companyId!}
          establishments={establishments}
          initial={row}
          onCancel={() => closeWindow(`timbrado-${row.id}`)}
          onSaved={() => {
            closeWindow(`timbrado-${row.id}`);
            void load();
          }}
        />
      ),
    });
  }

  const q = filter.toLowerCase();
  const visible = useMemo(
    () =>
      rows.filter(
        (r) =>
          !q ||
          r.number.includes(q) ||
          mediaLabel(r.generationMedium).toLowerCase().includes(q) ||
          r.documentTypeLabel.toLowerCase().includes(q) ||
          r.documentTypeCode.includes(q) ||
          `${r.establishmentNumber}-${r.expeditionPointCode}`.includes(q),
      ),
    [rows, q],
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
      title="Timbrados"
      onNew={openNew}
      newLabel="+ Nuevo"
      toolbar={<RecordsSearch placeholder="Buscar timbrados…" onSearch={setFilter} />}
    >
      <RecordsHint>
        Maestro de timbrados DNIT. El tipo de documento se filtra por medio. Electrónico no
        tiene vencimiento ni N.º final; los demás medios sí. En Electrónico se guarda también
        el iTiDE SIFEN cuando aplica.
      </RecordsHint>
      <RecordsTable
        columns={columns}
        rows={visible}
        onView={openEdit}
        canDelete={() => true}
        onDelete={(row) => {
          void (async () => {
            if (!window.confirm(`¿Eliminar el timbrado ${row.number}?`)) return;
            const res = await fetch(`/api/stamps/${row.id}`, { method: "DELETE" });
            const data = await res.json();
            if (!res.ok) {
              window.alert(data.error || "No se pudo eliminar");
              return;
            }
            closeWindow(`timbrado-${row.id}`);
            void load();
          })();
        }}
      />
    </RecordsChrome>
  );
}

export default function TimbradosPage() {
  useLaunchModule(() => ({
    id: "timbrados-list",
    title: "Timbrados",
    kind: "list",
    content: <TimbradosWorkspace />,
  }));
  return null;
}
