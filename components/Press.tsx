"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { hapticLight, hapticMedium } from "@/lib/haptics";
import { markNavDirection, prefersReducedMotion } from "@/lib/navMotion";

const SELECTOR =
  "button, a.tab, a.icon-btn, a.btn, a.person, a.test-row, a.hero-tile, a.quick-tile, a.menu-row, label.check, .cam-shutter";

const LIST_PUSH = "a.person, a.test-row, a.hero-tile, a.menu-row";

function controlFrom(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const node = target.closest(SELECTOR);
  if (!(node instanceof HTMLElement)) return null;
  if (node instanceof HTMLButtonElement && node.disabled) return null;
  if (node.getAttribute("aria-disabled") === "true") return null;
  return node;
}

function isPrimary(node: HTMLElement): boolean {
  return (
    node.classList.contains("btn-primary") ||
    node.classList.contains("cam-shutter") ||
    node.classList.contains("hero-tile")
  );
}

export function Press() {
  const router = useRouter();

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
      if (isPrimary(node)) hapticMedium();
      else hapticLight();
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

    /** Brief highlight then push — UITableView-style list acceptance. */
    function listClick(event: MouseEvent) {
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const link = event.target.closest(LIST_PUSH);
      if (!(link instanceof HTMLAnchorElement)) return;
      const href = link.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("mailto:")) return;
      if (link.target === "_blank") return;
      event.preventDefault();
      link.classList.add("is-pressed", "is-row-flash");
      markNavDirection("push");
      const delay = prefersReducedMotion() ? 0 : 18;
      window.setTimeout(() => {
        link.classList.remove("is-pressed", "is-row-flash");
        router.push(href);
      }, delay);
    }

    document.addEventListener("pointerdown", pressDown, { capture: true, passive: true });
    document.addEventListener("pointermove", pressMove);
    document.addEventListener("pointerup", pressUp);
    document.addEventListener("pointercancel", pressUp);
    document.addEventListener("click", listClick, true);
    return () => {
      document.removeEventListener("pointerdown", pressDown, { capture: true });
      document.removeEventListener("pointermove", pressMove);
      document.removeEventListener("pointerup", pressUp);
      document.removeEventListener("pointercancel", pressUp);
      document.removeEventListener("click", listClick, true);
    };
  }, [router]);

  return null;
}
