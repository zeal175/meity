"use client";

import { useEffect, useState } from "react";
import { useI18n, useT } from "@/lib/i18n";
import { BootLogo } from "./Icons";
import { LanguageChooser } from "./LanguageChooser";

/**
 * Document-scoped flag: SPA navigations won't replay the boot,
 * but every cold WebView load (app open) will.
 */
let bootedThisDocument = false;

/**
 * LinkedIn-style open: logo dead-center, wordmark bottom-center, soft exit.
 */
export function AppBoot({ children }: { children: React.ReactNode }) {
  const t = useT();
  const { chosen } = useI18n();
  const [phase, setPhase] = useState<"boot" | "out" | "done">(() =>
    bootedThisDocument ? "done" : "boot",
  );

  useEffect(() => {
    if (bootedThisDocument) {
      setPhase("done");
      return;
    }
    const reduce =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      bootedThisDocument = true;
      setPhase("done");
      return;
    }

    bootedThisDocument = true;
    const out = window.setTimeout(() => setPhase("out"), 1400);
    const done = window.setTimeout(() => setPhase("done"), 1750);
    return () => {
      window.clearTimeout(out);
      window.clearTimeout(done);
    };
  }, []);

  // Nothing else loads until the first-launch language choice is made.
  if (chosen === false) return <LanguageChooser />;
  return (
    <>
      {chosen === null ? null : children}
      {phase !== "done" ? (
        <div className={phase === "out" ? "app-boot is-out" : "app-boot"} aria-hidden="true">
          <div className="app-boot-logo">
            <BootLogo size={88} />
          </div>
          <p className="app-boot-name">{t("AthleteVision")}</p>
        </div>
      ) : null}
    </>
  );
}
