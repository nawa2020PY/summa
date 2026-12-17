"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandLogo } from "@/components/summa/brand-logo";
import { BackHomeLink } from "@/components/summa/back-home-link";
import { PublicPageShell } from "@/components/summa/public-page-shell";
import { readRecentEmails, rememberRecentEmail } from "@/lib/recent-emails";
import { cn } from "@/lib/utils";

export default function LoginPage() {
  const router = useRouter();
  const emailWrapRef = useRef<HTMLDivElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [recentEmails, setRecentEmails] = useState<string[]>([]);
  const [emailOpen, setEmailOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const recent = readRecentEmails();
    setRecentEmails(recent);
    if (recent[0]) setEmail(recent[0]);
  }, []);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (!emailWrapRef.current?.contains(e.target as Node)) {
        setEmailOpen(false);
      }
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const filteredRecent = recentEmails.filter((item) => {
    const q = email.trim().toLowerCase();
    if (!q) return true;
    return item.includes(q);
  });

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
    const list = rememberRecentEmail(nextEmail) || readRecentEmails();
    setRecentEmails(list);
    router.replace(data.next === "/app" ? "/app" : "/app/seleccionar-empresa");
    router.refresh();
  }

  function pickEmail(value: string) {
    setEmail(value);
    setPassword("");
    setEmailOpen(false);
  }

  return (
    <PublicPageShell>
      <form
        onSubmit={onSubmit}
        className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-8 shadow-2xl backdrop-blur"
        autoComplete="on"
        method="post"
      >
        <p className="mb-4">
          <BackHomeLink />
        </p>
        <Link href="/" title="Volver a la página principal">
          <BrandLogo priority className="mb-6 h-16 w-auto max-w-full object-contain object-left" />
        </Link>
        <h1 className="mb-6 text-xl font-semibold">Ingresar</h1>
        <div className="space-y-4">
          <div ref={emailWrapRef} className="relative">
            <Label htmlFor="summa-email" className="text-white/80">
              Correo
            </Label>
            <Input
              id="summa-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              list="summa-recent-emails-datalist"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setEmailOpen(true);
              }}
              onFocus={() => setEmailOpen(true)}
              required
              placeholder={
                recentEmails.length
                  ? "Elegí un correo reciente o escribí uno nuevo"
                  : "escribí tu correo"
              }
              className="mt-1 border-white/15 bg-black/20 text-white placeholder:text-white/30"
            />
            <datalist id="summa-recent-emails-datalist">
              {recentEmails.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>

            {emailOpen && recentEmails.length > 0 && (
              <div className="absolute left-0 right-0 z-20 mt-1 overflow-hidden rounded-lg border border-white/15 bg-[oklch(0.18_0.02_250)] shadow-xl">
                <div className="border-b border-white/10 px-2.5 py-1.5 text-[11px] text-white/45">
                  Últimos correos usados
                </div>
                <ul className="max-h-48 overflow-auto py-1">
                  {filteredRecent.length === 0 ? (
                    <li className="px-2.5 py-2 text-[12px] text-white/40">
                      Sin coincidencias
                    </li>
                  ) : (
                    filteredRecent.map((item) => (
                      <li key={item}>
                        <button
                          type="button"
                          className={cn(
                            "block w-full px-2.5 py-2 text-left text-sm hover:bg-teal-500/20",
                            item === email.toLowerCase() && "bg-teal-500/15",
                          )}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => pickEmail(item)}
                        >
                          {item}
                        </button>
                      </li>
                    ))
                  )}
                </ul>
              </div>
            )}
          </div>
          <div>
            <Label htmlFor="summa-password" className="text-white/80">
              Clave
            </Label>
            <div className="relative mt-1">
              <Input
                id="summa-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="border-white/15 bg-black/20 pr-10 text-white"
              />
              <button
                type="button"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-white/50 hover:text-white/90"
                aria-label={showPassword ? "Ocultar clave" : "Mostrar clave"}
                title={showPassword ? "Ocultar clave" : "Mostrar clave"}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? (
                  <EyeOff className="size-4" />
                ) : (
                  <Eye className="size-4" />
                )}
              </button>
            </div>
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
        <p className="mt-3 text-center">
          <BackHomeLink />
        </p>
      </form>
    </PublicPageShell>
  );
}
