"use client";

import { useEffect, useState } from "react";
import { AccountSecurity } from "@/components/summa/account-security";
import { paymentOptions } from "@/lib/platform-options";
import { useRouter } from "next/navigation";
import {
  FormField,
  FormFieldGrid,
  RecordFormShell,
} from "@/components/summa/record-form";
import { useLaunchModule } from "@/components/summa/use-launch-module";
import { useWindowManager } from "@/components/summa/window-manager";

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
  paymentMethods: string[];
};

function MiCuentaForm({ info }: { info: AccountInfo }) {
  const { closeWindow } = useWindowManager();
  const [tab, setTab] = useState("datos");
  const canConfigure = info.kind === "SUBSCRIBER" || info.kind === "ADMIN";

  return (
    <RecordFormShell
      badge={`Mi cuenta - ${info.name}`}
      tabs={[
        { id: "datos", label: "Datos" },
        { id: "plan", label: "Plan y pagos" },
        { id: "auditoria", label: "Auditoría" },
        ...(canConfigure ? [{ id: "seguridad", label: "Seguridad" }] : []),
      ]}
      activeTab={tab}
      onTabChange={setTab}
      onBack={() => closeWindow("mi-cuenta")}
      onEdit={() => undefined}
    >
      {tab === "datos" && (
        <FormFieldGrid>
          <FormField label="Nombre" width="xl">
            {info.name}
          </FormField>
          <FormField label="Correo" width="lg">
            {info.email}
          </FormField>
          <FormField label="Tipo de usuario" width="md">
            {info.kind === "SUBSCRIBER" ? "Suscriptor" : info.kind === "ADMIN" ? "Administrador" : "Operador"}
          </FormField>
          <FormField label="Alta de cuenta" width="sm">
            {new Date(info.createdAt).toLocaleDateString("es-PY")}
          </FormField>
        </FormFieldGrid>
      )}
      {tab === "plan" && (
        <FormFieldGrid>
          <FormField label="Plan" width="md">
            {info.planName} ({info.planCode})
          </FormField>
          <FormField label="Estado" width="sm">
            {info.status === "trial"
              ? "Trial"
              : info.status === "active"
                ? "Activa"
                : info.status}
          </FormField>
          <FormField label="Vencimiento trial" width="sm">
            {info.trialEndsAt
              ? new Date(info.trialEndsAt).toLocaleDateString("es-PY")
              : "—"}
          </FormField>
          <FormField label="Facturación" width="sm">
            {info.billingManual ? "Manual" : "Automática"}
          </FormField>
          <FormField label="Cupo empresas" width="xs">
            {info.maxCompanies}
          </FormField>
          <FormField label="Cupo usuarios" width="xs">
            {info.maxUsers}
          </FormField>
          <FormField label="Medios habilitados" width="lg">
            {paymentOptions.filter(([code]) => info.paymentMethods.includes(code)).map(([, label]) => label).join(", ") || "Sin medios configurados"}
          </FormField>
          <FormField label="Próximo pago" width="md">
            —
          </FormField>
          <FormField label="Último pago" width="md">
            —
          </FormField>
        </FormFieldGrid>
      )}
      {tab === "seguridad" && canConfigure && <AccountSecurity />}
      {tab === "auditoria" && (
        <p className="text-sm text-black/50">
          Historial de accesos y cambios de cuenta: próximo avance.
        </p>
      )}
    </RecordFormShell>
  );
}

export default function MiCuentaPage() {
  const router = useRouter();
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

  useLaunchModule(
    () => ({
      id: "mi-cuenta",
      title: "Mi cuenta",
      kind: "form",
      content: <MiCuentaForm info={info!} />,
    }),
    !!info,
  );

  useEffect(() => {
    if (error) router.replace("/app");
  }, [error, router]);

  return null;
}
