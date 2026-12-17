import Form from "next/form";
import Link from "next/link";
import { ArrowUpRight, BookOpen, Boxes, CalendarDays, FileText, ReceiptText, ShoppingBag, Tags, UsersRound } from "lucide-react";
import { ACCESS_OPTIONS, companyPermissions, isSubscriptionAdmin, type AccessKey } from "@/lib/operator-access";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getActiveCompany } from "@/lib/company";

const movementGroups = [
  {
    label: "Compras", icon: ShoppingBag, accent: "bg-teal-400/10 text-teal-200",
    rows: [
      { label: "Facturas", permission: "compras", kind: "PURCHASE" },
      { label: "Notas de crédito", permission: "nc_compras", kind: "PURCHASE_CREDIT_NOTE" },
    ],
  },
  {
    label: "Ventas", icon: Tags, accent: "bg-sky-400/10 text-sky-200",
    rows: [
      { label: "Facturas", permission: "ventas", kind: "SALE" },
      { label: "Notas de crédito", permission: "nc_ventas", kind: "SALE_CREDIT_NOTE" },
    ],
  },
  {
    label: "Recibos", icon: ReceiptText, accent: "bg-violet-400/10 text-violet-200",
    rows: [
      { label: "Cobros", permission: "cobros", kind: "SALE_RECEIPT" },
      { label: "Pagos", permission: "pagos", kind: "PURCHASE_PAYMENT" },
    ],
  },
  {
    label: "Retenciones", icon: FileText, accent: "bg-amber-400/10 text-amber-200",
    rows: [
      { label: "Emitidas", permission: "ret_emitidas", kind: "ISSUED_WITHHOLDING" },
      { label: "Recibidas", permission: "ret_recibidas", kind: "RECEIVED_WITHHOLDING" },
    ],
  },
] as const;

const amount = new Intl.NumberFormat("es-PY");
const dayFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Asuncion", year: "numeric", month: "2-digit", day: "2-digit",
});
const cardGrid = "grid gap-3 @min-[34rem]:grid-cols-2 @min-[50rem]:grid-cols-3 @min-[66rem]:grid-cols-5";
const movementCard = "rounded-2xl border border-white/10 bg-gradient-to-br from-white/[0.075] to-white/[0.025] p-4 shadow-sm shadow-black/20";

function validDate(value: string | string[] | undefined): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function currentMonth() {
  const [year, month] = dayFormat.format(new Date()).split("-").map(Number);
  return {
    from: new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10),
    to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
  };
}

function RecordLink({ permission, label, count, query }: { permission: AccessKey; label: string; count: number; query?: string }) {
  const href = ACCESS_OPTIONS.find(([key]) => key === permission)?.[2];
  if (!href) return null;
  return (
    <Link href={query ? `${href}?${query}` : href} className="group flex items-center justify-between gap-2 rounded-xl px-2 py-3 text-sm transition hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-teal-300">
      <span className="text-white/80">{label}</span>
      <span className="flex shrink-0 items-center gap-2">
        <span className="text-base font-semibold tabular-nums text-white">{amount.format(count)}</span>
        <ArrowUpRight aria-hidden="true" className="size-4 text-white/45 group-hover:text-teal-200" />
      </span>
    </Link>
  );
}

