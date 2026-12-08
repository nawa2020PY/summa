"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error || "No se pudo ingresar");
      return;
    }
    router.push("/app/seleccionar-empresa");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[oklch(0.14_0.02_250)] px-4 text-white">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-8 shadow-2xl backdrop-blur"
        autoComplete="on"
      >
        <div className="mb-6 font-[family-name:var(--font-display)] text-3xl">SUMMA</div>
        <h1 className="mb-6 text-xl font-semibold">Ingresar</h1>
        <div className="space-y-4">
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
            <Label className="text-white/80">Clave</Label>
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="mt-1 border-white/15 bg-black/20 text-white"
            />
          </div>
          {error && <p className="text-sm text-rose-300">{error}</p>}
          <Button
            type="submit"
            disabled={loading}
            className="w-full bg-teal-400 text-teal-950 hover:bg-teal-300"
          >
            {loading ? "Ingresando…" : "Ingresar"}
          </Button>
        </div>
        <p className="mt-6 text-center text-sm text-white/50">
          <Link href="/registro" className="text-teal-200 underline">
            Crear cuenta
          </Link>
        </p>
      </form>
    </div>
  );
}
