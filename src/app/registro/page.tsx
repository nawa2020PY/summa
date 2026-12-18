"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandLogo } from "@/components/summa/brand-logo";
import { BackHomeLink } from "@/components/summa/back-home-link";
import { PublicPageShell } from "@/components/summa/public-page-shell";
import { cn } from "@/lib/utils";

type PlanOption = {
  code: string;
  name: string;
  maxCompanies: number;
  maxUsers: number;
  trialDays: number;
};

function RegisterForm() {
  const params = useSearchParams();
  const requestedPlan = (params.get("plan") || "").trim().toLowerCase();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [planCode, setPlanCode] = useState(requestedPlan || "trial");
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [plansLoading, setPlansLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [createdPlan, setCreatedPlan] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPlansLoading(true);
    void fetch("/api/plans")
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "No se pudieron cargar los planes");
        if (cancelled) return;
        const list = (data.plans || []) as PlanOption[];
        setPlans(list);
        setPlansError(null);
        if (requestedPlan && list.some((plan) => plan.code === requestedPlan)) {
          setPlanCode(requestedPlan);
        } else if (list.some((plan) => plan.code === "trial")) {
          setPlanCode((current) =>
            list.some((plan) => plan.code === current) ? current : "trial",
          );
        } else if (list[0]) {
          setPlanCode(list[0].code);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) setPlansError(err.message);
      })
      .finally(() => {
        if (!cancelled) setPlansLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [requestedPlan]);

  const selected = useMemo(
    () => plans.find((plan) => plan.code === planCode) || null,
    [plans, planCode],
  );
  const trialOnly = requestedPlan === "trial";

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name, email, password, planCode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo registrar");
      setCreatedPlan(data.planName || planCode);
      setSentTo(email.trim());
      setPassword("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo registrar");
    } finally {
      setLoading(false);
    }
  }

  return (
    <PublicPageShell>
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-6 shadow-2xl backdrop-blur sm:p-8"
      >
        <p className="mb-4">
          <BackHomeLink />
        </p>
        <Link href="/" title="Volver a la página principal">
          <BrandLogo priority className="mb-6 h-16 w-auto max-w-full object-contain object-left" />
        </Link>
        <h1 className="mb-1 text-xl font-semibold">
          {trialOnly ? "Crear cuenta Trial" : "Registrarse con un plan"}
        </h1>
        <p className="mb-6 text-sm text-white/60">
          {trialOnly
            ? "Confirmá tu correo para comenzar la prueba."
            : "Elegí un plan y confirmá tu correo. La facturación de los planes pagos se gestiona manualmente."}
        </p>
        {sentTo ? (
          <div className="space-y-4 rounded-xl bg-teal-500/15 p-4 text-sm text-teal-50">
            <p>
              Cuenta pendiente de confirmación{createdPlan ? ` con el plan ${createdPlan}` : ""}.
              Enviamos el enlace a <strong>{sentTo}</strong>. Abrilo para activar tu cuenta.
            </p>
            <button type="button" className="underline" onClick={() => setSentTo(null)}>
              Volver al formulario para reenviar
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <Label className="text-white/80">Plan</Label>
              {plansLoading ? (
                <p className="mt-1 text-sm text-white/50">Cargando planes…</p>
              ) : plansError ? (
                <p className="mt-1 text-sm text-rose-300">{plansError}</p>
              ) : plans.length === 0 ? (
                <p className="mt-1 text-sm text-white/50">No hay planes disponibles.</p>
              ) : (
                <div className="mt-2 grid gap-2">
                  {plans.map((plan) => (
                    <button
                      key={plan.code}
                      type="button"
                      onClick={() => setPlanCode(plan.code)}
                      className={cn(
                        "rounded-xl border px-3 py-2 text-left transition",
                        plan.code === planCode
                          ? "border-teal-300/70 bg-teal-400/15"
                          : "border-white/10 bg-black/20 hover:border-white/25",
                      )}
                    >
                      <span className="block text-sm font-medium">{plan.name}</span>
                      <span className="mt-0.5 block text-xs text-white/55">
                        {plan.maxCompanies} empresas · {plan.maxUsers} usuarios
                        {plan.code === "trial" ? ` · ${plan.trialDays} días` : " · facturación manual"}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div>
              <Label className="text-white/80">Nombre</Label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="mt-1 border-white/15 bg-black/20 text-white"
              />
            </div>
            <div>
              <Label className="text-white/80">Correo</Label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="mt-1 border-white/15 bg-black/20 text-white"
              />
            </div>
            <div>
              <Label className="text-white/80">Clave (mín. 10)</Label>
              <Input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={10}
                className="mt-1 border-white/15 bg-black/20 text-white"
              />
            </div>
            {error && <p className="text-sm text-rose-300">{error}</p>}
            <Button
              type="submit"
              disabled={loading || plansLoading || !selected}
              className="w-full bg-teal-400 text-teal-950 hover:bg-teal-300"
            >
              {loading
                ? "Creando…"
                : planCode === "trial"
                  ? "Crear cuenta Trial"
                  : "Crear cuenta"}
            </Button>
          </div>
        )}
        <p className="mt-6 text-center text-sm text-white/50">
          ¿Ya tenés cuenta?{" "}
          <Link href="/ingresar" className="text-teal-200 underline">
            Ingresar
          </Link>
        </p>
        <p className="mt-3 text-center">
          <BackHomeLink />
        </p>
      </form>
    </PublicPageShell>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <PublicPageShell>
          <p className="text-white/60">Cargando registro…</p>
        </PublicPageShell>
      }
    >
      <RegisterForm />
    </Suspense>
  );
}
