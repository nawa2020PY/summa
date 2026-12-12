import Link from "next/link";
import { BrandLogo } from "@/components/summa/brand-logo";

export default function HomePage() {
  return (
    <div className="relative min-h-screen overflow-hidden bg-[oklch(0.12_0.025_250)] text-white">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,oklch(0.4_0.1_210_/0.45),transparent_42%),radial-gradient(circle_at_80%_70%,oklch(0.35_0.08_70_/0.35),transparent_45%),linear-gradient(160deg,oklch(0.14_0.03_250),oklch(0.1_0.02_250))]" />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.12]"
        style={{
          backgroundImage:
            "url(\"data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%23ffffff' fill-opacity='0.4'%3E%3Cpath d='M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E\")",
        }}
      />
      <header className="relative z-10 mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <BrandLogo priority className="h-12 w-auto max-w-[220px] object-contain object-left" />
        <div className="flex gap-3">
          <Link
            href="/ingresar"
            className="rounded-lg px-4 py-2 text-sm text-white hover:bg-white/10"
          >
            Ingresar
          </Link>
          <Link
            href="/registro?plan=trial"
            className="rounded-lg bg-teal-500 px-4 py-2 text-sm font-medium text-teal-950 hover:bg-teal-400"
          >
            Probar Trial
          </Link>
        </div>
      </header>
      <main className="relative z-10 mx-auto flex max-w-6xl flex-col gap-8 px-6 pb-24 pt-16 md:pt-24">
        <p className="max-w-xl text-sm uppercase tracking-[0.2em] text-teal-200/80">
          Contabilidad · Paraguay · SaaS
        </p>
        <h1 className="max-w-3xl">
          <BrandLogo priority className="h-auto w-full max-w-xl object-contain object-left" />
        </h1>
        <p className="max-w-xl text-lg text-white/70 md:text-xl">
          Plan de cuentas RG 49/14, asientos, comprobantes y libros IVA — para
          empresas y estudios, por suscripción.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/registro?plan=trial"
            className="rounded-lg bg-teal-400 px-5 py-3 text-base font-medium text-teal-950 hover:bg-teal-300"
          >
            Crear cuenta Trial
          </Link>
          <Link
            href="/registro"
            className="rounded-lg border border-white/20 bg-white/5 px-5 py-3 text-base text-white hover:bg-white/10"
          >
            Registrarse con un plan
          </Link>
          <Link
            href="/ingresar"
            className="rounded-lg border border-white/20 bg-white/5 px-5 py-3 text-base text-white hover:bg-white/10"
          >
            Ya tengo cuenta
          </Link>
        </div>
        <p className="text-sm text-white/45">
          Desarrollo local · ver README para cuenta de prueba del seed.
        </p>
      </main>
    </div>
  );
}
