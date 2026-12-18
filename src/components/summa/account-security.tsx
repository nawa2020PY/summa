"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { authOptions } from "@/lib/platform-options";

type Settings = { selected: number | null; effective: number; defaultLevel: number; allowed: number[]; smtpConfigured: boolean };

export function AccountSecurity() {
  const [config, setConfig] = useState<Settings | null>(null);
  const [level, setLevel] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/account/security", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("No se pudo consultar la política.");
        const settings: Settings = await res.json();
        setConfig(settings);
        setLevel(settings.selected?.toString() ?? "");
      })
      .catch((error) => { if (!controller.signal.aborted) setMessage(error.message); });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = new FormData(form).get("password");
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/account/security", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ level: level ? Number(level) : null, password }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error);
      form.reset();
      setMessage("Política guardada. Se aplicará al próximo ingreso. Las sesiones con un nivel insuficiente deberán volver a ingresar.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-lg space-y-3 text-sm text-slate-800">
      {config ? <form onSubmit={save} className="space-y-3">
        <p>Nivel actual: {authOptions.find(([id]) => id === config.effective)?.[1]}</p>
        <label className="grid gap-2">Nivel de autenticación para tus operadores
          <select className="h-9 rounded-md border border-slate-300 bg-white px-2" value={level} onChange={(e) => setLevel(e.target.value)}>
            <option value="">Predeterminado de NAWA (nivel {config.defaultLevel})</option>
            {authOptions.filter(([id]) => config.allowed.includes(id)).map(([id, label]) =>
              <option key={id} value={id} disabled={id > 1 && !config.smtpConfigured}>{id} · {label}</option>)}
          </select>
        </label>
        {!config.smtpConfigured && <p>El correo de verificación todavía no está configurado por NAWA.</p>}
        <label className="grid gap-2">Confirmá tu contraseña
          <Input name="password" type="password" autoComplete="current-password" required />
        </label>
        <Button type="submit" disabled={busy}>Guardar política</Button>
      </form> : !message && <p>Cargando opciones…</p>}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
