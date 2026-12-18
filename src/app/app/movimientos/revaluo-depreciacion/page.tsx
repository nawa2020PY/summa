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
import { JournalStatusChecks } from "@/components/summa/status-checks";
import { useConfirmDialog } from "@/components/summa/confirm-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useActiveCompany } from "@/hooks/use-active-company";
import {
  applyRevaluationEdit,
  sumRevaluationLines,
  type RevaluationEditableField,
} from "@/lib/asset-revaluation";

type LineRow = {
  id?: string;
  assetId: string;
  groupName: string;
  code: string;
  description: string;
  purchaseDate: string | null;
  residualPercent: number;
  residualFiscal: number;
  residualAccounting: number;
  accountingLifeYears: number;
  yearsDepreciated: number;
  depreciationMonths?: number;
  fiscalLifeYears: number;
  remainingYears: number;
  netInitialFiscal: number;
  netInitialAccounting: number;
  coefficient: number;
  revaluedFiscal: number;
  revaluedAccounting: number;
  depreciationFiscal: number;
  depreciationAccounting: number;
  netFinalFiscal: number;
  netFinalAccounting: number;
};

type JournalLineView = {
  code: string;
  name: string;
  debit: number;
  credit: number;
};

type RevaluationRow = {
  id: string;
  formNumber: string;
  orderNumber: number;
  startDate: string;
  endDate: string;
  lines: LineRow[];
  totals: ReturnType<typeof sumRevaluationLines>;
  status?: "DRAFT" | "POSTED" | "VOID";
  journal?: {
    id: string | null;
    number: number | null;
    status: string;
    date: string;
    memo: string | null;
    lines: JournalLineView[];
  };
};

function statusLabel(status?: string) {
  if (status === "POSTED") return "Contabilizado";
  if (status === "VOID") return "Anulado";
  return "Borrador";
}

function proposedJournal(amount: number): JournalLineView[] {
  return [
    {
      code: "15.01",
      name: "Depreciaciones del ejercicio",
      debit: amount,
      credit: 0,
    },
    {
      code: "01.02.04.99",
      name: "(−) Depreciación acumulada",
      debit: 0,
      credit: amount,
    },
  ];
}

function formatGs(value: number) {
  return Math.round(value).toLocaleString("es-PY", {
    maximumFractionDigits: 0,
  });
}

function formatDate(value: string) {
  return value.split("-").reverse().join("/");
}

function formatCoefficient(value: number) {
  return value.toLocaleString("es-PY", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 8,
  });
}

function formatPercent(value: number) {
  return `${value.toLocaleString("es-PY", { maximumFractionDigits: 2 })}%`;
}

