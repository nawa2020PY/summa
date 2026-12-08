"use client";

import { useEffect, useState } from "react";
import { ModuleBackdrop } from "@/components/summa/module-backdrop";
import { useWindowManager } from "@/components/summa/window-manager";
import { RecordsChrome } from "@/components/summa/records-list";

type AccountInfo = {
  name: string;
  email: string;
  kind: string;
  planName: string;
  planCode: string;
  status: string;
  trialEndsAt: string | null;
  billingManual: boolean;
  maxCompanies: number;
  maxUsers: number;
  createdAt: string;
};

function MiCuentaForm({ info }: { info: AccountInfo }) {
  return (
    <RecordsChrome title="Mi cuenta">
      <div className="mx-auto grid max-w-2xl gap-4 p-2 sm:grid-cols-2">
        <Field label="Nombre" value={info.name} />
        <Field label="Correo" value={info.email} />
        <Field
          label="Tipo de usuario"
          value={info.kind === "SUBSCRIBER" ? "Suscriptor" : "Operador"}
        />
        <Field label="Plan" value={`${info.planName} (${info.planCode})`} />
        <Field
          label="Estado suscripción"
          value={
            info.status === "trial"
              ? "Trial"
              : info.status === "active"
                ? "Activa"
                : info.status
          }
        />
        <Field
          label="Vencimiento trial"
          value={
            info.trialEndsAt
              ? new Date(info.trialEndsAt).toLocaleDateString("es-PY")
              : "—"
          }
        />
        <Field
          label="Facturación"
          value={info.billingManual ? "Manual" : "Automática"}
        />
        <Field label="Cupo empresas" value={String(info.maxCompanies)} />
        <Field label="Cupo usuarios" value={String(info.maxUsers)} />
        <Field
          label="Alta de cuenta"
          value={new Date(info.createdAt).toLocaleDateString("es-PY")}
        />
        <p className="sm:col-span-2 text-sm text-black/45">
          Fechas de pagos y vencimientos de planes pagos se completarán cuando
          exista cobro operativo. Hoy el arranque es Trial + facturación manual.
        </p>
      </div>
    </RecordsChrome>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-black/8 bg-white px-3 py-2.5">
      <div className="text-xs text-black/45">{label}</div>
      <div className="mt-0.5 text-sm font-medium text-[oklch(0.25_0.02_250)]">{value}</div>
    </div>
  );
}

export default function MiCuentaPage() {
  const { openWindow } = useWindowManager();
  const [info, setInfo] = useState<AccountInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/account")
      .then((r) => r.json())
      .then((d) => {
        if (d.error) setError(d.error);
        else setInfo(d.account);
      });
  }, []);

  useEffect(() => {
    if (!info) return;
    openWindow({
      id: "mi-cuenta",
      title: "Mi cuenta",
      kind: "form",
      content: <MiCuentaForm info={info} />,
    });
  }, [info, openWindow]);

  return (
    <ModuleBackdrop
      title="Mi cuenta"
      hint={error || "Datos del suscriptor / cuenta y plan."}
    />
  );
}
