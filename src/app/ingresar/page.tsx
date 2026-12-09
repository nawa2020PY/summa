"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { readRecentEmails, rememberRecentEmail } from "@/lib/recent-emails";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [recentEmails, setRecentEmails] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const recent = readRecentEmails();
    setRecentEmails(recent);
    if (recent[0]) setEmail(recent[0]);
  }, []);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const nextEmail = String(fd.get("email") || email).trim();
    const nextPassword = String(fd.get("password") || password);
    setEmail(nextEmail);
    setPassword(nextPassword);
    setLoading(true);
    setError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: nextEmail, password: nextPassword }),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setError(data.error || "No se pudo ingresar");
      return;
    }
    rememberRecentEmail(nextEmail);
    setRecentEmails(readRecentEmails());
    router.push("/app/seleccionar-empresa");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[oklch(0.14_0.02_250)] px-4 text-white">
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-8 shadow-2xl backdrop-blur"
        autoComplete="on"
        method="post"
      >
        <div className="mb-6 font-[family-name:var(--font-display)] text-3xl">SUMMA</div>
        <h1 className="mb-6 text-xl font-semibold">Ingresar</h1>
        <div className="space-y-4">
          <div>
            <Label htmlFor="summa-email" className="text-white/80">
              Correo
            </Label>
            {recentEmails.length > 0 && (
              <div className="mt-1 mb-2">
                <Label htmlFor="summa-recent-email" className="text-xs text-white/45">
                  Últimos correos usados
                </Label>
                <select
                  id="summa-recent-email"
                  className="mt-1 w-full rounded-lg border border-white/15 bg-black/20 px-2.5 py-2 text-sm text-white outline-none focus-visible:border-teal-300"
                  value={recentEmails.includes(email.toLowerCase()) ? email.toLowerCase() : ""}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setPassword("");
                  }}
                >
                  <option value="" className="bg-[oklch(0.18_0.02_250)]">
                    Elegir un correo reciente…
                  </option>
                  {recentEmails.map((item) => (
                    <option key={item} value={item} className="bg-[oklch(0.18_0.02_250)]">
                      {item}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <Input
              id="summa-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="o escribí un correo nuevo"
              className="mt-1 border-white/15 bg-black/20 text-white placeholder:text-white/30"
            />
          </div>
          <div>
            <Label htmlFor="summa-password" className="text-white/80">
              Clave
            </Label>
            <Input
              id="summa-password"
              name="password"
              type="password"
              autoComplete="current-password"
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
