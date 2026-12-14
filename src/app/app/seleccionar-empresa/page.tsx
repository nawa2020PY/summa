"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { BrandLogo } from "@/components/summa/brand-logo";
import { BackHomeLink } from "@/components/summa/back-home-link";
import { PublicPageShell } from "@/components/summa/public-page-shell";

type Company = {
  id: string;
  legalName: string;
  tradeName: string | null;
  ruc: string;
  activity: string | null;
};

export default function SeleccionarEmpresaPage() {
  const router = useRouter();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [canCreateCompany, setCanCreateCompany] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);

  useEffect(() => {
    void fetch("/api/companies")
      .then((r) => r.json())
      .then((d) => {
        if (d.error) setError(d.error);
        else {
          setCompanies(d.companies || []);
          setCanCreateCompany(Boolean(d.canCreateCompany));
        }
      })
      .finally(() => setLoading(false));
  }, []);

  async function choose(id: string) {
    setPicking(id);
    setError(null);
    const res = await fetch("/api/companies/active", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId: id }),
    });
    const data = await res.json();
    setPicking(null);
    if (!res.ok) {
      setError(data.error || "No se pudo activar la empresa");
      return;
    }
    router.replace("/app");
    router.refresh();
  }

  return (
    <PublicPageShell>
      <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-white/5 p-8 shadow-2xl backdrop-blur">
        <p className="mb-4">
          <BackHomeLink />
        </p>
        <Link href="/" title="Volver a la página principal">
          <BrandLogo priority className="mb-4 h-16 w-auto max-w-full object-contain object-left" />
        </Link>
        <h1 className="text-xl font-semibold">Elegí la empresa de trabajo</h1>
        <p className="mt-2 text-sm text-white/55">
          Suscriptor y Operador deben seleccionar una empresa al ingresar. Todo el
          workspace usará esa empresa hasta que la cambies.
        </p>

        {loading && <p className="mt-8 text-sm text-white/50">Cargando empresas…</p>}
        {error && <p className="mt-4 text-sm text-rose-300">{error}</p>}

        {!loading && companies.length === 0 && (
          <div className="mt-8 space-y-4">
            <p className="text-sm text-white/70">No hay empresas activas disponibles.</p>
            {canCreateCompany && <Button
              className="bg-teal-400 text-teal-950 hover:bg-teal-300"
              onClick={() => router.push("/app/empresas")}
            >
              Ir a crear empresa
            </Button>}
          </div>
        )}

        <ul className="mt-8 space-y-2">
          {companies.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                disabled={picking !== null}
                onClick={() => void choose(c.id)}
                className="flex w-full items-start gap-3 rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-left transition hover:border-teal-300/40 hover:bg-white/5 disabled:opacity-60"
              >
                <Building2 className="mt-0.5 size-5 shrink-0 text-teal-200/80" />
                <span className="min-w-0">
                  <span className="block font-medium text-white">
                    {picking === c.id ? "Activando…" : c.legalName}
                  </span>
                  <span className="mt-0.5 block text-xs text-white/50">
                    RUC {c.ruc}
                    {c.activity ? ` · ${c.activity}` : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-center">
          <BackHomeLink />
        </p>
      </div>
    </PublicPageShell>
  );
}
