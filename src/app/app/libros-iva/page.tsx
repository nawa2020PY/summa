"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ModuleBackdrop } from "@/components/summa/module-backdrop";
import { useWindowManager } from "@/components/summa/window-manager";
import { DataTable, RecordsChrome } from "@/components/summa/records-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatPyg } from "@/lib/money";
import { useActiveCompany } from "@/hooks/use-active-company";

type Account = { id: string; code: string; name: string };
type Party = { id: string; name: string; document: string; kind: string };

function monthBounds() {
  const now = new Date();
  const desde = new Date(now.getFullYear(), now.getMonth(), 1)
    .toISOString()
    .slice(0, 10);
  const hasta = new Date(now.getFullYear(), now.getMonth() + 1, 0)
    .toISOString()
    .slice(0, 10);
  return { desde, hasta };
}

function VoucherForm({
  companyId,
  accounts,
  parties,
  onSaved,
}: {
  companyId: string;
  accounts: Account[];
  parties: Party[];
  onSaved: () => void;
}) {
  const [kind, setKind] = useState("PURCHASE");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [partyId, setPartyId] = useState("");
  const [timbrado, setTimbrado] = useState("");
  const [number, setNumber] = useState("");
  const [base10, setBase10] = useState("0");
  const [vat10, setVat10] = useState("0");
  const [base5, setBase5] = useState("0");
  const [vat5, setVat5] = useState("0");
  const [exempt, setExempt] = useState("0");
  const [expenseAccountId, setExpenseAccountId] = useState("");
  const [counterAccountId, setCounterAccountId] = useState("");
  const [vatAccountId, setVatAccountId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const total =
    Number(base10 || 0) +
    Number(vat10 || 0) +
    Number(base5 || 0) +
    Number(vat5 || 0) +
    Number(exempt || 0);
  const net = Number(base10 || 0) + Number(base5 || 0) + Number(exempt || 0);
  const vat = Number(vat10 || 0) + Number(vat5 || 0);
  const isPurchase = kind === "PURCHASE" || kind === "PURCHASE_CREDIT_NOTE";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!expenseAccountId || !counterAccountId) {
      setError("Seleccioná cuentas de asiento");
      return;
    }
    setSaving(true);
    setError(null);

    const lines = [];
    if (isPurchase) {
      if (net > 0) lines.push({ accountId: expenseAccountId, debit: net, credit: 0 });
      if (vat > 0 && vatAccountId) {
        lines.push({ accountId: vatAccountId, debit: vat, credit: 0 });
      } else if (vat > 0) {
        lines.push({ accountId: expenseAccountId, debit: vat, credit: 0 });
      }
      lines.push({ accountId: counterAccountId, debit: 0, credit: total });
    } else {
      lines.push({ accountId: counterAccountId, debit: total, credit: 0 });
      if (net > 0) lines.push({ accountId: expenseAccountId, debit: 0, credit: net });
      if (vat > 0 && vatAccountId) {
        lines.push({ accountId: vatAccountId, debit: 0, credit: vat });
      } else if (vat > 0) {
        lines.push({ accountId: expenseAccountId, debit: 0, credit: vat });
      }
    }

    const res = await fetch("/api/vouchers", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId,
        kind,
        date,
        partyId: partyId || undefined,
        timbrado: timbrado || undefined,
        number: number || undefined,
        base10: Number(base10 || 0),
        vat10: Number(vat10 || 0),
        base5: Number(base5 || 0),
        vat5: Number(vat5 || 0),
        exempt: Number(exempt || 0),
        cash: true,
        lines,
        post: true,
      }),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Error al guardar");
      return;
    }
    onSaved();
  }

  return (
    <form onSubmit={save} className="mx-auto max-w-2xl space-y-4 p-6">
      <div className="flex flex-wrap gap-3">
        <div>
          <Label>Tipo</Label>
          <select
            className="mt-1 w-44 rounded-lg border border-black/10 bg-white px-3 py-2 text-sm"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            <option value="PURCHASE">Compra</option>
            <option value="SALE">Venta</option>
            <option value="PURCHASE_CREDIT_NOTE">NC compra</option>
            <option value="SALE_CREDIT_NOTE">NC venta</option>
          </select>
        </div>
        <div>
          <Label>Fecha</Label>
          <Input type="date" className="mt-1 w-44" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <Label>Timbrado</Label>
          <Input className="mt-1 w-36" value={timbrado} onChange={(e) => setTimbrado(e.target.value)} />
        </div>
        <div>
          <Label>Número</Label>
          <Input className="mt-1 w-40" value={number} onChange={(e) => setNumber(e.target.value)} />
        </div>
      </div>
      <div>
        <Label>Persona</Label>
        <select
          className="mt-1 w-full max-w-md rounded-lg border border-black/10 bg-white px-3 py-2 text-sm"
          value={partyId}
          onChange={(e) => setPartyId(e.target.value)}
        >
          <option value="">—</option>
          {parties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.document})
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap gap-3">
        {(
          [
            ["Base 10%", base10, setBase10],
            ["IVA 10%", vat10, setVat10],
            ["Base 5%", base5, setBase5],
            ["IVA 5%", vat5, setVat5],
            ["Exento", exempt, setExempt],
          ] as const
        ).map(([label, value, setter]) => (
          <div key={label}>
            <Label>{label}</Label>
            <Input
              className="mt-1 w-32"
              inputMode="decimal"
              value={value}
              onChange={(e) => setter(e.target.value)}
            />
          </div>
        ))}
      </div>
      <p className="text-sm text-black/55">Total {formatPyg(total)}</p>
      {(
        [
          [isPurchase ? "Cuenta gasto / costo" : "Cuenta ingreso", expenseAccountId, setExpenseAccountId],
          ["Cuenta IVA (opcional)", vatAccountId, setVatAccountId],
          [isPurchase ? "Cuenta a pagar / caja" : "Cuenta a cobrar / caja", counterAccountId, setCounterAccountId],
        ] as const
      ).map(([label, value, setter]) => (
        <div key={label}>
          <Label>{label}</Label>
          <select
            className="mt-1 w-full max-w-xl rounded-lg border border-black/10 bg-white px-3 py-2 text-sm"
            value={value}
            onChange={(e) => setter(e.target.value)}
          >
            <option value="">{label.includes("opcional") ? "Incluir en gasto/ingreso" : "Seleccionar…"}</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.code} · {a.name}
              </option>
            ))}
          </select>
        </div>
      ))}
      {error && <p className="text-sm text-rose-600">{error}</p>}
      <Button type="submit" disabled={saving} className="bg-teal-700 text-white hover:bg-teal-600">
        {saving ? "Guardando…" : "Registrar comprobante"}
      </Button>
    </form>
  );
}

