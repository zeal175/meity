"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import type { Assessment, Session } from "@/lib/types";
import { useI18n, useT } from "@/lib/i18n";
import {
  captureChromeOpen,
  consumeNavDirection,
  markNavDirection,
  navEnterClass,
  normalizePath,
  prefersReducedMotion,
  type NavDirection,
} from "@/lib/navMotion";
import { syncSystemBars } from "@/lib/native";
import { useStore } from "@/lib/store";
import { applyTheme, nextTheme, readTheme, themeLabel, type ThemeId } from "@/lib/theme";
import { IconAthletes, IconAura, IconBack, IconMoon, IconQueue, IconShield, IconSun, Logo } from "./Icons";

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

function useEdgeSwipeBack(back: string | null, pageRef: React.RefObject<HTMLDivElement | null>) {
  const router = useRouter();

  useEffect(() => {
    if (!back || prefersReducedMotion()) return;
    const target = back;
    const EDGE = 28;
    let active = false;
    let startX = 0;
    let startY = 0;
    let dx = 0;

    function resetTransform() {
      const node = pageRef.current;
      if (!node) return;
      node.style.transition = "transform 0.4s cubic-bezier(0.22, 1, 0.36, 1)";
      node.style.transform = "";
      window.setTimeout(() => {
        if (node) node.style.transition = "";
      }, 420);
    }

    function onStart(event: TouchEvent) {
      if (captureChromeOpen()) return;
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!touch || touch.clientX > EDGE) return;
      active = true;
      startX = touch.clientX;
      startY = touch.clientY;
      dx = 0;
    }

    function onMove(event: TouchEvent) {
      if (!active) return;
      const touch = event.touches[0];
      if (!touch) return;
      const x = touch.clientX - startX;
      const y = Math.abs(touch.clientY - startY);
      if (y > 48 && Math.abs(x) < 24) {
        active = false;
        resetTransform();
        return;
      }
      if (x <= 0) {
        dx = 0;
        return;
      }
      dx = x;
      const node = pageRef.current;
      if (node) {
        node.style.transition = "none";
        node.style.transform = `translate3d(${Math.min(x, window.innerWidth)}px, 0, 0)`;
      }
      if (x > 8) event.preventDefault();
    }

    function onEnd() {
      if (!active) return;
      active = false;
      const width = window.innerWidth || 1;
      if (dx > width * 0.3) {
        markNavDirection("pop");
        const node = pageRef.current;
        if (node) {
          node.style.transition = "transform 0.36s cubic-bezier(0.22, 1, 0.36, 1)";
          node.style.transform = `translate3d(${width}px, 0, 0)`;
        }
        router.push(target);
        return;
      }
      resetTransform();
      dx = 0;
    }

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: false });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onEnd);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
    };
  }, [back, pageRef, router]);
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
  const pageKey = `${base}?${search.toString()}`;
  const pageRef = useRef<HTMLDivElement>(null);
  const prevPathRef = useRef(pageKey);
  const [enterClass, setEnterClass] = useState("nav-enter nav-fade");

  useEdgeSwipeBack(back, pageRef);

  useEffect(() => {
    const direction: NavDirection = consumeNavDirection(pageKey, prevPathRef.current);
    prevPathRef.current = pageKey;
    setEnterClass(navEnterClass(direction));
  }, [pageKey]);

  return (
    <Phone
      footer={
        back ? null : (
          <nav className="tabbar" aria-label={t("Primary")}>
            <Link
              href="/athletes"
              className={athletesOn ? "tab is-on" : "tab"}
              onClick={() => markNavDirection("fade")}
            >
              <IconAthletes />
              {homeLabel}
            </Link>
            <Link
              href="/queue"
              className={path.startsWith("/queue") ? "tab is-on" : "tab"}
              onClick={() => markNavDirection("fade")}
            >
              <IconQueue />
              {t("Queue")}
              {queued > 0 ? <span className="tab-count">{queued}</span> : null}
            </Link>
            <Link
              href="/privacy"
              className={path.startsWith("/privacy") ? "tab is-on" : "tab"}
              onClick={() => markNavDirection("fade")}
            >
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
            <Link
              href={back}
              className="icon-btn"
              aria-label={t("Back")}
              onClick={() => markNavDirection("pop")}
            >
              <IconBack />
            </Link>
          ) : (
            <Link href="/athletes" className="brand" onClick={() => markNavDirection("fade")}>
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
        <div className={enterClass} key={pageKey} ref={pageRef}>
          {children}
        </div>
      </main>
    </Phone>
  );
}

/**
 * Cycles Charcoal → Aura (lime–lavender) → Sunlight.
 * Choice is kept on the phone; layout.tsx applies it before the first paint.
 */
export function ThemeSwitch() {
  const t = useT();
  const [theme, setTheme] = useState<ThemeId>("dark");

  useEffect(() => {
    const current = readTheme();
    setTheme(current);
    syncSystemBars(current);
  }, []);

  const label = t(themeLabel(theme));

  return (
    <button
      type="button"
      className={theme === "dark" ? "lang-btn theme-btn" : "lang-btn theme-btn is-on"}
      aria-label={label}
      title={label}
      onClick={() => {
        const next = nextTheme(theme);
        applyTheme(next);
        setTheme(next);
        syncSystemBars(next);
      }}
    >
      {theme === "sun" ? <IconSun /> : theme === "aura" ? <IconAura /> : <IconMoon />}
    </button>
  );
}

/** Selects the app language; the choice is persisted by LanguageProvider. */
export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  const [open, setOpen] = useState(false);
  const switchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !switchRef.current?.contains(event.target)) setOpen(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function chooseLanguage(next: "en" | "ta") {
    setLang(next);
    setOpen(false);
  }

  return (
    <div className="lang-switch" ref={switchRef}>
      <button
        className={`lang-btn${open ? " is-open" : ""}`}
        type="button"
        aria-label={t("Language")}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span lang={lang}>{lang === "ta" ? "தமிழ் (Tamil)" : "English"}</span>
        <svg className="lang-chevron" viewBox="0 0 16 16" aria-hidden="true">
          <path d="m3.5 6 4.5 4 4.5-4" />
        </svg>
      </button>
      {open ? (
        <div className="lang-menu" role="listbox" aria-label={t("Language")}>
          <button
            className={`lang-option${lang === "en" ? " is-selected" : ""}`}
            type="button"
            role="option"
            aria-selected={lang === "en"}
            lang="en"
            onClick={() => chooseLanguage("en")}
          >
            English
          </button>
          <button
            className={`lang-option${lang === "ta" ? " is-selected" : ""}`}
            type="button"
            role="option"
            aria-selected={lang === "ta"}
            lang="ta"
            onClick={() => chooseLanguage("ta")}
          >
            தமிழ் (Tamil)
          </button>
        </div>
      ) : null}
    </div>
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
