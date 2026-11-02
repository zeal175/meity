"use client";

import { useEffect } from "react";

const SELECTOR = "button, a.tab, a.icon-btn, a.btn, a.person, a.test-row, label.check";

function controlFrom(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const node = target.closest(SELECTOR);
  if (!(node instanceof HTMLElement)) return null;
  if (node instanceof HTMLButtonElement && node.disabled) return null;
  if (node.getAttribute("aria-disabled") === "true") return null;
  return node;
}

function buzz(primary: boolean) {
  if (typeof navigator.vibrate === "function") {
    const played = navigator.vibrate(primary ? 16 : 8);
    if (played) return;
  }
  const toggle = document.getElementById("haptic-switch");
  if (toggle instanceof HTMLInputElement) toggle.click();
}

export function Press() {
  useEffect(() => {
    let current: HTMLElement | null = null;
    let originX = 0;
    let originY = 0;

    function pressDown(event: PointerEvent) {
      const node = controlFrom(event.target);
      if (!node) return;
      current = node;
      originX = event.clientX;
      originY = event.clientY;
      buzz(node.classList.contains("btn-primary"));
      node.classList.add("is-pressed");
    }

    function pressMove(event: PointerEvent) {
      if (!current) return;
      const travel = Math.hypot(event.clientX - originX, event.clientY - originY);
      if (travel > 10) current.classList.remove("is-pressed");
    }

    function pressUp() {
      if (!current) return;
      current.classList.remove("is-pressed");
      current = null;
    }

    const toggle = document.createElement("input");
    toggle.id = "haptic-switch";
    toggle.type = "checkbox";
    toggle.setAttribute("switch", "");
    toggle.setAttribute("aria-hidden", "true");
    toggle.tabIndex = -1;
    toggle.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;opacity:0;pointer-events:none;";
    document.body.appendChild(toggle);

    document.addEventListener("pointerdown", pressDown, { capture: true, passive: true });
    document.addEventListener("pointermove", pressMove);
    document.addEventListener("pointerup", pressUp);
    document.addEventListener("pointercancel", pressUp);
    return () => {
      document.removeEventListener("pointerdown", pressDown, { capture: true });
      document.removeEventListener("pointermove", pressMove);
      document.removeEventListener("pointerup", pressUp);
      document.removeEventListener("pointercancel", pressUp);
      toggle.remove();
    };
  }, []);

  return null;
}
