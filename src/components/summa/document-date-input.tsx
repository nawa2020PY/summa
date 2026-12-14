"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { parseIsoDate } from "@/lib/exchange-rate-lookup";

type Props = {
  value: string;
  disabled?: boolean;
  onCommit: (date: string) => void;
};

export function DocumentDateInput({ value, disabled, onCommit }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);

  return (
    <>
      <Input
        aria-label="Fecha"
        aria-invalid={invalid}
        className="mt-1 w-36"
        placeholder="DD/MM/AAAA"
        inputMode="numeric"
        disabled={disabled}
        value={draft ?? value.split("-").reverse().join("/")}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, "").slice(0, 8);
          setDraft([digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join("/"));
          setInvalid(false);
        }}
        onBlur={() => {
          if (draft === null) return;
          const iso = draft.split("/").reverse().join("-");
          if (!parseIsoDate(iso)) {
            setInvalid(Boolean(draft));
            onCommit("");
            return;
          }
          setDraft(null);
          onCommit(iso);
        }}
      />
      {invalid && <p className="mt-1 max-w-36 text-xs text-rose-700">Ingresá una fecha válida.</p>}
    </>
  );
}