function parseCuadroNumber(raw: string): number {
  const value = raw.trim().replace(/\s/g, "");
  if (!value) return 0;
  if (value.includes(",")) {
    const parsed = Number(value.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (
    /^-?\d+\.\d{1,8}$/.test(value) &&
    !/^-?\d{1,3}(\.\d{3})+$/.test(value)
  ) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const parsed = Number(value.replace(/\./g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

const columns: ColumnDef<RevaluationRow>[] = [
  {
    key: "form",
    header: "Nro. de Formulario",
    cell: (r) => r.formNumber,
    sortValue: (r) => r.formNumber,
    filterValue: (r) => r.formNumber,
  },
  {
    key: "order",
    header: "Nro. de Orden",
    cell: (r) => String(r.orderNumber),
    sortValue: (r) => r.orderNumber,
    filterValue: (r) => String(r.orderNumber),
  },
  {
    key: "start",
    header: "Fecha Inicial",
    cell: (r) => formatDate(r.startDate),
    sortValue: (r) => r.startDate,
    filterValue: (r) => formatDate(r.startDate),
  },
  {
    key: "end",
    header: "Fecha Final",
    cell: (r) => formatDate(r.endDate),
    sortValue: (r) => r.endDate,
    filterValue: (r) => formatDate(r.endDate),
  },
  {
    key: "netFinalFiscal",
    header: "V.N.F. Fiscal",
    cell: (r) => formatGs(r.totals.netFinalFiscal),
    sortValue: (r) => r.totals.netFinalFiscal,
    exportValue: (r) => r.totals.netFinalFiscal,
    filterValue: (r) => formatGs(r.totals.netFinalFiscal),
  },
  {
    key: "netFinalAccounting",
    header: "V.N.F. Contable",
    cell: (r) => formatGs(r.totals.netFinalAccounting),
    sortValue: (r) => r.totals.netFinalAccounting,
    exportValue: (r) => r.totals.netFinalAccounting,
    filterValue: (r) => formatGs(r.totals.netFinalAccounting),
  },
  {
    key: "status",
    header: "Estado",
    cell: (r) => statusLabel(r.status),
    sortValue: (r) => statusLabel(r.status),
    filterValue: (r) => statusLabel(r.status),
  },
];

function HeaderField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="whitespace-nowrap text-[11px] font-medium text-black/70">
        {label}
      </span>
      {children}
    </label>
  );
}

function RevaluationEditor({
  companyId,
  initial,
  viewMode = false,
  onRequestEdit,
  onCancel,
  onSaved,
}: {
  companyId: string;
  initial?: RevaluationRow | null;
  viewMode?: boolean;
  onRequestEdit?: () => void;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const isExisting = Boolean(initial?.id);
  const status = initial?.status || "DRAFT";
  const readOnly = isExisting && (viewMode || status !== "DRAFT");
  const [tab, setTab] = useState("cuadro");
  const [busy, setBusy] = useState(false);
  const [formNumber, setFormNumber] = useState(initial?.formNumber || "125");
  const [orderNumber, setOrderNumber] = useState(
    initial?.orderNumber ? String(initial.orderNumber) : "",
  );
  const [startDate, setStartDate] = useState(initial?.startDate || "");
  const [endDate, setEndDate] = useState(initial?.endDate || "");
  const [lines, setLines] = useState<LineRow[]>(initial?.lines || []);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const { confirm, dialog } = useConfirmDialog();
  const totals = useMemo(() => sumRevaluationLines(lines), [lines]);

  async function loadDefaults() {
    const params = new URLSearchParams({ companyId, defaults: "1" });
    const res = await fetch(`/api/asset-revaluations?${params.toString()}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "No se pudo preparar el cuadro.");
      return;
    }
    setFormNumber((current) => current || data.formNumber || "125");
    setOrderNumber((current) => current || String(data.orderNumber || ""));
    setStartDate((current) => current || data.startDate || "");
    setEndDate((current) => current || data.endDate || "");
  }

  async function calculate() {
    if (readOnly) return;
    if (lines.length > 0) {
      const confirmed = await confirm(
        "Confirmar recálculo",
        "El cuadro ya tiene filas calculadas. ¿Desea limpiar y recalcular?",
      );
      if (!confirmed) return;
    }
    setCalculating(true);
    setError(null);
    setLines([]);
    const params = new URLSearchParams({
      companyId,
      preview: "1",
    });
    if (startDate) params.set("startDate", startDate);
    if (endDate) params.set("endDate", endDate);
    if (initial?.id) params.set("excludeId", initial.id);
    const res = await fetch(`/api/asset-revaluations?${params.toString()}`);
    const data = await res.json().catch(() => ({}));
    setCalculating(false);
    if (!res.ok) {
      setError(data.error || "No se pudo calcular el cuadro.");
      return;
    }
    setFormNumber((current) => current || data.formNumber || "125");
    setOrderNumber((current) => current || String(data.orderNumber || ""));
    setStartDate(data.startDate);
    setEndDate(data.endDate);
    setLines(data.lines || []);
  }

  useEffect(() => {
    if (initial?.id) return;
    const handle = window.setTimeout(() => void loadDefaults(), 0);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  async function save(andPost = false) {
    setSaving(true);
    setError(null);
    const res = await fetch(
      isExisting
        ? `/api/asset-revaluations/${initial!.id}`
        : "/api/asset-revaluations",
      {
        method: isExisting ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          companyId,
          formNumber: formNumber.trim() || "125",
          orderNumber: Number(orderNumber) || undefined,
          startDate,
          endDate,
          ...(lines.length > 0 ? { lines } : {}),
        }),
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setSaving(false);
      setError(data.error || "No se pudo guardar el cuadro.");
      return;
    }
    if (andPost && data.revaluation?.id) {
      const posted = await fetch(`/api/asset-revaluations/${data.revaluation.id}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "post" }),
      });
      const postedData = await posted.json().catch(() => ({}));
      setSaving(false);
      if (!posted.ok) {
        setError(postedData.error || "El cuadro se guardó y no se pudo contabilizar.");
        return;
      }
    } else {
      setSaving(false);
    }
    onSaved();
  }

  async function runAction(action: "post" | "unpost" | "void") {
    if (!initial?.id) return;
    if (action === "void") {
      const confirmed = await confirm(
        "Confirmar anulación",
        "¿Anular este cuadro de revalúo y depreciación?",
      );
      if (!confirmed) return;
    }
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/asset-revaluations/${initial.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "No se pudo actualizar el cuadro.");
      return;
    }
    onSaved();
  }

  const groups = useMemo(() => {
    const map = new Map<string, LineRow[]>();
    for (const line of lines) {
      const list = map.get(line.groupName) || [];
      list.push(line);
      map.set(line.groupName, list);
    }
    return [...map.entries()];
  }, [lines]);

  const head =
    "px-0.5 py-0.5 text-center text-[8px] font-semibold uppercase leading-[1.05] text-black/65";
  const cell =
    "overflow-hidden whitespace-nowrap px-0.5 py-0.5 text-right font-mono text-[9px] leading-none";

  return (
    <RecordFormShell
      tabs={[
        { id: "cuadro", label: "Cuadro" },
        { id: "asiento", label: "Asiento a generar" },
      ]}
      activeTab={tab}
      onTabChange={setTab}
      onBack={onCancel}
      onEdit={
        viewMode && status === "DRAFT" && onRequestEdit
          ? () => onRequestEdit()
          : undefined
      }
      tabExtras={<JournalStatusChecks status={status} />}
      actions={
        <>
          {viewMode && initial?.id && (
            <>
              <a className={buttonVariants({ variant: "outline" })}
                href={`/api/asset-revaluations/${initial.id}?format=pdf`} target="_blank" rel="noopener">
                Cuadro fiscal PDF
              </a>
              <a className={buttonVariants({ variant: "outline" })}
                href={`/api/asset-revaluations/${initial.id}?format=xlsx`}>
                Cuadro fiscal XLS
              </a>
            </>
          )}
          {!readOnly && (
            <>
              <Button
                type="button"
                disabled={saving || busy}
                className="bg-teal-800 text-white hover:bg-teal-700"
                onClick={() => void save()}
              >
                {saving ? "Guardando…" : "Guardar"}
              </Button>
              <Button
                type="button"
                disabled={saving || busy}
                className="bg-teal-800 text-white hover:bg-teal-700"
                onClick={() => void save(true)}
              >
                {isExisting ? "Contabilizar" : "Guardar y contabilizar"}
              </Button>
            </>
          )}
          {viewMode && status === "DRAFT" && (
            <Button
              type="button"
              disabled={busy}
              className="bg-teal-800 text-white hover:bg-teal-700"
              onClick={() => void runAction("post")}
            >
              Contabilizar
            </Button>
          )}
          {viewMode && status === "POSTED" && (
            <>
              <Button
                type="button"
                disabled={busy}
                className="bg-amber-200 text-amber-950 hover:bg-amber-300"
                onClick={() => void runAction("unpost")}
              >
                Descontabilizar
              </Button>
              <Button
                type="button"
                disabled={busy}
                className="bg-amber-600 text-white hover:bg-amber-500"
                onClick={() => void runAction("void")}
              >
                Anular
              </Button>
            </>
          )}
        </>
      }
    >
      {dialog}
      {tab === "asiento" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto">
          {error && <p className="text-[12px] text-rose-700">{error}</p>}
          <p className="text-[12px] text-black/60">
            Asiento a generar de la depreciación contable del cuadro.
            {initial?.journal?.number ? ` Asiento N° ${initial.journal.number}.` : ""}
          </p>
          <table className="w-full border-collapse text-[12px]">
            <thead className="bg-[oklch(0.93_0.02_230)]">
              <tr>
                <th className="px-2 py-1 text-left font-medium">Código</th>
                <th className="px-2 py-1 text-left font-medium">Cuenta</th>
                <th className="px-2 py-1 text-right font-medium">Debe</th>
                <th className="px-2 py-1 text-right font-medium">Haber</th>
              </tr>
            </thead>
            <tbody>
              {(status === "DRAFT"
                ? proposedJournal(totals.depreciationAccounting)
                : initial?.journal?.lines || proposedJournal(totals.depreciationAccounting)
              ).map((line) => (
                <tr key={line.code} className="border-t border-black/5">
                  <td className="px-2 py-1 font-mono">{line.code}</td>
                  <td className="px-2 py-1">{line.name}</td>
                  <td className="px-2 py-1 text-right font-mono">
                    {line.debit ? formatGs(line.debit) : ""}
                  </td>
                  <td className="px-2 py-1 text-right font-mono">
                    {line.credit ? formatGs(line.credit) : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
      <div className="flex h-full min-h-0 flex-1 flex-col gap-2 overflow-hidden">
        <div className="flex shrink-0 flex-nowrap items-end gap-x-4">
          <HeaderField label="Nro. de Formulario:">
            <Input
              className="h-7 w-[7.5rem] px-1 text-right font-mono text-[12px]"
              disabled={readOnly}
              value={formNumber}
              onChange={(e) => setFormNumber(e.target.value)}
            />
          </HeaderField>
          <HeaderField label="Nro. de Orden:">
            <Input
              className="h-7 w-[5.5rem] px-1 text-right font-mono text-[12px]"
              disabled={readOnly}
              value={orderNumber}
              onChange={(e) => setOrderNumber(e.target.value.replace(/\D/g, ""))}
            />
          </HeaderField>
          <HeaderField label="Fecha Inicial:">
            <Input
              className="h-7 w-[8.6rem] px-1 text-[12px]"
              type="date"
              disabled={readOnly}
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </HeaderField>
          <HeaderField label="Fecha Final:">
            <Input
              className="h-7 w-[8.6rem] px-1 text-[12px]"
              type="date"
              disabled={readOnly}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </HeaderField>
          {!readOnly && (
            <Button
              type="button"
              disabled={calculating}
              className="h-7 bg-teal-800 px-3 text-[12px] text-white hover:bg-teal-700"
              onClick={() => void calculate()}
            >
              {calculating ? "Calculando…" : "Calcular"}
            </Button>
          )}
        </div>

        {error && <p className="text-[12px] text-rose-700">{error}</p>}

        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto rounded-md border border-black/10 bg-[oklch(0.94_0.015_240)]">
          <table className="w-full table-fixed border-collapse text-left">
            <colgroup>
              <col className="w-[4%]" />
              <col className="w-[12%]" />
              <col className="w-[7.2%]" />
              <col className="w-[3.6%]" />
              <col className="w-[6.4%]" />
              <col className="w-[3%]" />
              <col className="w-[3%]" />
              <col className="w-[7.2%]" />
              <col className="w-[7.2%]" />
              <col className="w-[5.4%]" />
              <col className="w-[7%]" />
              <col className="w-[7%]" />
              <col className="w-[6.8%]" />
              <col className="w-[6.8%]" />
              <col className="w-[6.7%]" />
              <col className="w-[6.7%]" />
            </colgroup>
            <thead className="sticky top-0 z-10 bg-[oklch(0.88_0.03_230)]">
              <tr>
                <th className={head}> </th>
                <th className={`${head} text-left`}>Descripción</th>
                <th className={head}>
                  Fecha
                  <br />
                  Compra
                </th>
                <th className={head}>%</th>
                <th className={head}>
                  VR
                  <br />
                  Fiscal
                </th>
                <th className={head}>VU</th>
                <th className={head}>RC</th>
                <th className={head}>
                  V.N.I.
                  <br />
                  Fiscal
                </th>
                <th className={head}>
                  V.N.I.
                  <br />
                  Contable
                </th>
                <th className={head}>
                  Coef.
                  <br />
                  Rev.
                </th>
                <th className={head}>
                  Reval.
                  <br />
                  Fiscal
                </th>
                <th className={head}>
                  Reval.
                  <br />
                  Contable
                </th>
                <th className={head}>
                  Deprec.
                  <br />
                  Fiscal
                </th>
                <th className={head}>
                  Deprec.
                  <br />
                  Contable
                </th>
                <th className={head}>
                  V.N.F.
                  <br />
                  Fiscal
                </th>
                <th className={head}>
                  V.N.F.
                  <br />
                  Contable
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 ? (
                <tr>
                  <td
                    colSpan={16}
                    className="px-2 py-8 text-center text-[12px] text-black/40"
                  >
                    Sin bienes de uso para el período.
                  </td>
                </tr>
              ) : (
                groups.map(([groupName, groupLines]) => (
                  <FragmentGroup
                    key={groupName}
                    groupName={groupName}
                    lines={groupLines}
                    cell={cell}
                    editable={!readOnly}
                    onEdit={(assetId, field, value) => {
                      setLines((current) =>
                        current.map((line) =>
                          line.assetId === assetId
                            ? applyRevaluationEdit(line, field, value)
                            : line,
                        ),
                      );
                    }}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="shrink-0 rounded-md border border-black/10 bg-[oklch(0.98_0.01_230)] px-2 py-1.5">
          <div className="mb-1 text-[11px] font-medium text-black/70">Totales</div>
          <div className="grid grid-cols-4 gap-2">
            <TotalBlock
              title="Valor neto inicial"
              fiscal={totals.netInitialFiscal}
              accounting={totals.netInitialAccounting}
            />
            <TotalBlock
              title="Revalúo"
              fiscal={totals.revaluedFiscal}
              accounting={totals.revaluedAccounting}
            />
            <TotalBlock
              title="Depreciación"
              fiscal={totals.depreciationFiscal}
              accounting={totals.depreciationAccounting}
            />
            <TotalBlock
              title="Valor neto final"
              fiscal={totals.netFinalFiscal}
              accounting={totals.netFinalAccounting}
            />
          </div>
        </div>

        <Label className="sr-only">Cuadro de revalúo y depreciación</Label>
      </div>
      )}
    </RecordFormShell>
  );
}

function EditableCell({
  value,
  display,
  label,
  onCommit,
}: {
  value: number;
  display: string;
  label: string;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      aria-label={label}
      className="h-4 w-full min-w-0 rounded-[2px] border border-amber-300 bg-amber-100 px-0.5 text-right font-mono text-[9px] leading-none outline-none focus:border-amber-500"
      value={text ?? display}
      onFocus={(event) => {
        const input = event.currentTarget;
        setText(String(value).replace(".", ","));
        window.setTimeout(() => input.select(), 0);
      }}
      onChange={(event) => {
        setText(event.target.value);
        onCommit(parseCuadroNumber(event.target.value));
      }}
      onBlur={() => setText(null)}
    />
  );
}

function FragmentGroup({
  groupName,
  lines,
  cell,
  editable,
  onEdit,
}: {
  groupName: string;
  lines: LineRow[];
  cell: string;
  editable: boolean;
  onEdit: (
    assetId: string,
    field: RevaluationEditableField,
    value: number,
  ) => void;
}) {
  return (
    <>
      <tr className="bg-[oklch(0.96_0.01_95)]">
        <td
          colSpan={16}
          className="px-1 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-black/70"
        >
          {groupName}
        </td>
      </tr>
      {lines.map((line) => (
        <tr key={line.assetId} className="border-t border-black/5">
          <td className="overflow-hidden whitespace-nowrap px-0.5 py-0.5 text-center font-mono text-[9px] leading-none">
            {line.code}
          </td>
          <td
            className="truncate px-0.5 py-0.5 text-[9px] leading-none"
            title={line.description}
          >
            {line.description}
          </td>
          <td className={`${cell} text-center`}>
            {line.purchaseDate ? formatDate(line.purchaseDate) : "—"}
          </td>
          <td className={cell}>{formatPercent(line.residualPercent)}</td>
          <td className={cell}>
            {editable ? (
              <EditableCell
                label={`VR fiscal ${line.code}`}
                value={line.residualFiscal}
                display={formatGs(line.residualFiscal)}
                onCommit={(value) => onEdit(line.assetId, "residualFiscal", value)}
              />
            ) : (
              formatGs(line.residualFiscal)
            )}
          </td>
          <td className={cell}>{line.fiscalLifeYears}</td>
          <td className={cell}>{line.remainingYears}</td>
          <td className={cell}>
            {editable ? (
              <EditableCell
                label={`Valor neto inicial fiscal ${line.code}`}
                value={line.netInitialFiscal}
                display={formatGs(line.netInitialFiscal)}
                onCommit={(value) =>
                  onEdit(line.assetId, "netInitialFiscal", value)
                }
              />
            ) : (
              formatGs(line.netInitialFiscal)
            )}
          </td>
          <td className={cell}>
            {editable ? (
              <EditableCell
                label={`Valor neto inicial contable ${line.code}`}
                value={line.netInitialAccounting}
                display={formatGs(line.netInitialAccounting)}
                onCommit={(value) =>
                  onEdit(line.assetId, "netInitialAccounting", value)
                }
              />
            ) : (
              formatGs(line.netInitialAccounting)
            )}
          </td>
          <td className={cell}>
            {editable ? (
              <EditableCell
                label={`Coeficiente ${line.code}`}
                value={line.coefficient}
                display={formatCoefficient(line.coefficient)}
                onCommit={(value) => onEdit(line.assetId, "coefficient", value)}
              />
            ) : (
              formatCoefficient(line.coefficient)
            )}
          </td>
          <td className={cell}>{formatGs(line.revaluedFiscal)}</td>
          <td className={cell}>{formatGs(line.revaluedAccounting)}</td>
          <td className={cell}>
            {editable ? (
              <EditableCell
                label={`Depreciación fiscal ${line.code}`}
                value={line.depreciationFiscal}
                display={formatGs(line.depreciationFiscal)}
                onCommit={(value) =>
                  onEdit(line.assetId, "depreciationFiscal", value)
                }
              />
            ) : (
              formatGs(line.depreciationFiscal)
            )}
          </td>
          <td className={cell}>
            {editable ? (
              <EditableCell
                label={`Depreciación contable ${line.code}`}
                value={line.depreciationAccounting}
                display={formatGs(line.depreciationAccounting)}
                onCommit={(value) =>
                  onEdit(line.assetId, "depreciationAccounting", value)
                }
              />
            ) : (
              formatGs(line.depreciationAccounting)
            )}
          </td>
          <td className={cell}>{formatGs(line.netFinalFiscal)}</td>
          <td className={cell}>{formatGs(line.netFinalAccounting)}</td>
        </tr>
      ))}
    </>
  );
}

function TotalBlock({
  title,
  fiscal,
  accounting,
}: {
  title: string;
  fiscal: number;
  accounting: number;
}) {
  return (
    <div>
      <div className="text-[10px] text-black/55">{title}</div>
      <div className="mt-0.5 grid grid-cols-2 gap-1 text-[10px]">
        <div>
          <div className="text-black/45">Fiscal</div>
          <div className="font-mono">{formatGs(fiscal)}</div>
        </div>
        <div>
          <div className="text-black/45">Contable</div>
          <div className="font-mono">{formatGs(accounting)}</div>
        </div>
      </div>
    </div>
  );
}

function RevaluationDetail({
  companyId,
  initial,
  onCancel,
  onSaved,
}: {
  companyId: string;
  initial?: RevaluationRow | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const isNew = !initial?.id;
  const [mode, setMode] = useState<"view" | "edit">(isNew ? "edit" : "view");
  return (
    <RevaluationEditor
      key={`${initial?.id || "new"}-${mode}`}
      companyId={companyId}
      initial={initial}
      viewMode={!isNew && mode === "view"}
      onRequestEdit={() => setMode("edit")}
      onCancel={() => {
        if (!isNew && mode === "edit") {
          setMode("view");
          return;
        }
        onCancel();
      }}
      onSaved={onSaved}
    />
  );
}

function RevaluationWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const [rows, setRows] = useState<RevaluationRow[]>([]);
  const [query, setQuery] = useState("");
  const { confirm, dialog } = useConfirmDialog();

  async function reload() {
    if (!companyId) return;
    const res = await fetch(`/api/asset-revaluations?companyId=${companyId}`);
    const data = await res.json().catch(() => ({}));
    setRows(data.revaluations || []);
  }

  useEffect(() => {
    if (!loading && companyId) {
      const handle = window.setTimeout(() => void reload(), 0);
      return () => window.clearTimeout(handle);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, loading]);

  function openNew() {
    openWindow({
      id: "revaluo-cuadro-nuevo",
      title: "Agregar cuadro",
      kind: "form",
      height: "92%",
      content: (
        <RevaluationDetail
          companyId={companyId!}
          onCancel={() => closeWindow("revaluo-cuadro-nuevo")}
          onSaved={() => {
            closeWindow("revaluo-cuadro-nuevo");
            void reload();
          }}
        />
      ),
    });
  }

  function openRow(row: RevaluationRow) {
    const id = `revaluo-cuadro-${row.id}`;
    openWindow({
      id,
      title: `Cuadro · ${row.formNumber}-${row.orderNumber}`,
      kind: "form",
      height: "92%",
      content: (
        <RevaluationDetail
          companyId={companyId!}
          initial={row}
          onCancel={() => closeWindow(id)}
          onSaved={() => {
            closeWindow(id);
            void reload();
          }}
        />
      ),
    });
  }

  async function removeRow(row: RevaluationRow) {
    const confirmed = await confirm(
      "Confirmar eliminación",
      "¿Eliminar este cuadro de revalúo y depreciación?",
    );
    if (!confirmed) return;
    const res = await fetch(`/api/asset-revaluations/${row.id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      window.alert(data.error || "No se pudo eliminar el cuadro.");
      return;
    }
    void reload();
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.formNumber, String(r.orderNumber), r.startDate, r.endDate]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [rows, query]);

  return (
    <>
    {dialog}
    <RecordsChrome
      title="Revalúo y Depreciación"
      onNew={openNew}
      toolbar={
        <RecordsSearch placeholder="Buscar cuadros…" onSearch={setQuery} />
      }
    >
      <RecordsHint>
        El cuadro calcula el revalúo y la depreciación fiscal y contable de los
        bienes de uso del período.
      </RecordsHint>
      <RecordsTable
        columns={columns}
        rows={filtered}
        onView={(row) => openRow(row)}
        onDelete={removeRow}
        canDelete={(row) => (row.status || "DRAFT") === "DRAFT"}
      />
    </RecordsChrome>
    </>
  );
}

export default function Page() {
  const { companyId, loading } = useActiveCompany();
  useLaunchModule(
    () => ({
      id: "revaluo-depreciacion",
      title: "Revalúo y Depreciación",
      kind: "list",
      maximized: true,
      content: <RevaluationWorkspace />,
    }),
    !loading && Boolean(companyId),
  );
  return null;
}
