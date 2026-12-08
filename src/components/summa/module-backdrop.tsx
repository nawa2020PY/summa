"use client";

export function ModuleBackdrop({
  title,
  hint = "La ficha se abre como ventana. Podés minimizarla en el dock inferior.",
}: {
  title: string;
  hint?: string;
}) {
  return (
    <div className="flex h-full flex-col justify-end p-8 pb-20">
      <div className="max-w-md rounded-2xl border border-white/10 bg-black/20 p-5 backdrop-blur-sm">
        <p className="text-xs uppercase tracking-[0.16em] text-teal-200/60">Módulo</p>
        <h2 className="mt-1 font-[family-name:var(--font-display)] text-2xl text-white/90">
          {title}
        </h2>
        <p className="mt-2 text-sm text-white/45">{hint}</p>
      </div>
    </div>
  );
}
