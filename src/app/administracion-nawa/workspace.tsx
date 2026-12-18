"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Building2, Check, CreditCard, History, LogOut, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authOptions, billingCycles, paymentOptions } from "@/lib/platform-options";
import { supportWhatsAppChanged } from "@/lib/support-contact";
import styles from "./workspace.module.css";

type Plan = {
  code: string; name: string; price: string | null; currency: string; billingCycle: string;
  maxCompanies: number; maxUsers: number; trialDays: number; active: boolean; paymentMethods: string[];
};
type Policy = { defaultAuthLevel: number; minimumAuthLevel: number; availableAuthLevels: number[]; paymentMethods: string[]; supportWhatsApp: string };
type Subscription = {
  id: string; status: string; createdAt: string; trialEndsAt: string | null; billingManual: boolean; authLevel: number | null;
  plan: { code: string; name: string };
  users: { name: string; email: string; active: boolean; kind: string; emailConfirmedAt: string | null }[];
  companies: { legalName: string; tradeName: string | null; ruc: string; address: string | null; city: string | null; active: boolean; activity: string | null }[];
  _count: { companies: number; users: number };
};
type PlatformData = {
  subscriptions: Subscription[]; total: number; plans: Plan[]; policy: Policy; smtpConfigured: boolean;
  audit: { id: string; action: string; subject: string; before: object | null; after: object; createdAt: string; admin: { email: string } }[];
};

const tabs = [
  ["Suscriptores", Building2], ["Planes", CreditCard], ["Opciones generales", ShieldCheck], ["Auditoría", History],
] as const;
const states = [["trial", "Prueba"], ["active", "Activa"], ["expired", "Vencida"]] as const;
const actionLabels: Record<string, string> = { plan: "Plan", subscription: "Suscripción", policy: "Opciones generales" };
const date = (value: string) => new Date(value).toLocaleDateString("es-PY", { timeZone: "America/Asuncion" });
const inputDate = (value: string) => new Intl.DateTimeFormat("en-CA", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: "America/Asuncion",
}).format(new Date(value));
const statusLabel = (value: string) => states.find(([code]) => code === value)?.[1] ?? value;
const selectStyle = "h-9 w-full rounded-md border border-white/15 bg-slate-900 px-2 text-sm";
const emptyPlan: Plan = {
  code: "", name: "", price: null, currency: "PYG", billingCycle: "MONTHLY",
  maxCompanies: 1, maxUsers: 2, trialDays: 14, active: true, paymentMethods: [],
};

