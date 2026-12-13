"use client";

import { useCallback, useState } from "react";
import { createPortal } from "react-dom";

export function ConfirmDialog({
  open,
  title,
  message,
  onCancel,
  onAccept,
}: {
  open: boolean;
  title: string;
  message: string;
  onCancel: () => void;
  onAccept: () => void;
}) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/25">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="summa-confirm-title"
        className="w-[min(92vw,360px)] rounded-xl bg-white px-5 py-4 shadow-xl"
      >
        <h2
          id="summa-confirm-title"
          className="text-[16px] font-semibold text-teal-800"
        >
          {title}
        </h2>
        <p className="mt-2 text-[13px] text-black/75">{message}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className="rounded-md bg-black/[0.06] px-3 py-1.5 text-[13px] text-black/70 hover:bg-black/10"
            onClick={onCancel}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="rounded-md bg-teal-800 px-3.5 py-1.5 text-[13px] font-medium text-white hover:bg-teal-700"
            onClick={onAccept}
          >
            Aceptar
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function useConfirmDialog() {
  const [state, setState] = useState<{
    title: string;
    message: string;
    resolve: (value: boolean) => void;
  } | null>(null);

  const confirm = useCallback((title: string, message: string) => {
    return new Promise<boolean>((resolve) => {
      setState({ title, message, resolve });
    });
  }, []);

  const dialog = (
    <ConfirmDialog
      open={Boolean(state)}
      title={state?.title || ""}
      message={state?.message || ""}
      onCancel={() => {
        state?.resolve(false);
        setState(null);
      }}
      onAccept={() => {
        state?.resolve(true);
        setState(null);
      }}
    />
  );

  return { confirm, dialog };
}
