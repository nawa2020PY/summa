"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function RegisterPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [planCode, setPlanCode] = useState("trial");
  const [error, setError] = useState<string | null>(null);
  const [confirmPath, setConfirmPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, email, password, planCode }),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error || "No se pudo registrar");
      return;
    }
    setConfirmPath(data.confirmPath);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[oklch(0.14_0.02_250)] px-4 text-white">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-8 shadow-2xl backdrop-blur"
      >
        <div className="mb-6 font-[family-name:var(--font-display)] text-3xl">SUMMA</div>
        <h1 className="mb-1 text-xl font-semibold">Crear cuenta</h1>
        <p className="mb-6 text-sm text-white/60">
          Suscriptor con acceso total. Confirmación por correo (enlace en esta
          pantalla en el entorno de prueba).
        </p>
        {confirmPath ? (
          <div className="space-y-4 rounded-xl bg-teal-500/15 p-4 text-sm text-teal-50">
            <p>Cuenta creada. Confirmá el correo para ingresar:</p>
            <Link className="underline" href={confirmPath}>
              Confirmar ahora
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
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
            <div>
              <Label className="text-white/80">Plan</Label>
              <select
                value={planCode}
                onChange={(e) => setPlanCode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-white/15 bg-black/20 px-3 py-2 text-sm"
              >
                <option value="trial">Trial</option>
                <option value="profesional">Profesional</option>
                <option value="estudio">Estudio</option>
              </select>
            </div>
            {error && <p className="text-sm text-rose-300">{error}</p>}
            <Button
              type="submit"
              disabled={loading}
              className="w-full bg-teal-400 text-teal-950 hover:bg-teal-300"
            >
              {loading ? "Creando…" : "Crear cuenta"}
            </Button>
          </div>
        )}
        <p className="mt-6 text-center text-sm text-white/50">
          ¿Ya tenés cuenta?{" "}
          <Link href="/ingresar" className="text-teal-200 underline">
            Ingresar
          </Link>
        </p>
      </form>
    </div>
  );
}
