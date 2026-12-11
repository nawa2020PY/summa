"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

type AlertTone = "info" | "error" | "success";

type AlertRequest = {
  title: string;
  message: string;
  tone: AlertTone;
};

type ShowAlertOpts = {
  title?: string;
  tone?: AlertTone;
};

type AppAlertContextValue = {
  /** Modal con título, mensaje y Aceptar. La promesa termina al cerrar. */
  showAlert: (message: string, opts?: ShowAlertOpts) => Promise<void>;
};

const AppAlertContext = createContext<AppAlertContextValue | null>(null);

let imperativeShow: AppAlertContextValue["showAlert"] | null = null;

function defaultTitle(tone: AlertTone) {
  if (tone === "success") return "Confirmación";
  return "Aviso";
}

/** Para código sin hook (p. ej. reemplazo de window.alert). */
export function showAppAlert(message: string, opts?: ShowAlertOpts) {
  if (imperativeShow) return imperativeShow(message, opts);
  if (typeof window !== "undefined") {
    const title = opts?.title || defaultTitle(opts?.tone || "info");
    window.alert(`${title}\n\n${message}`);
  }
  return Promise.resolve();
}

export function useAppAlert() {
  const ctx = useContext(AppAlertContext);
  if (!ctx) {
    return { showAlert: showAppAlert } satisfies AppAlertContextValue;
  }
  return ctx;
}

/**
 * Cuando `message` tiene texto, abre el modal y limpia el estado.
 * Útil para pantallas que aún usan `setError`.
 */
export function ControlMessage({
  message,
  title = "Aviso",
  tone = "error",
  onClear,
}: {
  message: string | null | undefined;
  title?: string;
  tone?: AlertTone;
  onClear: () => void;
}) {
  const { showAlert } = useAppAlert();
  const last = useRef<string | null>(null);
  const clearRef = useRef(onClear);
  clearRef.current = onClear;

  useEffect(() => {
    const text = message?.trim() || "";
    if (!text) {
      last.current = null;
      return;
    }
    if (last.current === text) return;
    last.current = text;
    void showAlert(text, { title, tone }).finally(() => {
      clearRef.current();
    });
  }, [message, title, tone, showAlert]);

  return null;
}

export function AppAlertProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [req, setReq] = useState<AlertRequest | null>(null);
  const resolveRef = useRef<(() => void) | null>(null);

  const showAlert = useCallback((message: string, opts?: ShowAlertOpts) => {
    const text = String(message || "").trim();
    if (!text) return Promise.resolve();
    const tone = opts?.tone || "info";
    return new Promise<void>((resolve) => {
      resolveRef.current?.();
      resolveRef.current = resolve;
      setReq({
        message: text,
        title: (opts?.title || defaultTitle(tone)).trim() || defaultTitle(tone),
        tone,
      });
      setOpen(true);
    });
  }, []);

  useEffect(() => {
    imperativeShow = showAlert;
    return () => {
      if (imperativeShow === showAlert) imperativeShow = null;
    };
  }, [showAlert]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const previous = window.alert.bind(window);
    window.alert = (msg?: unknown) => {
      void showAlert(msg == null ? "" : String(msg), {
        title: "Aviso",
        tone: "info",
      });
    };
    return () => {
      window.alert = previous;
    };
  }, [showAlert]);

  const value = useMemo(() => ({ showAlert }), [showAlert]);

  function close() {
    setOpen(false);
    const done = resolveRef.current;
    resolveRef.current = null;
    done?.();
  }

  return (
    <AppAlertContext.Provider value={value}>
      {children}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="gap-0 overflow-hidden rounded-lg border border-black/15 bg-white p-0 shadow-lg sm:max-w-[26rem]"
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              close();
            }
          }}
        >
          <div className="px-5 pt-5 pb-4">
            <DialogHeader className="gap-2">
              <DialogTitle className="font-sans text-[15px] font-bold leading-snug text-emerald-800">
                {req?.title || "Aviso"}
              </DialogTitle>
              <DialogDescription className="font-sans text-sm leading-relaxed whitespace-pre-wrap text-black">
                {req?.message || ""}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-5 flex justify-end">
              <Button
                type="button"
                className="min-w-[5.5rem] rounded-md bg-teal-900 px-4 text-white hover:bg-teal-800"
                autoFocus
                onClick={close}
              >
                Aceptar
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </AppAlertContext.Provider>
  );
}
