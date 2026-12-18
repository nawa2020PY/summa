"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function InitialPasswordField({
  name,
  label,
  autoFocus,
  autoComplete = "new-password",
  minLength = 14,
}: {
  name: string;
  label: string;
  autoFocus?: boolean;
  autoComplete?: "current-password" | "new-password";
  minLength?: number;
}) {
  const [visible, setVisible] = useState(false);
  const action = visible ? "Ocultar" : "Mostrar";

  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => setVisible(false), 5_000);
    return () => window.clearTimeout(timer);
  }, [visible]);

  return (
    <div className="grid gap-2">
      <Label htmlFor={name} className="text-white/90">{label}</Label>
      <div
        className="relative"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setVisible(false);
        }}
      >
        <Input
          id={name}
          name={name}
          type={visible ? "text" : "password"}
          minLength={minLength}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          required
          className="h-10 border-white/30 bg-black/30 pr-11 text-white caret-teal-200 focus-visible:border-teal-300 focus-visible:ring-teal-400/40"
        />
        <button
          type="button"
          aria-controls={name}
          aria-label={`${action}: ${label}`}
          title={visible ? "Ocultar contraseña" : "Mostrar contraseña durante 5 segundos"}
          className="absolute inset-y-1 right-1 flex w-9 items-center justify-center rounded-md text-white/75 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-teal-300"
          onClick={() => setVisible((value) => !value)}
        >
          {visible ? <EyeOff aria-hidden="true" className="size-4" /> : <Eye aria-hidden="true" className="size-4" />}
        </button>
      </div>
    </div>
  );
}