export default async function AppHome({
  searchParams,
}: {
  searchParams: Promise<{ desde?: string | string[]; hasta?: string | string[] }>;
}) {
  const user = await getSessionUser();
  if (!user) return null;
  const [company, query] = await Promise.all([getActiveCompany(user), searchParams]);

  if (!company) {
    return (
      <div className="mx-auto max-w-6xl p-5 sm:p-8">
        <h1 className="font-[family-name:var(--font-display)] text-4xl text-white">Espacio de trabajo</h1>
        <div className={`mt-6 ${movementCard}`}>
          <p className="text-white/80">Todavía no hay empresas.</p>
          {isSubscriptionAdmin(user) && (
            <Link href="/app/empresas" className="mt-4 inline-flex rounded-lg bg-teal-300 px-4 py-2 text-sm font-semibold text-teal-950">
              Crear primera empresa
            </Link>
          )}
        </div>
      </div>
    );
  }

  const defaults = currentMonth();
  const from = validDate(query.desde) ? query.desde : defaults.from;
  const to = validDate(query.hasta) ? query.hasta : defaults.to;
  const invalid = (query.desde !== undefined && !validDate(query.desde)) ||
    (query.hasta !== undefined && !validDate(query.hasta)) || from > to;
  const date = { gte: new Date(from), lte: new Date(to) };
  const permissions = new Set(companyPermissions(user, company.id));
  const groups = movementGroups.map((group) => ({
    ...group,
    rows: group.rows.filter(({ permission }) => permissions.has(permission)),
  })).filter((group) => group.rows.length > 0);
  const kinds = groups.flatMap(({ rows }) => rows.map(({ kind }) => kind));
  const showAccounts = permissions.has("plan_cuentas");
  const showPeople = permissions.has("personas");
  const showJournals = permissions.has("asientos");
  const showAssets = permissions.has("bienes_uso");
  const showMaster = showAccounts || showPeople || showAssets;
  const showMovements = groups.length > 0 || showJournals;

  const [vouchers, journals, master] = await Promise.all([
    !invalid && kinds.length ? prisma.fiscalVoucher.groupBy({
      by: ["kind"], where: { companyId: company.id, date, kind: { in: kinds } }, _count: { _all: true },
    }) : [],
    !invalid && showJournals ? prisma.journalEntry.groupBy({
      by: ["origin"], where: { companyId: company.id, date }, _count: { _all: true },
    }) : [],
    showMaster ? prisma.company.findUnique({
      where: { id: company.id },
      select: { _count: { select: { accounts: showAccounts, parties: showPeople, fixedAssets: showAssets } } },
    }) : null,
  ]);
  const counts = new Map(vouchers.map(({ kind, _count }) => [kind, _count._all]));

  const manualJournals = journals.find(({ origin }) => origin === "ASIENTO")?._count._all ?? 0;
  const generatedJournals = journals.reduce((total, { origin, _count }) =>
    origin === "ASIENTO" ? total : total + _count._all, 0);
  const journalQuery = (origin: "manuales" | "generados") =>
    new URLSearchParams({ origen: origin, desde: from, hasta: to }).toString();

  return (
    <div className="h-full overflow-auto px-4 py-6 sm:px-8 sm:py-9">
      <div className="@container mx-auto max-w-screen-2xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-b border-white/10 pb-5">
          <div>
            <p className="mb-2 text-xs font-semibold tracking-[0.18em] uppercase text-teal-200">{company.legalName}</p>
            <h1 className="font-[family-name:var(--font-display)] text-3xl text-white sm:text-4xl">Espacio de trabajo</h1>
          </div>
          {showMovements && (
            <Form action="/app" className="flex max-w-full flex-wrap items-end gap-2 rounded-2xl border border-white/10 bg-white/5 p-2.5">
              <CalendarDays aria-hidden="true" className="mb-2 ml-1 hidden size-4 text-teal-200 sm:block" />
              <label className="grid gap-1 text-xs font-medium text-white/75">
                Desde
                <input key={from} type="date" name="desde" defaultValue={from} required className="h-9 rounded-lg border border-white/15 bg-slate-950/60 px-2 text-sm text-white [color-scheme:dark]" />
              </label>
              <label className="grid gap-1 text-xs font-medium text-white/75">
                Hasta
                <input key={to} type="date" name="hasta" defaultValue={to} required className="h-9 rounded-lg border border-white/15 bg-slate-950/60 px-2 text-sm text-white [color-scheme:dark]" />
              </label>
              <button type="submit" className="h-9 rounded-lg bg-teal-300 px-3 text-sm font-semibold text-teal-950 hover:bg-teal-200">
                Aplicar
              </button>
            </Form>
          )}
        </header>

        {showMovements && (
          <section aria-labelledby="workspace-movements" className="space-y-4">
            <h2 id="workspace-movements" className="text-lg font-semibold text-white">Movimientos</h2>
            {invalid ? (
              <p role="alert" className="rounded-xl border border-amber-300/25 bg-amber-300/10 px-4 py-3 text-sm text-amber-100">
                Ingresá un período válido. La fecha desde debe ser anterior o igual a la fecha hasta.
              </p>
            ) : (
              <div className={cardGrid}>
                {groups.map(({ label, icon: Icon, accent, rows }) => (
                  <article key={label} className={movementCard}>
                    <h3 className="mb-3 flex items-center gap-3 font-semibold text-white">
                      <span className={`rounded-xl p-2.5 ${accent}`}><Icon aria-hidden="true" className="size-5" /></span>
                      {label}
                    </h3>
                    <div className="divide-y divide-white/10">
                      {rows.map(({ label: rowLabel, permission, kind }) => (
                        <RecordLink key={kind} permission={permission} label={rowLabel} count={counts.get(kind) ?? 0} />
                      ))}
                    </div>
                  </article>
                ))}
                {showJournals && (
                  <article className={movementCard}>
                    <h3 className="mb-3 flex items-center gap-3 font-semibold text-white">
                      <span className="rounded-xl bg-indigo-400/10 p-2.5 text-indigo-200"><BookOpen aria-hidden="true" className="size-5" /></span>
                      Asientos
                    </h3>
                    <div className="divide-y divide-white/10">
                      <RecordLink permission="asientos" label="Manuales" count={manualJournals} query={journalQuery("manuales")} />
                      <RecordLink permission="asientos" label="Generados" count={generatedJournals} query={journalQuery("generados")} />
                    </div>
                  </article>
                )}
              </div>
            )}
          </section>
        )}

        {showMaster && (
          <section aria-labelledby="workspace-master" className="space-y-4">
            <h2 id="workspace-master" className="text-lg font-semibold text-white">Datos maestros</h2>
            <div className={cardGrid}>
              {showAccounts && <div className={`flex items-center gap-2 ${movementCard}`}>
                <BookOpen aria-hidden="true" className="size-5 shrink-0 text-teal-200" />
                <div className="min-w-0 flex-1"><RecordLink permission="plan_cuentas" label="Plan de cuentas" count={master?._count.accounts ?? 0} /></div>
              </div>}
              {showAssets && <div className={`flex items-center gap-2 ${movementCard}`}>
                <Boxes aria-hidden="true" className="size-5 shrink-0 text-amber-200" />
                <div className="min-w-0 flex-1"><RecordLink permission="bienes_uso" label="Bienes de Uso" count={master?._count.fixedAssets ?? 0} /></div>
              </div>}
              {showPeople && <div className={`flex items-center gap-2 ${movementCard}`}>
                <UsersRound aria-hidden="true" className="size-5 shrink-0 text-sky-200" />
                <div className="min-w-0 flex-1"><RecordLink permission="personas" label="Personas" count={master?._count.parties ?? 0} /></div>
              </div>}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
