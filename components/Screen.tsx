"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import type { Assessment, Session } from "@/lib/types";
import { useI18n, useT } from "@/lib/i18n";
import { syncSystemBars } from "@/lib/native";
import { useStore } from "@/lib/store";
import { IconAthletes, IconBack, IconQueue, IconShield, IconSun, Logo } from "./Icons";

export function Phone({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="stage">
      <div className="device">
        {children}
        {footer}
      </div>
    </div>
  );
}

export function Loading({ label = "AthleteVision" }: { label?: string } = {}) {
  const title = label || "AthleteVision";
  return (
    <Phone>
      <main className="screen screen-loading">
        <div className="boot-loader" role="status" aria-live="polite" aria-busy="true">
          <span className="boot-spinner" aria-hidden="true" />
          <p className="boot-label">{title}</p>
        </div>
      </main>
    </Phone>
  );
}

/** Inline busy state for buttons and compact panels. */
export function Spinner({ className = "" }: { className?: string }) {
  return <span className={`boot-spinner boot-spinner-inline ${className}`.trim()} aria-hidden="true" />;
}

function normalizePath(path: string): string {
  return path.replace(/\/$/, "") || "/";
}

function backTarget(
  path: string,
  search: URLSearchParams,
  assessments: Assessment[],
): string | null {
  const base = normalizePath(path);
  if (base === "/athletes" || base === "/queue" || base === "/privacy") return null;
  if (base === "/athletes/new") return "/athletes";
  if (base === "/athletes/detail") return "/athletes";
  if (base === "/athletes/card") {
    const athleteId = search.get("id");
    return athleteId ? `/athletes/detail?id=${encodeURIComponent(athleteId)}` : "/athletes";
  }
  if (base === "/assess") {
    const athleteId = search.get("athleteId");
    return athleteId ? `/athletes/detail?id=${encodeURIComponent(athleteId)}` : "/athletes";
  }
  if (base === "/assess/session") {
    const athleteId = search.get("athleteId");
    return athleteId ? `/assess?athleteId=${encodeURIComponent(athleteId)}` : "/athletes";
  }
  if (base === "/report") {
    const reportId = search.get("id");
    const found = reportId ? assessments.find((item) => item.id === reportId) : undefined;
    return found ? `/athletes/detail?id=${encodeURIComponent(found.athleteId)}` : "/athletes";
  }
  return "/athletes";
}

function Shell({
  session,
  queued,
  assessments,
  children,
}: {
  session: Session;
  queued: number;
  assessments: Assessment[];
  children: React.ReactNode;
}) {
  const path = usePathname();
  const search = useSearchParams();
  const { t } = useI18n();
  const back = backTarget(path, search, assessments);
  const base = normalizePath(path);
  const hub = !back && (base === "/athletes" || base === "/queue" || base === "/privacy");
  const athletesOn = path.startsWith("/athletes") || path.startsWith("/assess") || path.startsWith("/report");
  const homeLabel = session.role === "coach" ? t("Athletes") : t("Profile");
  // Remount page body on route change so enter motion runs once per screen.
  const pageKey = `${base}?${search.toString()}`;

  return (
    <Phone
      footer={
        back ? null : (
          <nav className="tabbar" aria-label={t("Primary")}>
            <Link href="/athletes" className={athletesOn ? "tab is-on" : "tab"}>
              <IconAthletes />
              {homeLabel}
            </Link>
            <Link href="/queue" className={path.startsWith("/queue") ? "tab is-on" : "tab"}>
              <IconQueue />
              {t("Queue")}
              {queued > 0 ? <span className="tab-count">{queued}</span> : null}
            </Link>
            <Link href="/privacy" className={path.startsWith("/privacy") ? "tab is-on" : "tab"}>
              <IconShield />
              {t("Privacy")}
            </Link>
          </nav>
        )
      }
    >
      {hub ? null : (
        <header className="appbar">
          {back ? (
            <Link href={back} className="icon-btn" aria-label={t("Back")}>
              <IconBack />
            </Link>
          ) : (
            <Link href="/athletes" className="brand">
              <Logo size={22} />
              AthleteVision
            </Link>
          )}
          <div className="appbar-end">
            <ThemeSwitch />
            <LanguageSwitch />
            <span className="appbar-meta">{session.role === "coach" ? t("Coach") : t("Athlete")}</span>
          </div>
        </header>
      )}
      <main className={hub ? "screen screen-hub" : "screen"}>
        <div className="page-enter" key={pageKey}>
          {children}
        </div>
      </main>
    </Phone>
  );
}

const THEME_KEY = "athletevision.theme";

/**
 * Sunlight mode: black on white with a dark green accent, for testing outdoors in direct sun
 * where the dark theme washes out. The choice is kept on the phone; layout.tsx applies it
 * before the first paint.
 */
export function ThemeSwitch() {
  const t = useT();
  const [sun, setSun] = useState(false);

  useEffect(() => {
    const on = document.documentElement.getAttribute("data-theme") === "sun";
    setSun(on);
    syncSystemBars(on);
  }, []);

  return (
    <button
      type="button"
      className={sun ? "lang-btn theme-btn is-on" : "lang-btn theme-btn"}
      aria-pressed={sun}
      aria-label={t("Sunlight mode")}
      title={t("Sunlight mode")}
      onClick={() => {
        const next = !sun;
        setSun(next);
        if (next) document.documentElement.setAttribute("data-theme", "sun");
        else document.documentElement.removeAttribute("data-theme");
        syncSystemBars(next);
        try {
          localStorage.setItem(THEME_KEY, next ? "sun" : "dark");
        } catch {
          // Private mode: the choice lasts for this visit.
        }
      }}
    >
      <IconSun />
    </button>
  );
}

/** One tap between English and Hindi; the button names the language it switches to. */
export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  const next = lang === "hi" ? "en" : "hi";
  return (
    <button
      type="button"
      className="lang-btn"
      onClick={() => setLang(next)}
      aria-label={`${t("Language")}: ${next === "hi" ? "हिन्दी" : "English"}`}
      lang={next}
    >
      {next === "hi" ? "हिन्दी" : "English"}
    </button>
  );
}

export function Screen({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<Loading />}>
      <ScreenBody>{children}</ScreenBody>
    </Suspense>
  );
}

function ScreenBody({ children }: { children: React.ReactNode }) {
  const { db } = useStore();
  const router = useRouter();

  useEffect(() => {
    if (db && !db.session) router.replace("/");
  }, [db, router]);

  if (!db?.session) return <Loading />;
  return (
    <Shell session={db.session} queued={db.assessments.length} assessments={db.assessments}>
      {children}
    </Shell>
  );
}