function LibrosWorkspace() {
  const { companyId, loading } = useActiveCompany();
  const { openWindow, closeWindow } = useWindowManager();
  const searchParams = useSearchParams();
  const bounds = useMemo(() => monthBounds(), []);
  const [section, setSection] = useState<"compras" | "ventas">(
    searchParams.get("section") === "ventas" ? "ventas" : "compras",
  );
  const [desde, setDesde] = useState(bounds.desde);
  const [hasta, setHasta] = useState(bounds.hasta);
  const [rows, setRows] = useState<
    {
      date: string;
      kind: string;
      timbrado: string | null;
      number: string | null;
      document: string | null;
      partyName: string | null;
      base10: number;
      vat10: number;
      base5: number;
      vat5: number;
      exempt: number;
      total: number;
    }[]
  >([]);
  const [totals, setTotals] = useState({
    base10: 0,
    vat10: 0,
    base5: 0,
    vat5: 0,
    exempt: 0,
    total: 0,
  });
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [busy, setBusy] = useState(false);

  async function loadBook() {
    if (!companyId) return;
    setBusy(true);
    const res = await fetch(
      `/api/vat-book?companyId=${companyId}&section=${section}&desde=${desde}&hasta=${hasta}`,
    );
    const data = await res.json();
    setRows(data.records || []);
    setTotals(data.totals || totals);
    setBusy(false);
  }

  useEffect(() => {
    const s = searchParams.get("section");
    if (s === "ventas" || s === "compras") setSection(s);
  }, [searchParams]);

  useEffect(() => {
    if (!companyId) return;
    void Promise.all([
      fetch(`/api/accounts?companyId=${companyId}&imputable=1`).then((r) => r.json()),
      fetch(`/api/parties?companyId=${companyId}`).then((r) => r.json()),
    ]).then(([a, p]) => {
      setAccounts(a.accounts || []);
      setParties(p.parties || []);
    });
    void loadBook();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  function openVoucher() {
    if (!companyId) return;
    openWindow({
      id: "voucher-nuevo",
      title: "Comprobante fiscal",
      kind: "form",
      content: (
        <VoucherForm
          companyId={companyId}
          accounts={accounts}
          parties={parties}
          onSaved={() => {
            closeWindow("voucher-nuevo");
            void loadBook();
          }}
        />
      ),
    });
  }

  if (loading) {
    return <div className="p-8 text-sm text-black/50">Cargando…</div>;
  }
  if (!companyId) {
    return <div className="p-8 text-sm text-black/50">Elegí una empresa primero.</div>;
  }

  return (
    <RecordsChrome
      title={section === "ventas" ? "Libro IVA ventas" : "Libro IVA compras"}
      onNew={openVoucher}
      newLabel="+ Nuevo"
      toolbar={
        <div className="flex flex-wrap items-center gap-2">
          <select
            className="h-9 rounded-lg border border-black/10 bg-white px-2 text-sm"
            value={section}
            onChange={(e) => setSection(e.target.value as "compras" | "ventas")}
          >
            <option value="compras">Compras</option>
            <option value="ventas">Ventas</option>
          </select>
          <Input type="date" className="h-9 w-auto" value={desde} onChange={(e) => setDesde(e.target.value)} />
          <Input type="date" className="h-9 w-auto" value={hasta} onChange={(e) => setHasta(e.target.value)} />
          <Button type="button" variant="outline" onClick={() => void loadBook()} disabled={busy}>
            Consultar
          </Button>
        </div>
      }
    >
      <DataTable
        headers={[
          "Fecha",
          "Tipo",
          "Timbrado",
          "Número",
          "Documento",
          "Persona",
          "Base 10%",
          "IVA 10%",
          "Base 5%",
          "IVA 5%",
          "Exento",
          "Total",
        ]}
        rows={rows.map((r) => [
          new Date(r.date).toLocaleDateString("es-PY"),
          (
            {
              PURCHASE: "Compra",
              SALE: "Venta",
              PURCHASE_CREDIT_NOTE: "NC compra",
              SALE_CREDIT_NOTE: "NC venta",
            } as Record<string, string>
          )[r.kind] || r.kind,
          r.timbrado || "—",
          r.number || "—",
          r.document || "—",
          r.partyName || "—",
          formatPyg(r.base10),
          formatPyg(r.vat10),
          formatPyg(r.base5),
          formatPyg(r.vat5),
          formatPyg(r.exempt),
          formatPyg(r.total),
        ])}
      />
      <div className="mt-4 rounded-xl border border-black/8 bg-white p-4 text-sm">
        <div className="font-medium">Totales del período</div>
        <div className="mt-2 grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div>Base 10%: {formatPyg(totals.base10)}</div>
          <div>IVA 10%: {formatPyg(totals.vat10)}</div>
          <div>Base 5%: {formatPyg(totals.base5)}</div>
          <div>IVA 5%: {formatPyg(totals.vat5)}</div>
          <div>Exento: {formatPyg(totals.exempt)}</div>
          <div>Total: {formatPyg(totals.total)}</div>
        </div>
      </div>
    </RecordsChrome>
  );
}

function LibrosIvaInner() {
  const { openWindow } = useWindowManager();

  useEffect(() => {
    openWindow({
      id: "libros-iva",
      title: "Libros IVA",
      kind: "report",
      content: <LibrosWorkspace />,
    });
  }, [openWindow]);

  return <ModuleBackdrop title="Libros IVA" />;
}

export default function LibrosIvaPage() {
  return (
    <Suspense fallback={<ModuleBackdrop title="Libros IVA" hint="Cargando…" />}>
      <LibrosIvaInner />
    </Suspense>
  );
}
