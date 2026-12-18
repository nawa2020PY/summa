"use client";

import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BrandLogo } from "@/components/summa/brand-logo";
import { BackHomeLink } from "@/components/summa/back-home-link";
import { PublicPageShell } from "@/components/summa/public-page-shell";
import { InitialPasswordField } from "@/components/summa/initial-password-field";
import { readRecentEmails, rememberRecentEmail } from "@/lib/recent-emails";
import { cn } from "@/lib/utils";

type Verification = {
  challenge: string;
  step: "temporary" | "email" | "enroll" | "totp";
  setupKey?: string;
  setupQr?: string;
  setupEmail?: string;
};

export default function LoginPage() {
  const router = useRouter();
  const emailWrapRef = useRef<HTMLDivElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [recentEmails, setRecentEmails] = useState<string[]>([]);
  const [emailOpen, setEmailOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const [loading, setLoading] = useState(false);
  const [verification, setVerification] = useState<Verification | null>(null);
  const [recovery, setRecovery] = useState<{ codes: string[]; next: string } | null>(null);

  useEffect(() => {
    const recent = readRecentEmails();
    setRecentEmails(recent);
    if (recent[0]) setEmail(recent[0]);
    const url = new URL(window.location.href);
    if (url.searchParams.get("contrasena") === "actualizada") {
      setPasswordUpdated(true);
      url.searchParams.delete("contrasena");
      window.history.replaceState(window.history.state, "", url);
    }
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

  function go(next: string) {
    router.replace(next === "/administracion-nawa" ? next : next === "/app" ? next : "/app/seleccionar-empresa");
    router.refresh();
  }

  async function submit(body: object, loginEmail: string) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "No se pudo ingresar");
        return;
      }
      if (data.challenge) {
        setPassword("");
        setVerification(data);
        return;
      }
      const list = rememberRecentEmail(loginEmail) || readRecentEmails();
      setRecentEmails(list);
      if (data.recoveryCodes?.length) setRecovery({ codes: data.recoveryCodes, next: data.next });
      else go(data.next);
    } catch {
      setError("No se pudo conectar con SUMMA. Probá de nuevo.");
    } finally {
      setLoading(false);
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const nextEmail = String(fd.get("email") || email).trim();
    setEmail(nextEmail);
    await submit({ email: nextEmail, password: String(fd.get("password") || password) }, nextEmail);
  }

  async function submitVerification(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!verification) return;
    const fd = new FormData(e.currentTarget);
    const newPassword = String(fd.get("newPassword") || "");
    if (verification.step === "temporary" && newPassword !== fd.get("confirmPassword")) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    await submit({
      challenge: verification.challenge,
      ...(verification.step === "temporary" ? { newPassword } : { code: String(fd.get("code") || "") }),
    }, email);
  }

  function pickEmail(value: string) {
    setEmail(value);
    setPassword("");
    setEmailOpen(false);
  }

  if (verification || recovery) {
    return (
      <PublicPageShell>
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/5 p-8 shadow-2xl">
          <BrandLogo className="mb-6 h-14 w-auto max-w-full object-contain" />
          {recovery ? (
            <div className="space-y-4">
              <h1 className="text-xl font-semibold">Códigos de recuperación</h1>
              <p className="text-sm text-white/75">Guardá estos códigos en un lugar seguro. Cada uno se usa una sola vez si perdés acceso a la app autenticadora.</p>
              <ul className="grid grid-cols-2 gap-2 rounded bg-black/20 p-4 font-mono text-sm">
                {recovery.codes.map((code) => <li key={code}>{code}</li>)}
              </ul>
              <Button onClick={() => go(recovery.next)}>Ya guardé los códigos</Button>
            </div>
          ) : verification && (
            <form key={verification.challenge} onSubmit={submitVerification} className="space-y-4">
              <h1 className="text-xl font-semibold">
                {verification.step === "temporary" ? "Cambiá tu contraseña inicial" : verification.step === "enroll" ? "Vinculá tu app autenticadora" : "Verificá tu ingreso"}
              </h1>
              {verification.step === "temporary" ? (
                <>
                  <InitialPasswordField name="newPassword" label="Nueva contraseña (mínimo 14 caracteres)" autoFocus />
                  <InitialPasswordField name="confirmPassword" label="Repetí la nueva contraseña" />
                </>
              ) : (
                <>
                  {verification.step === "enroll" && (
                    <div className="space-y-2 text-sm text-white/80">
                      <p>En tu app autenticadora, elegí <strong>Agregar cuenta → Escanear código QR</strong>. Después, ingresá el código de 6 dígitos que muestra la app.</p>
                      {verification.setupQr && (
                        <Image
                          src={verification.setupQr}
                          width={256}
                          height={256}
                          unoptimized
                          alt="Código QR para vincular SUMMA con tu app autenticadora"
                          className="mx-auto block h-auto max-w-full rounded-lg bg-white"
                        />
                      )}
                      <details className="rounded-md border border-white/15 p-3">
                        <summary className="cursor-pointer text-teal-200">Usar clave manual</summary>
                        <p className="mt-2">Elegí el tipo «Basada en tiempo».</p>
                        <p>Cuenta: SUMMA · {verification.setupEmail}</p>
                        <code className="mt-2 block select-all break-all rounded bg-black/25 p-2 text-white">{verification.setupKey}</code>
                      </details>
                    </div>
                  )}
                  <Label htmlFor="code">
                    {verification.step === "email" ? "Código de 6 dígitos que enviamos a tu correo" : verification.step === "totp" ? "Código de la app o código de recuperación" : "Código que muestra la app"}
                  </Label>
                  <Input id="code" name="code" autoComplete="one-time-code" inputMode={verification.step === "totp" ? "text" : "numeric"} maxLength={32} required autoFocus
                    className="h-10 border-white/30 bg-black/30 text-white caret-teal-200 focus-visible:border-teal-300 focus-visible:ring-teal-400/40" />
                </>
              )}
              {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={loading}>{loading ? "Verificando…" : "Continuar"}</Button>
                <Button type="button" variant="ghost" disabled={loading}
                  className="border border-white/25 text-white hover:bg-white/10 hover:text-white"
                  onClick={() => { setVerification(null); setPassword(""); setError(null); }}>Volver al ingreso</Button>
              </div>
            </form>
          )}
        </div>
      </PublicPageShell>
    );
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
        {passwordUpdated && (
          <p role="status" className="mb-4 rounded-md border border-teal-300/30 bg-teal-950/60 p-3 text-sm text-teal-100">
            Contraseña actualizada. Ingresá con tu nueva contraseña.
          </p>
        )}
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
