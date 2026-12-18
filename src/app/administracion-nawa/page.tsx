import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getPlatformAdmin } from "@/lib/platform-session";
import { PlatformWorkspace } from "./workspace";

async function ProtectedPlatform() {
  const admin = await getPlatformAdmin();
  if (!admin) redirect("/ingresar");
  return <PlatformWorkspace admin={admin} />;
}

export default function PlatformPage() {
  return <Suspense fallback={<p className="p-8">Cargando administración de NAWA…</p>}><ProtectedPlatform /></Suspense>;
}
