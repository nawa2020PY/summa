"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { internationalWhatsAppNumber, supportWhatsAppChanged } from "@/lib/support-contact";

const size = 44;
const margin = 12;
const dockClearance = 48;
const storageKey = "summa:support-whatsapp-position";
const greeting = "¡Hola! Necesito ayuda con SUMMA. ¿Podrían asistirme?";
type Point = { x: number; y: number };
type Drag = { pointerId: number; start: Point; origin: Point; moved: boolean };

function keepInView(point: Point): Point {
  const maxX = Math.max(0, window.innerWidth - size);
  const maxY = Math.max(0, window.innerHeight - size);
  const marginX = Math.min(margin, maxX / 2);
  const marginY = Math.min(margin, maxY / 2);
  return {
    x: Math.min(Math.max(point.x, marginX), maxX - marginX),
    y: Math.min(Math.max(point.y, marginY), maxY - marginY),
  };
}

function savePosition(point: Point) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(point));
  } catch {
    // Moving the button still works when storage is unavailable.
  }
}

export function WhatsAppSupport() {
  const [phone, setPhone] = useState("");
  const [position, setPosition] = useState<Point | null>(null);
  const [notice, setNotice] = useState(false);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => {
    const load = new AbortController();
    fetch("/api/support", { cache: "no-store", signal: load.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => {
        if (!load.signal.aborted && typeof data?.whatsapp === "string" && internationalWhatsAppNumber.test(data.whatsapp)) {
          setPhone(data.whatsapp);
          setNotice(false);
        }
      })
      .catch(() => {});

    function updateNumber(event: Event) {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "string") return;
      load.abort();
      setPhone(internationalWhatsAppNumber.test(event.detail) ? event.detail : "");
      setNotice(false);
    }
    function resize() {
      setPosition((point) => point ? keepInView(point) : null);
    }

    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        setPosition(keepInView(saved));
      }
    } catch {
      // Use the initial corner position if preferences cannot be read.
    }
    window.addEventListener(supportWhatsAppChanged, updateNumber);
    window.addEventListener("resize", resize);
    return () => {
      load.abort();
      window.removeEventListener(supportWhatsAppChanged, updateNumber);
      window.removeEventListener("resize", resize);
    };
  }, []);

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    const rect = event.currentTarget.getBoundingClientRect();
    drag.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      origin: { x: rect.left, y: rect.top },
      moved: false,
    };
    suppressClick.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.start.x;
    const dy = event.clientY - current.start.y;
    if (!current.moved && Math.hypot(dx, dy) < 5) return;
    current.moved = true;
    suppressClick.current = true;
    setNotice(false);
    setPosition(keepInView({ x: current.origin.x + dx, y: current.origin.y + dy }));
  }

  function finishDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    if (current.moved) {
      const rect = event.currentTarget.getBoundingClientRect();
      savePosition(keepInView({ x: rect.left, y: rect.top }));
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="Ayuda por WhatsApp"
        title="Ayuda por WhatsApp · Arrastrá para mover"
        className="fixed z-[100] grid touch-none cursor-grab place-items-center rounded-full border border-white/70 bg-[#087a49] text-white shadow-lg select-none hover:bg-[#06643c] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400 active:cursor-grabbing"
        style={{
          width: size,
          height: size,
          ...(position ? { left: position.x, top: position.y } : {
            right: "max(12px, env(safe-area-inset-right))",
            bottom: `clamp(0px, calc(100dvh - ${size}px), calc(${margin + dockClearance}px + env(safe-area-inset-bottom)))`,
          }),
        }}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onLostPointerCapture={finishDrag}
        onKeyDown={(event) => {
          const dx = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0;
          const dy = event.key === "ArrowUp" ? -16 : event.key === "ArrowDown" ? 16 : 0;
          if (!dx && !dy) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          const point = keepInView({ x: rect.left + dx, y: rect.top + dy });
          setPosition(point);
          savePosition(point);
        }}
        onClick={(event) => {
          if (suppressClick.current && event.detail !== 0) {
            suppressClick.current = false;
            return;
          }
          if (!phone) {
            setNotice((visible) => !visible);
            return;
          }
          window.open(`https://wa.me/${phone}?text=${encodeURIComponent(greeting)}`, "_blank", "noopener,noreferrer");
        }}
      >
        <svg viewBox="0 0 24 24" className="size-[23px]" fill="currentColor" aria-hidden="true">
          <path d="M12.04 2a9.84 9.84 0 0 0-8.52 14.77L2.13 22l5.35-1.4A9.85 9.85 0 1 0 12.04 2Zm0 18.04a8.15 8.15 0 0 1-4.16-1.14l-.3-.18-3.18.83.84-3.1-.2-.31a8.18 8.18 0 1 1 7 3.9Zm4.49-6.12c-.25-.12-1.46-.72-1.69-.8-.22-.08-.39-.12-.55.12-.16.25-.64.8-.78.97-.15.16-.29.18-.54.06-.24-.13-1.04-.39-1.98-1.23a7.43 7.43 0 0 1-1.37-1.7c-.14-.24-.01-.37.11-.5.11-.11.25-.29.37-.43.12-.15.16-.25.25-.42.08-.16.04-.3-.02-.43-.06-.12-.55-1.33-.76-1.82-.2-.48-.4-.42-.55-.43h-.47c-.16 0-.43.06-.65.31-.23.25-.86.84-.86 2.05s.88 2.38 1 2.55c.13.16 1.74 2.65 4.22 3.71.59.26 1.05.41 1.41.52.59.19 1.13.16 1.55.1.48-.07 1.46-.6 1.67-1.17.2-.58.2-1.07.14-1.17-.06-.1-.23-.17-.47-.29Z" />
        </svg>
      </button>
      {notice && (
        <p role="status" className="pointer-events-none fixed right-4 bottom-4 z-[101] max-w-[min(18rem,calc(100vw-2rem))] rounded-lg bg-slate-900 px-3 py-2 text-sm text-white shadow-lg">
          El número de WhatsApp de soporte todavía no está configurado.
        </p>
      )}
    </>
  );
}
