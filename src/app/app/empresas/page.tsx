"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Settings2 } from "lucide-react";
import { useAppAlert } from "@/components/summa/app-alert";
import { useWindowManager } from "@/components/summa/window-manager";
import {
  RecordsChrome,
  RecordsSearch,
  RecordsHint,
  RecordsTable,
  type ColumnDef,
} from "@/components/summa/records-list";
import {
  FormField,
  FormFieldGrid,
  RecordFormShell,
} from "@/components/summa/record-form";
import { NestedModeTabs } from "@/components/summa/nested-mode-tabs";
import { PresetLinesGrid } from "@/components/summa/preset-lines-grid";
import { RecordFinderModal } from "@/components/summa/record-finder-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveCompany, type CompanyRow } from "@/hooks/use-active-company";
import {
  COMPANY_ACTIVITIES,
  DEFAULT_COMPANY_ACTIVITY,
  type CompanyActivity,
} from "@/lib/company-activities";
import {
  COMPANY_GROUPS,
  companyPresetLineKey,
  companyPresetsForMode,
  companyRoleLabel,
  findCompanyPresetTemplate,
  resolvePurchasePresetTemplates,
  resolveSalePresetTemplates,
  type CompanyPresetFamilyValue,
  type CompanyPresetModeValue,
  type CompanyPresetRoleValue,
  type CompanyResolvedPresetLine,
} from "@/lib/company-presets";

const MODE_SUBTABS = [
  { id: "contado", label: "Contado" },
  { id: "credito", label: "Crédito" },
] as const;
type AccountOpt = {
  id: string;
  code: string;
  name: string;
  type?: string | null;
};
type PartyOpt = { id: string; name: string; document: string };

type EstDraft = {
  id?: string;
  number: string;
  description: string;
  activity: string;
  active: boolean;
  points: Array<{ id?: string; code: string; name: string; active: boolean }>;
};

const columns: ColumnDef<CompanyRow>[] = [
  {
    key: "legalName",
    header: "Razón social",
    cell: (c) => c.legalName,
    sortValue: (c) => c.legalName,
    filterValue: (c) => c.legalName,
  },
  {
    key: "ruc",
    header: "RUC",
    cell: (c) => <span className="font-mono text-xs">{c.ruc}</span>,
    sortValue: (c) => c.ruc,
    filterValue: (c) => c.ruc,
  },
  {
    key: "activity",
    header: "Actividad",
    cell: (c) => c.activity || "—",
    sortValue: (c) => c.activity || "",
    filterValue: (c) => c.activity || "",
  },
  {
    key: "accounts",
    header: "Cuentas",
    cell: (c) => String(c._count?.accounts ?? 0),
    sortValue: (c) => c._count?.accounts ?? 0,
    filterValue: (c) => String(c._count?.accounts ?? 0),
  },
  {
    key: "journals",
    header: "Asientos",
    cell: (c) => String(c._count?.journals ?? 0),
    sortValue: (c) => c._count?.journals ?? 0,
    filterValue: (c) => String(c._count?.journals ?? 0),
  },
];

function mapSavedPresetLine(l: NonNullable<CompanyRow["presetLines"]>[number]): CompanyResolvedPresetLine {
  const mode = l.mode as CompanyPresetModeValue;
  const role = l.role as CompanyPresetRoleValue;
  const family = (l.family || "COMMON") as CompanyPresetFamilyValue;
  const tpl = findCompanyPresetTemplate(mode, role, family);
  return {
    mode,
    role,
    family,
    label: tpl?.label || companyRoleLabel(role, mode),
    accountId: l.accountId,
    account: l.account,
    locked: l.locked,
    sortOrder: l.sortOrder,
    sampleDebit: Number(l.sampleDebit) || 0,
    sampleCredit: Number(l.sampleCredit) || 0,
  };
}

function presetsFromCompany(
  company: CompanyRow,
  accounts: AccountOpt[],
): CompanyResolvedPresetLine[] {
  const saved = company.presetLines || [];
  const saleSaved = saved.filter(
    (l) => l.mode === "SALE_CASH" || l.mode === "SALE_CREDIT",
  );
  const purchaseSaved = saved.filter(
    (l) => l.mode === "PURCHASE_CASH" || l.mode === "PURCHASE_CREDIT",
  );

  const sale = saleSaved.length
    ? saleSaved.map(mapSavedPresetLine)
    : resolveSalePresetTemplates(accounts);
  const purchase = purchaseSaved.length
    ? purchaseSaved.map(mapSavedPresetLine)
    : resolvePurchasePresetTemplates(accounts);

  return [...sale, ...purchase];
}

const companyFieldLabels: Record<string, string> = {
  ruc: "R.U.C.",
  legalName: "Razón social",
  tradeName: "Nombre fantasía",
  personType: "Persona",
  address: "Dirección",
  city: "Ciudad",
  phone: "Teléfono",
  email: "Correo electrónico",
  activity: "Actividad",
  groupName: "Grupo",
  vatWithholder: "Agente de retención",
  exporter: "Exportador",
  logoDataUrl: "Logo",
  representativeDocument: "Documento del representante",
  representativeName: "Nombre del representante",
  accountantDocument: "Documento del contador",
  accountantName: "Nombre del contador",
  auditorDocument: "Documento del auditor",
  auditorName: "Nombre del auditor",
  dnitCotizacionesUrl: "URL de cotizaciones DNIT",
  fixedAssetsBranchCode: "Rama de bienes de uso",
  fixedAssetCodePrefix: "Prefijo de bienes de uso",
  fixedAssetCodeDigits: "Dígitos de bienes de uso",
  purchaseCreditDiscountAccountId: "Cuenta de descuento de compras",
  saleCreditDiscountAccountId: "Cuenta de descuento de ventas",
  establishments: "Establecimientos",
};

