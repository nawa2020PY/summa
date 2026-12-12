"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { BackHomeLink } from "@/components/summa/back-home-link";

function ConfirmInner() {
  const params = useSearchParams();
  const router = useRouter();
  const [message, setMessage] = useState("Confirmando…");

  useEffect(() => {
    const token = params.get("token");
    if (!token) {
      setMessage("Falta el token.");
      return;
    }
    fetch("/api/auth/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Error");
        setMessage("Correo confirmado. Redirigiendo…");
        router.replace("/app");
        router.refresh();
      })
      .catch((err: Error) => setMessage(err.message));
  }, [params, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[oklch(0.14_0.02_250)] text-white">
      <div className="rounded-xl border border-white/10 bg-white/5 px-6 py-4 text-center">
        <p>{message}</p>
        <p className="mt-3">
          <BackHomeLink />
        </p>
        <p className="mt-2 text-sm">
          <Link href="/ingresar" className="text-teal-200 underline">
            Ingresar
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function ConfirmPage() {
  return (
    <Suspense>
      <ConfirmInner />
    </Suspense>
  );
}
