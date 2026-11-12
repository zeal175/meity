"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import type { Assessment, Session } from "@/lib/types";
import { LANG_ORDER, langNativeName, translate, useI18n, useT, type Lang } from "@/lib/i18n";
import {
  captureChromeOpen,
  consumeNavDirection,
  markNavDirection,
  navEnterClass,
  normalizePath,
  prefersReducedMotion,
  type NavDirection,
} from "@/lib/navMotion";
import { isNative, syncLauncherIcon, syncSystemBars } from "@/lib/native";
import { isCoach, scopedAssessments } from "@/lib/role";
import { useStore } from "@/lib/store";
import {
  applyAppearance,
  appearanceLabel,
  migrateLegacyTheme,
  nextAppearance,
  readAppearance,
  readPalette,
  type AppearanceId,
} from "@/lib/theme";
import { signOut } from "@/lib/actions";
import { BootLogo, IconAthletes, IconBack, IconLogout, IconMoon, IconQueue, IconShield, IconSun, Logo } from "./Icons";
import { useToast } from "./Toast";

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

export function BrandKicker() {
  const t = useT();
  return <p className="kicker">{t("AthleteVision")}</p>;
}

export function Loading({ label }: { label?: string } = {}) {
  const t = useT();
  const title = label || t("AthleteVision");
  return (
    <Phone>
      <main className="screen screen-loading">
        <div className="boot-loader" role="status" aria-live="polite" aria-busy="true">
          <div className="boot-loader-logo">
            <BootLogo size={88} />
          </div>
          <p className="boot-loader-name">{title}</p>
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
  if (base === "/about") return "/privacy";
  if (base === "/athletes/new") return "/athletes";
  if (base === "/consent") return "/athletes";
  if (base === "/athletes/detail") return "/athletes";
  if (base === "/athletes/edit") {
    const athleteId = search.get("id");
    return athleteId ? `/athletes/detail?id=${encodeURIComponent(athleteId)}` : "/athletes";
  }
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

const HUB_TABS = ["/athletes", "/queue", "/privacy"] as const;

function useEdgeSwipeBack(back: string | null, pageRef: React.RefObject<HTMLDivElement | null>) {
  const router = useRouter();

  useEffect(() => {
    if (!back || prefersReducedMotion()) return;
    const target = back;
    const EDGE = 36;
    let active = false;
    let startX = 0;
    let startY = 0;
    let dx = 0;

    function resetTransform() {
      const node = pageRef.current;
      if (!node) return;
      node.style.transition = "transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)";
      node.style.transform = "";
      window.setTimeout(() => {
        if (node) node.style.transition = "";
      }, 300);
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
      if (dx > width * 0.28) {
        markNavDirection("pop");
        const node = pageRef.current;
        if (node) {
          node.style.transition = "transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)";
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

/**
 * Android system back (gesture or button) and iOS-style back both go one level up the app,
 * instead of leaving the WebView history in an unexpected place. On the hub it minimises.
 */
function useNativeBack(back: string | null) {
  const router = useRouter();

  useEffect(() => {
    if (!isNative()) return;
    let remove: (() => void) | undefined;
    let live = true;
    void import("@capacitor/app").then(({ App }) => {
      void App.addListener("backButton", () => {
        if (captureChromeOpen()) {
          window.history.back();
          return;
        }
        if (back) {
          markNavDirection("pop");
          router.push(back);
          return;
        }
        void App.minimizeApp();
      }).then((handle) => {
        if (live) remove = () => void handle.remove();
        else void handle.remove();
      });
    });
    return () => {
      live = false;
      remove?.();
    };
  }, [back, router]);
}

/** Keep the focused field visible when the on-screen keyboard opens. */
function useFocusVisible() {
  useEffect(() => {
    function onFocusIn(event: FocusEvent) {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.matches("input, textarea, select")) return;
      window.setTimeout(() => {
        target.scrollIntoView({ block: "center", behavior: "smooth" });
      }, 320);
    }
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);
}

/** Swipe left/right across Athletes · Queue · Settings on hub screens. */
function useHubSwipe(hub: boolean, base: string) {
  const router = useRouter();

  useEffect(() => {
    if (!hub || prefersReducedMotion()) return;
    const index = HUB_TABS.indexOf(base as (typeof HUB_TABS)[number]);
    if (index < 0) return;
    let active = false;
    let startX = 0;
    let startY = 0;
    let dx = 0;

    function onStart(event: TouchEvent) {
      if (captureChromeOpen()) return;
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      if (!touch) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input, textarea, select, button, a, label, .sheet, .cam-stage")
      ) {
        return;
      }
      // Avoid fighting the left-edge back gesture area on nested pages; hub has no back.
      active = true;
      startX = touch.clientX;
      startY = touch.clientY;
      dx = 0;
    }

    function onMove(event: TouchEvent) {
      if (!active) return;
      const touch = event.touches[0];
      if (!touch) return;
      dx = touch.clientX - startX;
      const dy = Math.abs(touch.clientY - startY);
      if (dy > 40 && Math.abs(dx) < 24) {
        active = false;
        dx = 0;
      }
    }

    function onEnd() {
      if (!active) return;
      active = false;
      const width = window.innerWidth || 1;
      if (Math.abs(dx) < width * 0.22) {
        dx = 0;
        return;
      }
      if (dx < 0 && index < HUB_TABS.length - 1) {
        markNavDirection("push");
        router.push(HUB_TABS[index + 1]);
      } else if (dx > 0 && index > 0) {
        markNavDirection("pop");
        router.push(HUB_TABS[index - 1]);
      }
      dx = 0;
    }

    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: true });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onEnd);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
    };
  }, [hub, base, router]);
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
  const coach = isCoach(session);
  const homeLabel = coach ? t("Athletes") : t("Profile");
  const queueLabel = coach ? t("Queue") : t("My activity");
  const pageKey = `${base}?${search.toString()}`;
  const pageRef = useRef<HTMLDivElement>(null);
  const prevPathRef = useRef(pageKey);
  const [enterClass, setEnterClass] = useState("nav-enter nav-fade");

  useEdgeSwipeBack(back, pageRef);
  useHubSwipe(hub, base);
  useNativeBack(back);
  useFocusVisible();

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
              {queueLabel}
              {queued > 0 ? <span className="tab-count">{queued}</span> : null}
            </Link>
            <Link
              href="/privacy"
              className={path.startsWith("/privacy") || path.startsWith("/about") ? "tab is-on" : "tab"}
              onClick={() => markNavDirection("fade")}
            >
              <IconShield />
              {t("Settings")}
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
              {t("AthleteVision")}
            </Link>
          )}
          <div className="appbar-end">
            <ThemeSwitch />
            <span className="appbar-meta">{coach ? t("Coach") : t("Athlete")}</span>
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
 * Top row of the home screens: Log out on the left, who is signed in (Coach or Athlete) and the
 * light/dark switch on the right.
 */
export function HubTop() {
  const { db, commit } = useStore();
  const t = useT();
  if (!db?.session) return null;
  const coach = isCoach(db.session);
  return (
    <div className="hub-top">
      <button className="hub-logout" type="button" onClick={() => commit(signOut)}>
        <IconLogout />
        {t("Log out")}
      </button>
      <div className="hub-top-end">
        <span className={coach ? "role-chip is-coach" : "role-chip"}>{coach ? t("Coach") : t("Athlete")}</span>
        <ThemeSwitch />
      </div>
    </div>
  );
}

/**
 * Toggles dark ↔ light appearance. Color palette (Charcoal / Aura) lives in Privacy settings.
 */
export function ThemeSwitch() {
  const t = useT();
  const [appearance, setAppearance] = useState<AppearanceId>("dark");

  useEffect(() => {
    migrateLegacyTheme();
    const current = readAppearance();
    setAppearance(current);
    syncSystemBars(current);
    void syncLauncherIcon(readPalette());
  }, []);

  const label = t(appearanceLabel(appearance));

  return (
    <button
      type="button"
      className={appearance === "dark" ? "lang-btn theme-btn" : "lang-btn theme-btn is-on"}
      aria-label={label}
      title={label}
      onClick={() => {
        const next = nextAppearance(appearance);
        applyAppearance(next);
        setAppearance(next);
        syncSystemBars(next);
      }}
    >
      {appearance === "light" ? <IconSun /> : <IconMoon />}
    </button>
  );
}

/** Language picker as a dropdown (English / Hindi / Tamil). */
export function LanguageSwitch() {
  const { lang, setLang, t } = useI18n();
  const toast = useToast();
  return (
    <label className="lang-select-wrap">
      <span className="sr-only">{t("Language")}</span>
      <select
        className="lang-select"
        value={lang}
        aria-label={t("Language")}
        onChange={(event) => {
          const next = event.target.value as Lang;
          if (next === lang) return;
          setLang(next);
          // Translate in the *new* language — `t` still reflects the previous one here.
          toast.show(translate(next, "Language set to {name}.", { name: langNativeName(next) }), {
            successHaptic: true,
          });
        }}
      >
        {LANG_ORDER.map((code) => (
          <option key={code} value={code} lang={code}>
            {langNativeName(code)}
          </option>
        ))}
      </select>
    </label>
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
  const assessments = scopedAssessments(db);
  return (
    <Shell session={db.session} queued={assessments.length} assessments={db.assessments}>
      {children}
    </Shell>
  );
}
