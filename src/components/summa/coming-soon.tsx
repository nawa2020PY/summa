"use client";

import { useEffect } from "react";
import { ModuleBackdrop } from "@/components/summa/module-backdrop";
import { useWindowManager } from "@/components/summa/window-manager";
import { RecordsChrome } from "@/components/summa/records-list";

export function ComingSoonPage({
  id,
  title,
  detail,
}: {
  id: string;
  title: string;
  detail?: string;
}) {
  const { openWindow } = useWindowManager();

  useEffect(() => {
    openWindow({
      id,
      title,
      kind: "list",
      content: (
        <RecordsChrome title={title} paginated={false}>
          <div className="rounded-xl border border-dashed border-black/15 bg-white p-8 text-sm text-black/55">
            {detail ||
              "Pantalla prevista en el menú de Movimientos. Se habilitará en el próximo avance funcional."}
          </div>
        </RecordsChrome>
      ),
    });
  }, [openWindow, id, title, detail]);

  return <ModuleBackdrop title={title} />;
}
