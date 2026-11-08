/** Directional page motion for the Capacitor web shell (iOS-like push / pop / tab fade). */

export type NavDirection = "push" | "pop" | "fade" | "none";

const HUB = new Set(["/athletes", "/queue", "/privacy"]);

let pending: NavDirection | null = null;

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function normalizePath(path: string): string {
  const bare = path.split("?")[0] ?? path;
  return bare.replace(/\/$/, "") || "/";
}

export function isHubPath(path: string): boolean {
  return HUB.has(normalizePath(path));
}

/** Call before a known navigation so the next screen remount picks the right enter class. */
export function markNavDirection(direction: NavDirection): void {
  pending = direction;
}

export function peekNavDirection(): NavDirection | null {
  return pending;
}

/**
 * Resolve enter motion for the screen that just mounted.
 * Prefers an explicit mark from back / tab / list taps; otherwise infers from path shape.
 */
export function consumeNavDirection(nextPath: string, prevPath: string): NavDirection {
  if (prefersReducedMotion()) {
    pending = null;
    return "none";
  }
  if (pending) {
    const direction = pending;
    pending = null;
    return direction;
  }
  const next = normalizePath(nextPath);
  const prev = normalizePath(prevPath);
  if (!prev || prev === next) return "fade";
  if (isHubPath(next) && isHubPath(prev)) return "fade";
  if (isHubPath(next) && !isHubPath(prev)) return "pop";
  if (!isHubPath(next) && isHubPath(prev)) return "push";
  const nextDepth = next.split("/").filter(Boolean).length;
  const prevDepth = prev.split("/").filter(Boolean).length;
  if (nextDepth > prevDepth) return "push";
  if (nextDepth < prevDepth) return "pop";
  return "push";
}

export function navEnterClass(direction: NavDirection): string {
  if (direction === "push") return "nav-enter nav-push";
  if (direction === "pop") return "nav-enter nav-pop";
  if (direction === "fade") return "nav-enter nav-fade";
  return "nav-enter";
}

/** True when a full-screen capture / recorder chrome owns gestures. */
export function captureChromeOpen(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector(".capture, .recorder"));
}
