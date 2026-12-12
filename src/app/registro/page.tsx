"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandLogo } from "@/components/summa/brand-logo";

export default function RegisterPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
      body: JSON.stringify({ name, email, password }),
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
        <BrandLogo priority className="mb-6 h-16 w-auto max-w-full object-contain object-left" />
        <h1 className="mb-1 text-xl font-semibold">Crear cuenta Trial</h1>
        <p className="mb-6 text-sm text-white/60">
          Autoregistro solo en plan Trial. Los planes pagos los asigna el
          administrador. En local, el enlace de confirmación aparece acá.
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
            {error && <p className="text-sm text-rose-300">{error}</p>}
            <Button
              type="submit"
              disabled={loading}
              className="w-full bg-teal-400 text-teal-950 hover:bg-teal-300"
            >
              {loading ? "Creando…" : "Crear cuenta Trial"}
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
