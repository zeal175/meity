"use client";

import { useEffect, useRef } from "react";
import { hapticLight } from "@/lib/haptics";
import { prefersReducedMotion } from "@/lib/navMotion";

/**
 * Bottom sheet with dimming scrim and drag-to-dismiss.
 * Used for confirms / menus that should feel like iOS action sheets.
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const dragY = useRef(0);
  const startY = useRef(0);
  const dragging = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  if (!open) return null;

  function setOffset(y: number) {
    const panel = panelRef.current;
    if (!panel) return;
    dragY.current = Math.max(0, y);
    panel.style.transform = `translate3d(0, ${dragY.current}px, 0)`;
  }

  function settleOrClose() {
    const panel = panelRef.current;
    if (!panel) return;
    const height = panel.getBoundingClientRect().height || 1;
    if (dragY.current > height * 0.28) {
      hapticLight();
      onClose();
      return;
    }
    panel.style.transition = prefersReducedMotion()
      ? "none"
      : "transform 0.32s cubic-bezier(0.32, 0.72, 0, 1)";
    panel.style.transform = "translate3d(0, 0, 0)";
    window.setTimeout(() => {
      if (panel) panel.style.transition = "";
    }, 340);
    dragY.current = 0;
  }

  function beginDrag(event: React.PointerEvent) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    dragging.current = true;
    startY.current = event.clientY;
    dragY.current = 0;
    panelRef.current?.setPointerCapture(event.pointerId);
  }

  return (
    <div className="sheet-root" role="presentation">
      <button type="button" className="sheet-scrim" aria-label="Dismiss" onClick={onClose} />
      <div
        ref={panelRef}
        className="sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onPointerMove={(event) => {
          if (!dragging.current) return;
          setOffset(event.clientY - startY.current);
        }}
        onPointerUp={() => {
          if (!dragging.current) return;
          dragging.current = false;
          settleOrClose();
        }}
        onPointerCancel={() => {
          dragging.current = false;
          settleOrClose();
        }}
      >
        <div className="sheet-grab" onPointerDown={beginDrag}>
          <div className="sheet-handle" aria-hidden="true" />
          {title ? <h2 className="sheet-title">{title}</h2> : null}
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
}