function CompanyEditor({
  initial,
  accounts: existingAccounts,
  parties,
  onSaved,
  onCancel,
}: {
  initial?: CompanyRow | null;
  accounts: AccountOpt[];
  parties: PartyOpt[];
  onSaved: (company: CompanyRow) => void;
  onCancel: () => void;
}) {
  const isExisting = Boolean(initial?.id);
  const [tab, setTab] = useState("datos");
  const [ventaSub, setVentaSub] = useState<"contado" | "credito">("contado");
  const [compraSub, setCompraSub] = useState<"contado" | "credito">("contado");
  const { showAlert } = useAppAlert();
  const editorRef = useRef<HTMLDivElement>(null);
  const [focusField, setFocusField] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [pointsFor, setPointsFor] = useState<number | null>(null);
  const [partyLookup, setPartyLookup] = useState<
    null | "representative" | "accountant" | "auditor"
  >(null);

  const [form, setForm] = useState({
    legalName: initial?.legalName || "",
    tradeName: initial?.tradeName || "",
    ruc: initial?.ruc || "",
    personType: (initial?.personType || "LEGAL") as "NATURAL" | "LEGAL",
    address: initial?.address || "",
    city: initial?.city || "Asunción",
    phone: initial?.phone || "",
    email: initial?.email || "",
    activity: (initial?.activity || DEFAULT_COMPANY_ACTIVITY) as CompanyActivity,
    vatWithholder: Boolean(initial?.vatWithholder),
    exporter: Boolean(initial?.exporter),
    groupName: initial?.groupName || "PREDETERMINADO",
    logoDataUrl: initial?.logoDataUrl || "",
    representativeDocument: initial?.representativeDocument || "",
    representativeName: initial?.representativeName || "",
    accountantDocument: initial?.accountantDocument || "",
    accountantName: initial?.accountantName || "",
    auditorDocument: initial?.auditorDocument || "",
    auditorName: initial?.auditorName || "",
    dnitCotizacionesUrl: initial?.dnitCotizacionesUrl || "",
    fixedAssetsBranchCode: initial?.fixedAssetsBranchCode || "01.02.04",
    fixedAssetCodePrefix: initial?.fixedAssetCodePrefix ?? "AF",
    fixedAssetCodeDigits: String(initial?.fixedAssetCodeDigits ?? 8),
    purchaseCreditDiscountAccountId: initial?.purchaseCreditDiscountAccountId || "",
    saleCreditDiscountAccountId: initial?.saleCreditDiscountAccountId || "",
  });

  const [plan, setPlan] = useState<{ activity: CompanyActivity; accounts: AccountOpt[]; name: string } | null>(null);
  const [planError, setPlanError] = useState("");
  const accounts = isExisting ? existingAccounts : plan?.accounts ?? [];
  const planReady = isExisting || plan?.activity === form.activity;

  const [presets, setPresets] = useState<CompanyResolvedPresetLine[]>(() =>
    initial
      ? presetsFromCompany(initial, accounts)
      : [
          ...resolveSalePresetTemplates(accounts),
          ...resolvePurchasePresetTemplates(accounts),
        ],
  );

  const [establishments, setEstablishments] = useState<EstDraft[]>(() => {
    if (initial?.establishments?.length) {
      return initial.establishments.map((e) => ({
        id: e.id,
        number: e.number,
        description: e.description,
        activity: e.activity || form.activity,
        active: e.active,
        points: e.points.map((p) => ({
          id: p.id,
          code: p.code,
          name: p.name,
          active: p.active,
        })),
      }));
    }
    return [
      {
        number: "001",
        description: "CENTRAL",
        activity: form.activity,
        active: true,
        points: [{ code: "001", name: "Punto principal", active: true }],
      },
    ];
  });

  const [estDraft, setEstDraft] = useState({
    number: "",
    description: "",
    activity: form.activity,
  });

  useEffect(() => {
    if (isExisting) return;
    const controller = new AbortController();
    const activity = form.activity;
    void fetch(`/api/companies?planForActivity=${encodeURIComponent(activity)}`, { signal: controller.signal })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "No se pudo cargar el plan de cuentas.");
        if (controller.signal.aborted) return;
        const planAccounts: AccountOpt[] = data.accounts;
        setPresets(resolveSalePresetTemplates(planAccounts).concat(resolvePurchasePresetTemplates(planAccounts)));
        setPlan({ activity, accounts: planAccounts, name: data.planName });
      })
      .catch((error: Error) => { if (!controller.signal.aborted) setPlanError(error.message); });
    return () => controller.abort();
  }, [form.activity, isExisting]);


  const saleCashLines = useMemo(
    () => companyPresetsForMode(presets, "SALE_CASH"),
    [presets],
  );
  const saleCreditLines = useMemo(
    () => companyPresetsForMode(presets, "SALE_CREDIT"),
    [presets],
  );
  const purchaseCashLines = useMemo(
    () => companyPresetsForMode(presets, "PURCHASE_CASH"),
    [presets],
  );
  const purchaseCreditLines = useMemo(
    () => companyPresetsForMode(presets, "PURCHASE_CREDIT"),
    [presets],
  );

  function changePresetAccount(lineKey: string, accountId: string) {
    const acc = accounts.find((a) => a.id === accountId) || null;
    setPresets((prev) =>
      prev.map((l) =>
        companyPresetLineKey(l) === lineKey
          ? { ...l, accountId, account: acc }
          : l,
      ),
    );
  }

  useEffect(() => {
    if (!focusField) return;
    const frame = requestAnimationFrame(() => {
      const input = editorRef.current?.querySelector<HTMLElement>(
        `[name="${CSS.escape(focusField)}"]`,
      );
      input?.focus();
      setFocusField(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusField, tab]);

  async function showCompanyError(message: string, field?: string) {
    const label = field ? companyFieldLabels[field] : undefined;
    await showAlert(label ? `${label}: ${message}` : message, {
      title: "Revisá los datos de la empresa",
      tone: "error",
    });
    if (field && label) {
      setTab(field === "establishments" ? "establecimientos" : "datos");
      setFocusField(field);
    }
  }

  function onLogoFile(file: File | null) {
    if (!file) {
      setForm((f) => ({ ...f, logoDataUrl: "" }));
      return;
    }
    if (file.size > 250_000) {
      void showCompanyError("El archivo debe pesar menos de 250 KB.", "logoDataUrl");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setForm((f) => ({ ...f, logoDataUrl: String(reader.result || "") }));
    };
    reader.readAsDataURL(file);
  }

  function addEstablishment() {
    if (!estDraft.number.trim() || !estDraft.description.trim()) return;
    setEstablishments((prev) => [
      ...prev,
      {
        number: estDraft.number.trim(),
        description: estDraft.description.trim(),
        activity: estDraft.activity,
        active: true,
        points: [{ code: "001", name: "Punto principal", active: true }],
      },
    ]);
    setEstDraft({ number: "", description: "", activity: form.activity });
  }

  async function save() {
    if (!form.ruc.trim()) {
      await showCompanyError("Ingresá el R.U.C. de la empresa.", "ruc");
      return;
    }
    if (form.legalName.trim().length < 2) {
      await showCompanyError("Ingresá la razón social (mínimo 2 caracteres).", "legalName");
      return;
    }
    const digits = Number(form.fixedAssetCodeDigits);
    if (!/^[a-z0-9]{1,16}$/i.test(form.fixedAssetCodePrefix.trim())) {
      await showCompanyError("Ingresá de 1 a 16 letras o números.", "fixedAssetCodePrefix");
      return;
    }
    if (!Number.isInteger(digits) || digits < 1 || digits > 12) {
      await showCompanyError("Ingresá un número entero entre 1 y 12.", "fixedAssetCodeDigits");
      return;
    }
    setSaving(true);
    const payload = {
      ...form,
      legalName: form.legalName.trim(),
      tradeName: form.tradeName.trim(),
      email: form.email.trim(),
      logoDataUrl: form.logoDataUrl || null,
      dnitCotizacionesUrl: form.dnitCotizacionesUrl.trim() || null,
      fixedAssetCodePrefix: form.fixedAssetCodePrefix.trim().toUpperCase(),
      fixedAssetCodeDigits: digits,
      fixedAssetsBranchCode: form.fixedAssetsBranchCode.trim() || "01.02.04",
      purchaseCreditDiscountAccountId: form.purchaseCreditDiscountAccountId || null,
      saleCreditDiscountAccountId: form.saleCreditDiscountAccountId || null,
      presets: presets
        .filter((p) => p.accountId)
        .map((p) => ({
          mode: p.mode,
          role: p.role,
          family: p.family,
          accountId: p.accountId,
          locked: p.locked,
          sortOrder: p.sortOrder,
          sampleDebit: p.sampleDebit,
          sampleCredit: p.sampleCredit,
        })),
      ...(!isExisting && {
        presetAccounts: presets.filter((line) => line.account).map((line) => ({
          mode: line.mode, role: line.role, family: line.family, code: line.account!.code,
        })),
        discountAccountCodes: {
          purchase: form.purchaseCreditDiscountAccountId,
          sale: form.saleCreditDiscountAccountId,
        },
      }),
      establishments: establishments.map((e) => ({
        id: e.id,
        number: e.number,
        description: e.description,
        activity: e.activity,
        active: e.active,
        points: e.points,
      })),
    };

    try {
      const res = await fetch(
        isExisting ? `/api/companies/${initial!.id}` : "/api/companies",
        {
          method: isExisting ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        await showCompanyError(data.error || `No se pudo guardar (HTTP ${res.status}).`, data.field);
        return;
      }
      onSaved(data.company as CompanyRow);
    } catch {
      await showCompanyError("No se pudo completar la solicitud. Verificá la conexión y volvé a intentar.");
    } finally {
      setSaving(false);
    }
  }

  const pointsEst =
    pointsFor !== null ? establishments[pointsFor] : null;

  return (
    <RecordFormShell
      badge={isExisting ? `Empresa - ${initial?.legalName}` : "Nueva empresa"}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "establecimientos", label: "Establecimientos" },
        { id: "asiento-venta", label: "Asiento Venta" },
        { id: "asiento-compra", label: "Asiento Compra" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      actions={
        <>
          <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>
            Cancelar
          </Button>
          <Button
            type="button"
            disabled={saving || !planReady}
            className="bg-teal-700 text-white hover:bg-teal-600"
            onClick={() => void save()}
          >
            {saving ? "Guardando…" : "Guardar"}
          </Button>
        </>
      }
    >
      <div ref={editorRef} className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {!planReady && <p role="status" className="mb-3 text-sm">{planError || "Cargando plan de cuentas…"}</p>}

        {tab === "datos" && (
          <div className="overflow-auto">
            <div className="mb-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_11rem]">
              <div className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-end gap-4">
                  <div>
                    <Label>R.U.C.</Label>
                    <Input
                      className="mt-1 w-40 font-mono"
                      name="ruc"
                      value={form.ruc}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, ruc: e.target.value }))
                      }
                      required
                    />
                  </div>
                  <div>
                    <Label>Persona</Label>
                    <div className="mt-1 flex gap-3 text-sm">
                      {(
                        [
                          ["NATURAL", "Física"],
                          ["LEGAL", "Jurídica"],
                        ] as const
                      ).map(([value, label]) => (
                        <label key={value} className="flex items-center gap-1.5">
                          <input
                            type="radio"
                            name="personType"
                            checked={form.personType === value}
                            onChange={() =>
                              setForm((f) => ({ ...f, personType: value }))
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
                <div>
                  <Label>Razón social</Label>
                  <Input
                    className="mt-1"
                    name="legalName"
                    value={form.legalName}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, legalName: e.target.value }))
                    }
                    required
                  />
                </div>
                <div>
                  <Label>Nombre fantasía</Label>
                  <Input
                    className="mt-1"
                    name="tradeName"
                    value={form.tradeName}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, tradeName: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <Label>Dirección</Label>
                  <Input
                    className="mt-1"
                    name="address"
                    value={form.address}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, address: e.target.value }))
                    }
                  />
                </div>
                <div className="flex flex-wrap gap-4">
                  <div>
                    <Label>Ciudad</Label>
                    <Input
                      className="mt-1 w-44"
                      name="city"
                      value={form.city}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, city: e.target.value }))
                      }
                    />
                  </div>
                  <div>
                    <Label>Teléfono</Label>
                    <Input
                      className="mt-1 w-44"
                      name="phone"
                      value={form.phone}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, phone: e.target.value }))
                      }
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-6 text-sm">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="vatWithholder"
                      checked={form.vatWithholder}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          vatWithholder: e.target.checked,
                        }))
                      }
                    />
                    Retentor de I.V.A.
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="exporter"
                      checked={form.exporter}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, exporter: e.target.checked }))
                      }
                    />
                    Exportador
                  </label>
                </div>
                <div>
                  <Label>Correo</Label>
                  <Input
                    className="mt-1"
                    type="email"
                    name="email"
                    value={form.email}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, email: e.target.value }))
                    }
                  />
                </div>
                <div className="flex flex-wrap gap-4">
                  <div>
                    <Label>Grupo</Label>
                    <select
                      className="mt-1 h-8 w-48 rounded-lg border border-black/10 bg-white px-2 text-sm"
                      name="groupName"
                      value={form.groupName}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, groupName: e.target.value }))
                      }
                    >
                      {COMPANY_GROUPS.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <Label>Actividad / régimen</Label>
                    <select
                      className="mt-1 h-8 w-56 rounded-lg border border-black/10 bg-white px-2 text-sm"
                      name="activity"
                      value={form.activity}
                      onChange={(e) => {
                        const activity = e.target.value as CompanyActivity;
                        setPlanError("");
                        setForm((f) => isExisting ? { ...f, activity } : {
                          ...f, activity, purchaseCreditDiscountAccountId: "", saleCreditDiscountAccountId: "",
                        });
                      }}
                    >
                      {COMPANY_ACTIVITIES.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                    {!isExisting && planReady && <p className="mt-1 text-xs text-muted-foreground">{plan?.name}</p>}

                  </div>
                </div>
                <div>
                  <Label>URL cotizaciones DNIT</Label>
                  <Input
                    className="mt-1 w-full max-w-xl"
                    type="url"
                    placeholder="https://www.dnit.gov.py/web/portal-institucional/cotizaciones"
                    name="dnitCotizacionesUrl"
                    value={form.dnitCotizacionesUrl}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        dnitCotizacionesUrl: e.target.value,
                      }))
                    }
                  />
                  <p className="mt-1 text-[11px] text-black/45">
                    Vacío = portal oficial DNIT. Cambiala solo si la DNIT muda el enlace.
                  </p>
                </div>
                <div>
                  <Label>Rama activos fijos (plan)</Label>
                  <Input
                    className="mt-1 w-40 font-mono text-[12px]"
                    placeholder="01.02.04"
                    name="fixedAssetsBranchCode"
                    value={form.fixedAssetsBranchCode}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        fixedAssetsBranchCode: e.target.value,
                      }))
                    }
                  />
                  <p className="mt-1 max-w-md text-[11px] text-black/45">
                    Mayorizador RG 49/14: 01.02.04 PROPIEDAD, PLANTA Y EQUIPO. Filtra las
                    cuentas del maestro Grupos de bienes.
                  </p>
                </div>
                <div>
                  <Label htmlFor="fixedAssetCodePrefix">Prefijo de bienes de uso</Label>
                  <Input id="fixedAssetCodePrefix" className="mt-1 w-40 font-mono" maxLength={16}
                    name="fixedAssetCodePrefix"
                    value={form.fixedAssetCodePrefix}
                    onChange={(event) => setForm((previous) => ({ ...previous, fixedAssetCodePrefix: event.target.value.toUpperCase() }))} />
                </div>
                <div>
                  <Label htmlFor="fixedAssetCodeDigits">Dígitos de bienes de uso</Label>
                  <Input id="fixedAssetCodeDigits" className="mt-1 w-24" type="number" min={1} max={12} step={1}
                    name="fixedAssetCodeDigits"
                    value={form.fixedAssetCodeDigits}
                    onChange={(event) => setForm((previous) => ({ ...previous, fixedAssetCodeDigits: event.target.value }))} />
                </div>
                <div>
                  <Label>Cuenta descuento N.C. compras</Label>
                  <select
                    className="mt-1 h-8 w-full max-w-md rounded-lg border border-black/10 bg-white px-2 text-sm"
                    name="purchaseCreditDiscountAccountId"
                    value={form.purchaseCreditDiscountAccountId}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        purchaseCreditDiscountAccountId: e.target.value,
                      }))
                    }
                  >
                    <option value="">Sin cuenta</option>
                    {accounts
                      .filter((a) => !a.type || a.type === "IMPUTABLE")
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} · {a.name}
                        </option>
                      ))}
                  </select>
                  <p className="mt-1 max-w-md text-[11px] text-black/45">
                    Cuenta de ganancia, por ejemplo DESCUENTOS OBTENIDOS. La nota de
                    crédito por descuento la acredita en lugar de la cuenta de mercadería.
                  </p>
                </div>
                <div>
                  <Label>Cuenta descuento N.C. ventas</Label>
                  <select
                    className="mt-1 h-8 w-full max-w-md rounded-lg border border-black/10 bg-white px-2 text-sm"
                    name="saleCreditDiscountAccountId"
                    value={form.saleCreditDiscountAccountId}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        saleCreditDiscountAccountId: e.target.value,
                      }))
                    }
                  >
                    <option value="">Sin cuenta</option>
                    {accounts
                      .filter((a) => !a.type || a.type === "IMPUTABLE")
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.code} · {a.name}
                        </option>
                      ))}
                  </select>
                  <p className="mt-1 max-w-md text-[11px] text-black/45">
                    Cuenta de pérdida, por ejemplo DESCUENTOS CONCEDIDOS. La nota de
                    crédito de venta por descuento la debita en lugar de la cuenta de ingresos.
                  </p>
                </div>
              </div>

              <div className="w-44 shrink-0 space-y-2">
                <div className="flex aspect-square items-center justify-center overflow-hidden rounded-xl border border-dashed border-black/20 bg-black/[0.02] text-center text-[11px] text-black/40">
                  {form.logoDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={form.logoDataUrl}
                      alt="Logo"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    "Su Logo aquí"
                  )}
                </div>
                <label className="inline-flex h-8 cursor-pointer focus-within:ring-2 focus-within:ring-teal-700 items-center justify-center rounded-md border border-black/10 bg-white px-2 text-[12px] hover:bg-black/[0.03]">
                  Subir
                  <input
                    type="file"
                    name="logoDataUrl"
                    accept="image/*"
                    className="sr-only"
                    onChange={(e) => onLogoFile(e.target.files?.[0] || null)}
                  />
                </label>
              </div>
            </div>

            {(
              [
                ["representative", "Representante", "representativeDocument", "representativeName"],
                ["accountant", "Contador", "accountantDocument", "accountantName"],
                ["auditor", "Auditor", "auditorDocument", "auditorName"],
              ] as const
            ).map(([key, label, docKey, nameKey]) => (
              <div key={key} className="mb-3 flex flex-wrap items-end gap-2">
                <div>
                  <Label>{label}</Label>
                  <Input
                    className="mt-1 w-36 font-mono text-[12px]"
                    placeholder="Documento"
                    name={docKey}
                    value={form[docKey]}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, [docKey]: e.target.value }))
                    }
                  />
                </div>
                <Input
                  className="w-64"
                  placeholder="Nombre"
                  name={nameKey}
                  value={form[nameKey]}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, [nameKey]: e.target.value }))
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-8"
                  onClick={() => setPartyLookup(key)}
                >
                  Buscar
                </Button>
              </div>
            ))}
          </div>
        )}

        {tab === "establecimientos" && (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
            <div className="flex shrink-0 flex-wrap items-end gap-2">
              <div>
                <Label>Actividad</Label>
                <select
                  className="mt-1 h-8 w-48 rounded-lg border border-black/10 bg-white px-2 text-sm"
                  value={estDraft.activity}
                  onChange={(e) =>
                    setEstDraft((d) => ({
                      ...d,
                      activity: e.target.value as CompanyActivity,
                    }))
                  }
                >
                  {COMPANY_ACTIVITIES.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label>Nº establecimiento</Label>
                <Input
                  className="mt-1 w-28"
                  name="establishments"
                  value={estDraft.number}
                  onChange={(e) =>
                    setEstDraft((d) => ({ ...d, number: e.target.value }))
                  }
                />
              </div>
              <div className="min-w-[12rem] flex-1">
                <Label>Descripción</Label>
                <Input
                  className="mt-1"
                  value={estDraft.description}
                  onChange={(e) =>
                    setEstDraft((d) => ({ ...d, description: e.target.value }))
                  }
                />
              </div>
              <Button type="button" className="h-8 bg-teal-700 text-white" onClick={addEstablishment}>
                +
              </Button>
            </div>

            <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-black/10">
              <table className="w-full text-left text-[12px]">
                <thead className="sticky top-0 bg-[oklch(0.94_0.02_210)]">
                  <tr>
                    <th className="px-2 py-1.5">Actividad</th>
                    <th className="px-2 py-1.5">Número</th>
                    <th className="px-2 py-1.5">Descripción</th>
                    <th className="px-2 py-1.5">Situación</th>
                    <th className="px-2 py-1.5">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {establishments.map((est, i) => (
                    <tr key={`${est.number}-${i}`} className="border-t border-black/5">
                      <td className="px-2 py-1.5">{est.activity || "—"}</td>
                      <td className="px-2 py-1.5 font-mono">{est.number}</td>
                      <td className="px-2 py-1.5">{est.description}</td>
                      <td className="px-2 py-1.5">
                        {est.active ? "Activo" : "Deshabilitado"}
                      </td>
                      <td className="px-2 py-1.5">
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className="rounded border border-black/10 p-1 hover:bg-teal-50"
                            title="Puntos de expedición"
                            onClick={() => setPointsFor(i)}
                          >
                            <Settings2 className="size-3.5" />
                          </button>
                          <Button
                            type="button"
                            variant="outline"
                            className="h-7 px-2 text-[11px]"
                            onClick={() =>
                              setEstablishments((prev) =>
                                prev.map((e, idx) =>
                                  idx === i ? { ...e, active: !e.active } : e,
                                ),
                              )
                            }
                          >
                            {est.active ? "Deshabilitar" : "Habilitar"}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {pointsEst && pointsFor !== null && (
              <div className="shrink-0 rounded-xl border border-black/10 bg-white p-3">
                <div className="mb-2 flex items-center justify-between">
                  <h4 className="text-sm font-semibold">
                    Puntos de expedición · {pointsEst.number} {pointsEst.description}
                  </h4>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-7"
                    onClick={() => setPointsFor(null)}
                  >
                    Cerrar
                  </Button>
                </div>
                <div className="space-y-2">
                  {pointsEst.points.map((p, pi) => (
                    <div key={pi} className="flex flex-wrap gap-2">
                      <Input
                        className="w-24"
                        value={p.code}
                        onChange={(e) =>
                          setEstablishments((prev) =>
                            prev.map((est, idx) =>
                              idx === pointsFor
                                ? {
                                    ...est,
                                    points: est.points.map((pt, j) =>
                                      j === pi
                                        ? { ...pt, code: e.target.value }
                                        : pt,
                                    ),
                                  }
                                : est,
                            ),
                          )
                        }
                      />
                      <Input
                        className="min-w-[12rem] flex-1"
                        value={p.name}
                        onChange={(e) =>
                          setEstablishments((prev) =>
                            prev.map((est, idx) =>
                              idx === pointsFor
                                ? {
                                    ...est,
                                    points: est.points.map((pt, j) =>
                                      j === pi
                                        ? { ...pt, name: e.target.value }
                                        : pt,
                                    ),
                                  }
                                : est,
                            ),
                          )
                        }
                      />
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="outline"
                    className="h-8"
                    onClick={() =>
                      setEstablishments((prev) =>
                        prev.map((est, idx) =>
                          idx === pointsFor
                            ? {
                                ...est,
                                points: [
                                  ...est.points,
                                  {
                                    code: String(est.points.length + 1).padStart(3, "0"),
                                    name: "Nuevo punto",
                                    active: true,
                                  },
                                ],
                              }
                            : est,
                        ),
                      )
                    }
                  >
                    + Punto
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "asiento-venta" && planReady && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <NestedModeTabs
              value={ventaSub}
              onChange={(v) => setVentaSub(v as "contado" | "credito")}
              options={[...MODE_SUBTABS]}
            />
            {ventaSub === "contado" ? (
              <PresetLinesGrid
                title="Asientos Predefinidos para Ventas al Contado"
                description="Se precargarán al cargar una venta al contado."
                lines={saleCashLines}
                accounts={accounts}
                editable
                roleLabel={(role, line) =>
                  line.label ||
                  companyRoleLabel(role as CompanyPresetRoleValue, "SALE_CASH")
                }
                onChangeAccount={changePresetAccount}
                lineKey={(l) =>
                  companyPresetLineKey(l as CompanyResolvedPresetLine)
                }
              />
            ) : (
              <PresetLinesGrid
                title="Asientos Predefinidos para Ventas a Crédito"
                description="Se precargarán al cargar una venta a crédito."
                lines={saleCreditLines}
                accounts={accounts}
                editable
                roleLabel={(role, line) =>
                  line.label ||
                  companyRoleLabel(
                    role as CompanyPresetRoleValue,
                    "SALE_CREDIT",
                  )
                }
                onChangeAccount={changePresetAccount}
                lineKey={(l) =>
                  companyPresetLineKey(l as CompanyResolvedPresetLine)
                }
              />
            )}
          </div>
        )}

        {tab === "asiento-compra" && planReady && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <NestedModeTabs
              value={compraSub}
              onChange={(v) => setCompraSub(v as "contado" | "credito")}
              options={[...MODE_SUBTABS]}
            />
            {compraSub === "contado" ? (
              <PresetLinesGrid
                title="Asientos Predefinidos para Compras al Contado"
                description="Mercaderías y gastos (cada neto con su IVA). Base para proponer asientos en Personas / compras."
                lines={purchaseCashLines}
                accounts={accounts}
                editable
                roleLabel={(role, line) =>
                  line.label ||
                  companyRoleLabel(
                    role as CompanyPresetRoleValue,
                    "PURCHASE_CASH",
                  )
                }
                onChangeAccount={changePresetAccount}
                lineKey={(l) =>
                  companyPresetLineKey(l as CompanyResolvedPresetLine)
                }
              />
            ) : (
              <PresetLinesGrid
                title="Asientos Predefinidos para Compras a Crédito"
                description="Mercaderías y gastos (cada neto con su IVA). Base para proponer asientos en Personas / compras."
                lines={purchaseCreditLines}
                accounts={accounts}
                editable
                roleLabel={(role, line) =>
                  line.label ||
                  companyRoleLabel(
                    role as CompanyPresetRoleValue,
                    "PURCHASE_CREDIT",
                  )
                }
                onChangeAccount={changePresetAccount}
                lineKey={(l) =>
                  companyPresetLineKey(l as CompanyResolvedPresetLine)
                }
              />
            )}
          </div>
        )}
      </div>

      <RecordFinderModal
        open={Boolean(partyLookup)}
        onOpenChange={(open) => {
          if (!open) setPartyLookup(null);
        }}
        rows={parties}
        getRowId={(p) => p.id}
        onSelect={(p) => {
          if (partyLookup === "representative") {
            setForm((f) => ({
              ...f,
              representativeDocument: p.document,
              representativeName: p.name,
            }));
          } else if (partyLookup === "accountant") {
            setForm((f) => ({
              ...f,
              accountantDocument: p.document,
              accountantName: p.name,
            }));
          } else if (partyLookup === "auditor") {
            setForm((f) => ({
              ...f,
              auditorDocument: p.document,
              auditorName: p.name,
            }));
          }
          setPartyLookup(null);
        }}
        columns={[
          {
            key: "document",
            header: "Documento",
            value: (p) => p.document,
            className: "font-mono",
          },
          { key: "name", header: "Nombre", value: (p) => p.name },
        ]}
      />
    </RecordFormShell>
  );
}

function CompanyFormView({
  company: initial,
  accounts,
  parties,
  onActivate,
  onChanged,
  onNew,
}: {
  company: CompanyRow;
  accounts: AccountOpt[];
  parties: PartyOpt[];
  onActivate: (id: string) => void;
  onChanged: () => void;
  onNew: () => void;
}) {
  const { closeWindow } = useWindowManager();
  const [company, setCompany] = useState(initial);
  const [tab, setTab] = useState("datos");
  const [ventaSub, setVentaSub] = useState<"contado" | "credito">("contado");
  const [compraSub, setCompraSub] = useState<"contado" | "credito">("contado");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const journals = company._count?.journals ?? 0;
  const accountsCount = company._count?.accounts ?? 0;
  const canDelete = journals === 0;

  const presets = useMemo(
    () => presetsFromCompany(company, accounts),
    [company, accounts],
  );
  const saleCashLines = useMemo(
    () => companyPresetsForMode(presets, "SALE_CASH"),
    [presets],
  );
  const saleCreditLines = useMemo(
    () => companyPresetsForMode(presets, "SALE_CREDIT"),
    [presets],
  );
  const purchaseCashLines = useMemo(
    () => companyPresetsForMode(presets, "PURCHASE_CASH"),
    [presets],
  );
  const purchaseCreditLines = useMemo(
    () => companyPresetsForMode(presets, "PURCHASE_CREDIT"),
    [presets],
  );

  async function reload() {
    const res = await fetch(`/api/companies/${company.id}`);
    const data = await res.json();
    if (res.ok && data.company) setCompany(data.company);
  }

  async function remove() {
    if (!window.confirm(`¿Eliminar ${company.legalName}?`)) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/companies/${company.id}`, { method: "DELETE" });
    const data = await res.json();
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "No se pudo eliminar");
      return;
    }
    closeWindow(`empresa-${company.id}`);
    onChanged();
  }

  if (editing) {
    return (
      <CompanyEditor
        initial={company}
        accounts={accounts}
        parties={parties}
        onCancel={() => {
          void reload().then(() => setEditing(false));
        }}
        onSaved={(saved) => {
          setCompany(saved);
          setEditing(false);
          onChanged();
        }}
      />
    );
  }

  return (
    <RecordFormShell
      badge={`Empresa - ${company.legalName}`}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "establecimientos", label: "Establecimientos" },
        { id: "asiento-venta", label: "Asiento Venta" },
        { id: "asiento-compra", label: "Asiento Compra" },
        { id: "resumen", label: "Resumen" },
        { id: "auditoria", label: "Auditoría" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      onBack={() => closeWindow(`empresa-${company.id}`)}
      onNew={onNew}
      onEdit={() => setEditing(true)}
      onDelete={() => void remove()}
      deleteDisabled={!canDelete || busy}
      actions={
        <Button
          type="button"
          onClick={() => void onActivate(company.id)}
          className="bg-teal-700 text-white hover:bg-teal-600"
        >
          Activar empresa
        </Button>
      }
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {error && (
          <p className="mb-3 shrink-0 text-sm text-rose-600">{error}</p>
        )}
        {tab === "datos" && (
          <div className="overflow-auto">
            <div className="mb-4 flex gap-4">
              <FormFieldGrid>
                <FormField label="R.U.C." width="sm">
                  {company.ruc}
                </FormField>
                <FormField label="Persona" width="sm">
                  {company.personType === "NATURAL" ? "Física" : "Jurídica"}
                </FormField>
                <FormField label="Razón social" width="xl">
                  {company.legalName}
                </FormField>
                <FormField label="Nombre fantasía" width="lg">
                  {company.tradeName || "—"}
                </FormField>
                <FormField label="Dirección" width="xl">
                  {company.address || "—"}
                </FormField>
                <FormField label="Ciudad" width="md">
                  {company.city || "—"}
                </FormField>
                <FormField label="Teléfono" width="sm">
                  {company.phone || "—"}
                </FormField>
                <FormField label="Retentor de I.V.A." width="sm">
                  {company.vatWithholder ? "Sí" : "No"}
                </FormField>
                <FormField label="Exportador" width="sm">
                  {company.exporter ? "Sí" : "No"}
                </FormField>
                <FormField label="Correo" width="lg">
                  {company.email || "—"}
                </FormField>
                <FormField label="Grupo" width="md">
                  {company.groupName || "PREDETERMINADO"}
                </FormField>
                <FormField label="Actividad / régimen" width="md">
                  {company.activity || "—"}
                </FormField>
                <FormField label="URL cotizaciones DNIT" width="xl">
                  {company.dnitCotizacionesUrl || "Portal oficial (default)"}
                </FormField>
                <FormField label="Rama activos fijos" width="sm">
                  {company.fixedAssetsBranchCode || "01.02.04"}
                </FormField>
                <FormField label="Prefijo de bienes de uso" width="sm">
                  {company.fixedAssetCodePrefix ?? "AF"}
                </FormField>
                <FormField label="Dígitos de bienes de uso" width="sm">
                  {company.fixedAssetCodeDigits ?? 8}
                </FormField>
                <FormField label="Cuenta descuento N.C. compras" width="xl">
                  {company.purchaseCreditDiscountAccount
                    ? `${company.purchaseCreditDiscountAccount.code} · ${company.purchaseCreditDiscountAccount.name}`
                    : "—"}
                </FormField>
                <FormField label="Cuenta descuento N.C. ventas" width="xl">
                  {company.saleCreditDiscountAccount
                    ? `${company.saleCreditDiscountAccount.code} · ${company.saleCreditDiscountAccount.name}`
                    : "—"}
                </FormField>
                <FormField label="Representante" width="xl">
                  {company.representativeName
                    ? `${company.representativeDocument || ""} · ${company.representativeName}`
                    : "—"}
                </FormField>
                <FormField label="Contador" width="xl">
                  {company.accountantName
                    ? `${company.accountantDocument || ""} · ${company.accountantName}`
                    : "—"}
                </FormField>
                <FormField label="Auditor" width="xl">
                  {company.auditorName
                    ? `${company.auditorDocument || ""} · ${company.auditorName}`
                    : "—"}
                </FormField>
                <FormField label="Activo" width="xs">
                  {company.active === false ? "No" : "Sí"}
                </FormField>
              </FormFieldGrid>
              <div className="h-36 w-36 shrink-0 overflow-hidden rounded-xl border border-black/10 bg-black/[0.02]">
                {company.logoDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={company.logoDataUrl}
                    alt="Logo"
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-[11px] text-black/35">
                    Sin logo
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
        {tab === "establecimientos" && (
          <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-black/10">
            <table className="w-full text-left text-[12px]">
              <thead className="sticky top-0 bg-[oklch(0.94_0.02_210)]">
                <tr>
                  <th className="px-2 py-1.5">Actividad</th>
                  <th className="px-2 py-1.5">Número</th>
                  <th className="px-2 py-1.5">Descripción</th>
                  <th className="px-2 py-1.5">Situación</th>
                  <th className="px-2 py-1.5">Puntos</th>
                </tr>
              </thead>
              <tbody>
                {(company.establishments || []).map((est) => (
                  <tr key={est.id} className="border-t border-black/5">
                    <td className="px-2 py-1.5">{est.activity || "—"}</td>
                    <td className="px-2 py-1.5 font-mono">{est.number}</td>
                    <td className="px-2 py-1.5">{est.description}</td>
                    <td className="px-2 py-1.5">
                      {est.active ? "Activo" : "Deshabilitado"}
                    </td>
                    <td className="px-2 py-1.5 text-black/60">
                      {est.points
                        .map((p) => `${p.code} ${p.name}`)
                        .join(" · ") || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {tab === "asiento-venta" && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <NestedModeTabs
              value={ventaSub}
              onChange={(v) => setVentaSub(v as "contado" | "credito")}
              options={[...MODE_SUBTABS]}
            />
            {ventaSub === "contado" ? (
              <PresetLinesGrid
                title="Asientos Predefinidos para Ventas al Contado"
                description="Se precargarán al cargar una venta al contado."
                lines={saleCashLines}
                accounts={accounts}
                editable={false}
                roleLabel={(role, line) =>
                  line.label ||
                  companyRoleLabel(role as CompanyPresetRoleValue, "SALE_CASH")
                }
                onChangeAccount={() => undefined}
              />
            ) : (
              <PresetLinesGrid
                title="Asientos Predefinidos para Ventas a Crédito"
                description="Se precargarán al cargar una venta a crédito."
                lines={saleCreditLines}
                accounts={accounts}
                editable={false}
                roleLabel={(role, line) =>
                  line.label ||
                  companyRoleLabel(
                    role as CompanyPresetRoleValue,
                    "SALE_CREDIT",
                  )
                }
                onChangeAccount={() => undefined}
              />
            )}
          </div>
        )}
        {tab === "asiento-compra" && (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <NestedModeTabs
              value={compraSub}
              onChange={(v) => setCompraSub(v as "contado" | "credito")}
              options={[...MODE_SUBTABS]}
            />
            {compraSub === "contado" ? (
              <PresetLinesGrid
                title="Asientos Predefinidos para Compras al Contado"
                description="Mercaderías y gastos con su IVA. Modelo de la empresa para compras."
                lines={purchaseCashLines}
                accounts={accounts}
                editable={false}
                roleLabel={(role, line) =>
                  line.label ||
                  companyRoleLabel(
                    role as CompanyPresetRoleValue,
                    "PURCHASE_CASH",
                  )
                }
                onChangeAccount={() => undefined}
              />
            ) : (
              <PresetLinesGrid
                title="Asientos Predefinidos para Compras a Crédito"
                description="Mercaderías y gastos con su IVA. Modelo de la empresa para compras."
                lines={purchaseCreditLines}
                accounts={accounts}
                editable={false}
                roleLabel={(role, line) =>
                  line.label ||
                  companyRoleLabel(
                    role as CompanyPresetRoleValue,
                    "PURCHASE_CREDIT",
                  )
                }
                onChangeAccount={() => undefined}
              />
            )}
          </div>
        )}
        {tab === "resumen" && (
          <FormFieldGrid>
            <FormField label="Cuentas del plan" width="sm">
              {accountsCount}
            </FormField>
            <FormField label="Asientos" width="sm">
              {journals}
            </FormField>
            <FormField label="Establecimientos" width="sm">
              {company.establishments?.length ?? 0}
            </FormField>
          </FormFieldGrid>
        )}
        {tab === "auditoria" && (
          <p className="text-sm text-black/50">
            Historial de cambios: próximo avance.
          </p>
        )}
      </div>
    </RecordFormShell>
  );
}

function EmpresasWorkspace() {
  const { companies, reload, setCompanyId, loading, error } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [filter, setFilter] = useState("");
  const [accounts, setAccounts] = useState<AccountOpt[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);

  async function loadLookups(companyId?: string) {
    const id = companyId || companies[0]?.id;
    if (!id) return;
    const [aRes, pRes] = await Promise.all([
      fetch(`/api/accounts?companyId=${id}`),
      fetch(`/api/parties?companyId=${id}`),
    ]);
    const aData = await aRes.json();
    const pData = await pRes.json();
    setAccounts(aData.accounts || []);
    setParties(pData.parties || []);
  }

  useEffect(() => {
    if (companies[0]?.id) void loadLookups(companies[0].id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companies]);

  function openCreate() {
    openWindow({
      id: "empresa-nueva",
      title: "Nueva empresa",
      kind: "form",
      content: (
        <CompanyEditor
          accounts={accounts}
          parties={parties}
          onCancel={() => closeWindow("empresa-nueva")}
          onSaved={() => {
            closeWindow("empresa-nueva");
            void reload();
          }}
        />
      ),
    });
  }

  async function openView(company: CompanyRow) {
    const [cRes, aRes, pRes] = await Promise.all([
      fetch(`/api/companies/${company.id}`),
      fetch(`/api/accounts?companyId=${company.id}`),
      fetch(`/api/parties?companyId=${company.id}`),
    ]);
    const cData = await cRes.json();
    const aData = await aRes.json();
    const pData = await pRes.json();
    const full = (cData.company || company) as CompanyRow;
    const nextAccounts = (aData.accounts || []) as AccountOpt[];
    const nextParties = (pData.parties || []) as PartyOpt[];
    setAccounts(nextAccounts);
    setParties(nextParties);
    openWindow({
      id: `empresa-${company.id}`,
      title: `Empresa - ${company.legalName}`,
      kind: "form",
      content: (
        <CompanyFormView
          company={full}
          accounts={nextAccounts}
          parties={nextParties}
          onActivate={setCompanyId}
          onChanged={() => void reload()}
          onNew={openCreate}
        />
      ),
    });
  }

  const q = filter.toLowerCase();
  const visible = companies.filter(
    (c) =>
      !q ||
      c.legalName.toLowerCase().includes(q) ||
      c.ruc.toLowerCase().includes(q) ||
      (c.activity || "").toLowerCase().includes(q),
  );

  if (loading) {
    return <div className="p-8 text-sm text-black/50">Cargando empresas…</div>;
  }

  return (
    <RecordsChrome
      title="Empresas"
      onNew={openCreate}
      newLabel="+ Nuevo"
      toolbar={
        <RecordsSearch
          placeholder="Razón social o RUC…"
          onSearch={setFilter}
        />
      }
    >
      {error && <p className="mb-3 text-sm text-rose-600">{error}</p>}
      <RecordsHint>
        Datos fiscales, establecimientos, puntos de expedición y asientos
        propuestos de venta. Eliminar: solo sin asientos.
      </RecordsHint>
      <RecordsTable
        columns={columns}
        rows={visible}
        onView={(c) => void openView(c)}
        canDelete={(row) => (row._count?.journals ?? 0) === 0}
        onDelete={(row) => {
          void (async () => {
            if (!window.confirm(`¿Eliminar ${row.legalName}?`)) return;
            const res = await fetch(`/api/companies/${row.id}`, {
              method: "DELETE",
            });
            const data = await res.json();
            if (!res.ok) {
              window.alert(data.error || "No se pudo eliminar");
              return;
            }
            closeWindow(`empresa-${row.id}`);
            void reload();
          })();
        }}
      />
    </RecordsChrome>
  );
}

export default function EmpresasPage() {
  const { openWindow } = useWindowManager();
  const router = useRouter();
  const [onboarding, setOnboarding] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/companies")
      .then(async (res) => {
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || "No se pudieron cargar las empresas.");
        if (!data.canCreateCompany) {
          router.replace("/app/seleccionar-empresa");
          return;
        }
        if (!data.activeCompanyId) {
          setOnboarding(true);
          return;
        }
        openWindow({
          id: "empresas-list",
          title: "Empresas",
          kind: "list",
          content: <EmpresasWorkspace />,
        });
        router.replace("/app");
      })
      .catch((cause: Error) => { if (!cancelled) setError(cause.message); });
    return () => { cancelled = true; };
  }, [openWindow, router]);

  if (onboarding) {
    return (
      <section aria-labelledby="first-company-title" className="flex h-full min-h-0 flex-col bg-background text-foreground">
        <header className="shrink-0 border-b border-border bg-white px-4 py-3">
          <h1 id="first-company-title" className="text-lg font-semibold">Nueva empresa</h1>
        </header>
        <div className="min-h-0 flex-1">
          <CompanyEditor
            accounts={[]}
            parties={[]}
            onCancel={() => router.replace("/app/seleccionar-empresa")}
            onSaved={() => router.replace("/app/seleccionar-empresa")}
          />
        </div>
      </section>
    );
  }
  return error ? <p role="alert" className="p-8">{error}</p> : null;
}
