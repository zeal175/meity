"use client";

import { useEffect, useState } from "react";
import { Logo } from "./Icons";

const BOOT_KEY = "athletevision.booted";

/**
 * One premium open sequence per app session: logo rises through a soft gradient wash,
 * then the shell takes over. Skipped when the person prefers reduced motion.
 */
export function AppBoot({ children }: { children: React.ReactNode }) {
  const [phase, setPhase] = useState<"boot" | "out" | "done">("boot");

  useEffect(() => {
    let skip = false;
    try {
      skip = sessionStorage.getItem(BOOT_KEY) === "1";
    } catch {
      // Private mode: still play once this visit via state only.
    }
    const reduce =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (skip || reduce) {
      setPhase("done");
      return;
    }
    const out = window.setTimeout(() => setPhase("out"), 780);
    const done = window.setTimeout(() => {
      try {
        sessionStorage.setItem(BOOT_KEY, "1");
      } catch {
        // ignore
      }
      setPhase("done");
    }, 1080);
    return () => {
      window.clearTimeout(out);
      window.clearTimeout(done);
    };
  }, []);

  return (
    <>
      {children}
      {phase !== "done" ? (
        <div className={phase === "out" ? "app-boot is-out" : "app-boot"} aria-hidden="true">
          <div className="app-boot-glow" />
          <div className="app-boot-mark">
            <Logo size={42} />
            <p>AthleteVision</p>
          </div>
        </div>
      ) : null}
    </>
  );
}