function Field({ title, children }: { title: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-sm text-slate-200"><span>{title}</span>{children}</label>;
}

function Checks({ title, name, options, selected }: {
  title: string; name: string; options: readonly (readonly [string | number, string])[]; selected: readonly (string | number)[];
}) {
  return <fieldset className="rounded-lg border border-white/10 p-3">
    <legend className="px-1 text-sm">{title}</legend>
    <div className="flex flex-wrap gap-x-5 gap-y-2">
      {options.map(([value, label]) => <label key={value} className="flex items-center gap-2 text-sm text-slate-200">
        <input type="checkbox" name={name} value={value} defaultChecked={selected.includes(value)} className="accent-teal-500" />{label}
      </label>)}
    </div>
  </fieldset>;
}

function LevelOptions({ levels, inherit }: { levels: number[]; inherit?: boolean }) {
  return <>
    {inherit && <option value="">Predeterminado de NAWA</option>}
    {authOptions.filter(([level]) => levels.includes(level)).map(([level, label]) =>
      <option key={level} value={level}>{level} · {label}</option>)}
  </>;
}

export function PlatformWorkspace({ admin }: { admin: { name: string; email: string } }) {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>("Suscriptores");
  const [state, setState] = useState("current");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PlatformData | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const availablePaymentOptions = paymentOptions.filter(([code]) => data?.policy.paymentMethods.includes(code));
  const policyKey = data && JSON.stringify([
    data.policy.minimumAuthLevel, data.policy.defaultAuthLevel,
    data.policy.availableAuthLevels, data.policy.paymentMethods, data.policy.supportWhatsApp,
  ]);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const searchParams = new URLSearchParams({ status: state, q: query, page: String(page) });
      const res = await fetch(`/api/administracion-nawa?${searchParams}`, { signal });
      if (res.status === 403) return void window.location.replace("/ingresar");
      if (!res.ok) throw new Error("No se pudieron cargar las opciones de NAWA.");
      setData(await res.json());
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Error al cargar los datos.");
    }
  }, [state, query, page]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, revision]);

  async function openSubscription(id: string) {
    setError("");
    try {
      const res = await fetch(`/api/administracion-nawa?${new URLSearchParams({ id })}`);
      if (!res.ok) throw new Error("No se pudo abrir la ficha.");
      const result: PlatformData = await res.json();
      setSubscription(result.subscriptions[0] ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo abrir la ficha.");
    }
  }

  async function save(body: object) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/administracion-nawa", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "No se pudo guardar.");
      if (result.policy) {
        setData((current) => current ? { ...current, policy: result.policy } : current);
        window.dispatchEvent(new CustomEvent(supportWhatsAppChanged, { detail: result.policy.supportWhatsApp }));
      }
      setSubscription(null);
      setPlan(null);
      setRevision((count) => count + 1);
      setMessage(result.policy ? "Opciones guardadas correctamente." : "Cambios guardados.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }

  function submitPolicy(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void save({ action: "policy", minimumAuthLevel: Number(form.get("min")),
      defaultAuthLevel: Number(form.get("default")), availableAuthLevels: form.getAll("levels").map(Number),
      paymentMethods: form.getAll("methods"), supportWhatsApp: form.get("supportWhatsApp") });
  }

  function submitPlan(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void save({ action: "plan", code: form.get("code"), name: form.get("name"),
      maxCompanies: Number(form.get("companies")), maxUsers: Number(form.get("users")),
      trialDays: Number(form.get("trialDays")), active: form.get("active") === "on",
      price: String(form.get("price")).trim().replace(",", ".") || null, currency: form.get("currency"),
      billingCycle: form.get("billingCycle"), paymentMethods: form.getAll("methods") });
  }

  function submitSubscription(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void save({ action: "subscription", id: subscription?.id, planCode: form.get("plan"),
      status: form.get("status"), trialEndsAt: form.get("trialEndsAt") || null,
      billingManual: form.get("manual") === "on", authLevel: form.get("level") ? Number(form.get("level")) : null });
  }

  async function logout() {
    const res = await fetch("/api/auth/logout", { method: "POST" });
    if (res.ok) window.location.replace("/ingresar");
    else setError("No se pudo cerrar sesión.");
  }

  return (
    <main className={`${styles.workspace} min-h-screen bg-slate-950 text-white`}>
      <header className="border-b border-white/10 bg-slate-900/80">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div><p className="text-xs font-semibold uppercase tracking-widest text-teal-300">SUMMA</p>
            <h1 className="text-2xl font-semibold">Administración de NAWA</h1></div>
          <div className="flex items-center gap-3 text-sm"><span>{admin.name}</span>
            <Button variant="outline" onClick={() => void logout()}><LogOut className="size-4" /> Cerrar sesión</Button></div>
        </div>
      </header>
      <div className="mx-auto max-w-7xl space-y-5 px-5 py-6">
        <nav aria-label="Administración de NAWA" className="flex flex-wrap gap-2">
          {tabs.map(([name, Icon]) => <Button key={name} variant={tab === name ? "default" : "outline"}
            aria-pressed={tab === name} disabled={busy} onClick={() => { setTab(name); setSubscription(null); setPlan(null); setError(""); setMessage(""); }}>
            <Icon className="size-4" />{name}
          </Button>)}
        </nav>
        {error && (tab !== "Opciones generales" || !data) && <p role="alert" className="rounded border border-rose-500/40 bg-rose-900/30 p-3 text-rose-200">{error}</p>}
        {message && tab !== "Opciones generales" && <p role="status" className="rounded border border-teal-500/40 bg-teal-950 p-3 text-teal-200">{message}</p>}
        {!data && !error && <p role="status">Cargando datos…</p>}
        {data && tab === "Suscriptores" && (subscription ? (
          <section className="space-y-5 rounded-xl border border-white/10 bg-slate-900 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="text-lg font-semibold">{subscription.users.find((user) => user.kind === "SUBSCRIBER")?.name || "Suscripción"}</h2>
                <p className="text-sm text-slate-300">Alta {date(subscription.createdAt)} · {subscription._count.companies} empresas · {subscription._count.users} usuarios</p></div>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setSubscription(null)}>Volver al listado</Button>
            </div>
            <form onSubmit={submitSubscription} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field title="Plan"><select className={selectStyle} name="plan" defaultValue={subscription.plan.code}>
                  {data.plans.filter((item) => item.active || item.code === subscription.plan.code).map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
                </select></Field>
                <Field title="Estado"><select className={selectStyle} name="status" defaultValue={subscription.status}>
                  {states.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select></Field>
                <Field title="Fin del período de prueba"><Input name="trialEndsAt" type="date" defaultValue={subscription.trialEndsAt ? inputDate(subscription.trialEndsAt) : ""} /></Field>
                <Field title="Nivel de autenticación"><select name="level" className={selectStyle} defaultValue={subscription.authLevel ?? ""}>
                  <LevelOptions inherit levels={data.policy.availableAuthLevels.filter((level) => level >= data.policy.minimumAuthLevel)} />
                </select></Field>
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="manual" defaultChecked={subscription.billingManual} />Facturación manual</label>
              <div className="flex gap-2">
                <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar suscripción"}</Button>
                <Button type="button" variant="outline" disabled={busy} onClick={() => {
                  setSubscription(null);
                  setError("");
                }}>Cancelar</Button>
              </div>
            </form>
            <div className="grid gap-4 lg:grid-cols-2">
              <section className="space-y-2"><h3 className="font-semibold">Empresas y datos de facturación</h3>
                {subscription.companies.map((company, index) => <article key={index} className="rounded-lg border border-white/10 p-3 text-sm">
                  <p className="font-medium">{company.legalName}{company.tradeName ? ` · ${company.tradeName}` : ""}</p>
                  <p className="text-slate-300">RUC {company.ruc || "—"} · {company.active ? "Activa" : "Inactiva"}</p>
                  <p className="text-slate-300">{[company.address, company.city, company.activity].filter(Boolean).join(" · ")}</p>
                </article>)}
              </section>
              <section className="space-y-2"><h3 className="font-semibold">Usuarios</h3>
                {subscription.users.map((user) => <article key={user.email} className="rounded-lg border border-white/10 p-3 text-sm">
                  <p className="font-medium">{user.name} · {user.email}</p>
                  <p className="text-slate-300">{user.kind === "SUBSCRIBER" ? "Suscriptor" : "Operador"} · {user.active ? "Activo" : "Inactivo"} · {user.emailConfirmedAt ? "Correo confirmado" : "Correo pendiente"}</p>
                </article>)}
              </section>
            </div>
          </section>
        ) : (
          <section className="space-y-4 rounded-xl border border-white/10 bg-slate-900 p-5">
            <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); setPage(1); setQuery(search); }}>
              <Field title="Buscar suscriptor, empresa o RUC"><Input value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
              <Field title="Estado"><select value={state} className={selectStyle} onChange={(e) => { setPage(1); setState(e.target.value); }}>
                <option value="current">Activos y en prueba vigente</option><option value="all">Todos</option>
                {states.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select></Field>
              <Button type="submit">Buscar</Button>
            </form>
            <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm">
              <thead className="border-b border-white/15 text-slate-300"><tr>{["Suscriptor", "Plan", "Estado", "Empresas", "Usuarios", ""].map((heading) => <th key={heading} className="p-2">{heading}</th>)}</tr></thead>
              <tbody>{data.subscriptions.map((record) => <tr key={record.id} className="border-b border-white/10">
                <td className="p-2"><p>{record.users[0]?.name || "—"}</p><p className="text-xs text-slate-400">{record.users[0]?.email}</p></td>
                <td className="p-2">{record.plan.name}</td><td className="p-2">{statusLabel(record.status)}</td>
                <td className="p-2">{record._count.companies}</td><td className="p-2">{record._count.users}</td>
                <td className="p-2"><Button size="sm" variant="outline" onClick={() => void openSubscription(record.id)}>Ver ficha</Button></td>
              </tr>)}</tbody>
            </table></div>
            {data.total === 0 && <p className="text-sm text-slate-300">No hay suscripciones para estos filtros.</p>}
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="mr-auto">{data.total} suscripciones</span>
              <Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</Button>
              <span>Página {page}</span>
              <Button size="sm" variant="outline" disabled={page * 25 >= data.total} onClick={() => setPage(page + 1)}>Siguiente</Button>
            </div>
          </section>
        ))}
        {data && tab === "Planes" && <section className="space-y-4 rounded-xl border border-white/10 bg-slate-900 p-5">
          {plan ? <form onSubmit={submitPlan} className="space-y-4">
            <h2 className="text-lg font-semibold">{plan.code ? "Editar plan" : "Nuevo plan"}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field title="Código"><Input name="code" defaultValue={plan.code} readOnly={Boolean(plan.code)} pattern="[a-z0-9_-]{2,32}" required /></Field>
              <Field title="Nombre"><Input name="name" defaultValue={plan.name} required maxLength={100} /></Field>
              <Field title="Precio"><Input name="price" inputMode="decimal" defaultValue={plan.price ?? ""} /></Field>
              <Field title="Moneda"><select className={selectStyle} name="currency" defaultValue={plan.currency}><option>PYG</option><option>USD</option></select></Field>
              <Field title="Periodicidad"><select className={selectStyle} name="billingCycle" defaultValue={plan.billingCycle}>
                {billingCycles.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></Field>
              <Field title="Cupo de empresas"><Input name="companies" type="number" min="1" max="10000" defaultValue={plan.maxCompanies} required /></Field>
              <Field title="Cupo de usuarios"><Input name="users" type="number" min="1" max="10000" defaultValue={plan.maxUsers} required /></Field>
              <Field title="Días de prueba"><Input name="trialDays" type="number" min="0" max="365" defaultValue={plan.trialDays} required /></Field>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={plan.active} />Plan habilitado para nuevas altas</label>
            {availablePaymentOptions.length > 0 ? (
              <>
                <Checks title="Medios de pago del plan" name="methods" options={availablePaymentOptions} selected={plan.paymentMethods} />
                <p className="text-sm text-slate-300">Si dejás todas las casillas sin marcar, el plan usa todos los medios habilitados en Opciones generales.</p>
              </>
            ) : (
              <section aria-labelledby="plan-payment-title" className="space-y-1 rounded-lg border border-amber-300/30 bg-amber-300/10 p-3">
                <h3 id="plan-payment-title" className="text-sm font-medium text-amber-100">Medios de pago del plan</h3>
                <p className="text-sm text-slate-200">
                  Guardá el plan si hiciste cambios. Después, en <strong>Opciones generales</strong>, activá los
                  medios que vas a aceptar y guardá los cambios. Al volver a editar el plan aparecerán las casillas.
                </p>
              </section>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar plan"}</Button>
              <Button type="button" variant="outline" disabled={busy} onClick={() => {
                setPlan(null);
                setError("");
              }}>Cancelar</Button>
            </div>
          </form> : <>
            <Button onClick={() => setPlan(emptyPlan)}>Nuevo plan</Button>
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.plans.map((item) => <article key={item.code} className="rounded-lg border border-white/10 p-4">
                <p className="text-xs text-teal-300">{item.active ? "Habilitado" : "Inhabilitado"}</p>
                <h2 className="mt-1 text-lg font-semibold">{item.name}</h2>
                <p className="mt-2 text-sm text-slate-300">{item.maxCompanies} empresas · {item.maxUsers} usuarios</p>
                <p className="mb-3 text-sm text-slate-300">{item.price === null ? "Precio sin configurar" : `${item.currency} ${item.price}`}</p>
                <Button variant="outline" size="sm" onClick={() => setPlan(item)}>Editar</Button>
              </article>)}
            </div>
          </>}
        </section>}
        {data && tab === "Opciones generales" && (
          <form key={policyKey} onSubmit={submitPolicy}
            onChange={() => { setError(""); setMessage(""); }}
            onReset={() => { setError(""); setMessage("Cambios sin guardar descartados."); }}
            className="space-y-4 rounded-xl border border-white/10 bg-slate-900 p-5">
            <h2 className="text-lg font-semibold">Autenticación y medios de pago</h2>
            <p className="text-sm text-slate-300">{data.smtpConfigured ? "SMTP tiene parámetros configurados." : "SMTP pendiente. El código por correo y la vinculación inicial de la app requieren un remitente configurado."}</p>
            <fieldset disabled={busy} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field title="Nivel mínimo"><select className={selectStyle} name="min" defaultValue={data.policy.minimumAuthLevel}><LevelOptions levels={[1, 2, 3]} /></select></Field>
                <Field title="Nivel predeterminado"><select className={selectStyle} name="default" defaultValue={data.policy.defaultAuthLevel}><LevelOptions levels={[1, 2, 3]} /></select></Field>
              </div>
              <Checks title="Niveles habilitados" name="levels" options={authOptions} selected={data.policy.availableAuthLevels} />
              <Checks title="Medios habilitados para pagar suscripciones" name="methods" options={paymentOptions} selected={data.policy.paymentMethods} />
              <Field title="WhatsApp de soporte">
                <Input name="supportWhatsApp" type="tel" inputMode="tel" maxLength={32}
                  defaultValue={data.policy.supportWhatsApp} placeholder="+595 9XX XXX XXX" />
                <span className="text-xs text-slate-300">Incluí el código de país. Este número se abre desde el botón de ayuda en SUMMA.</span>
              </Field>
            </fieldset>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar opciones"}</Button>
              <Button type="reset" variant="outline" disabled={busy}>Cancelar cambios</Button>
              <p role="status" className="flex items-center gap-1.5 text-sm font-medium text-teal-200">
                {message && <><Check aria-hidden="true" className="size-4" />{message}</>}
              </p>
              {error && <p role="alert" className="text-sm font-medium text-rose-200">{error}</p>}
            </div>
          </form>
        )}
        {data && tab === "Auditoría" && <section className="space-y-3 rounded-xl border border-white/10 bg-slate-900 p-5">
          <h2 className="text-lg font-semibold">Últimos cambios administrativos</h2>
          {data.audit.length ? data.audit.map((event) => <details key={event.id} className="rounded border border-white/10 p-3">
            <summary className="cursor-pointer text-sm">{date(event.createdAt)} · {actionLabels[event.action] ?? event.action} · {event.subject} · {event.admin.email}</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">{[["Antes", event.before], ["Después", event.after]].map(([label, value]) => <div key={String(label)}>
              <p className="text-sm font-medium">{String(label)}</p><pre className="overflow-auto text-xs text-slate-300">{JSON.stringify(value, null, 2)}</pre>
            </div>)}</div>
          </details>) : <p className="text-sm text-slate-300">Todavía no hay cambios administrativos.</p>}
        </section>}
      </div>
    </main>
  );
}
