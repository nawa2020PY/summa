"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { InitialPasswordField } from "@/components/summa/initial-password-field";
import { Button } from "@/components/ui/button";

export default function ChangePasswordPage() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const newPassword = form.get("newPassword");
    if (newPassword !== form.get("confirmPassword")) {
      setError("Las contraseñas nuevas no coinciden.");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/account/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ currentPassword: form.get("currentPassword"), newPassword }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo cambiar la contraseña.");
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo cambiar la contraseña.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto mt-8 max-w-md space-y-5 rounded-xl border border-white/15 bg-slate-900 p-6 text-white shadow-lg">
      <h1 className="text-xl font-semibold">Cambiar contraseña</h1>
      {saved ? (
        <div className="space-y-4">
          <p role="status" className="text-sm text-teal-200">Contraseña actualizada. Volvé a ingresar con tu nueva contraseña.</p>
          <Link href="/ingresar" className="font-medium text-teal-200 underline">Iniciar sesión</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <fieldset disabled={busy} className="space-y-4">
            <InitialPasswordField name="currentPassword" label="Contraseña actual" autoComplete="current-password" minLength={1} autoFocus />
            <InitialPasswordField name="newPassword" label="Nueva contraseña (mínimo 14 caracteres)" />
            <InitialPasswordField name="confirmPassword" label="Repetí la nueva contraseña" />
          </fieldset>
          <p className="text-sm text-slate-300">Al guardar se cerrarán las sesiones activas de tu cuenta.</p>
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar contraseña"}</Button>
            {!busy && <Link href="/app" className="text-sm text-slate-200 hover:underline">Cancelar</Link>}
          </div>
        </form>
      )}
    </section>
  );
}
