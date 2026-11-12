"use client";

import { useEffect, useState } from "react";
import bootAura from "@/assets/brand/boot-aura.png";
import bootCharcoal from "@/assets/brand/boot-charcoal.png";
import markAura from "@/assets/brand/mark-aura.png";
import markCharcoal from "@/assets/brand/mark-charcoal.png";
import { readPalette, type PaletteId } from "@/lib/theme";

type ImgSrc = string | { src: string };

function srcOf(asset: ImgSrc): string {
  return typeof asset === "string" ? asset : asset.src;
}

function markSrc(palette: PaletteId): string {
  return srcOf(palette === "aura" ? markAura : markCharcoal);
}

function bootSrc(palette: PaletteId): string {
  return srcOf(palette === "aura" ? bootAura : bootCharcoal);
}

/** Tracks html[data-palette] so logos update on Privacy → Color palette. */
function useBrandPalette(): PaletteId {
  const [palette, setPalette] = useState<PaletteId>(() =>
    typeof document !== "undefined" ? readPalette() : "charcoal",
  );

  useEffect(() => {
    const sync = () => setPalette(readPalette());
    sync();
    window.addEventListener("athletevision:palette", sync);
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-palette"] });
    return () => {
      window.removeEventListener("athletevision:palette", sync);
      obs.disconnect();
    };
  }, []);

  return palette;
}

function BrandImg({
  src,
  size,
  className = "",
}: {
  src: string;
  size: number;
  className?: string;
}) {
  const radius = Math.max(6, Math.round(size * 0.28));
  return (
    <img
      className={`brand-mark ${className}`.trim()}
      src={src}
      alt=""
      width={size}
      height={size}
      decoding="async"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        objectFit: "cover",
        display: "block",
        flex: "none",
      }}
    />
  );
}

/** Brand mark — Charcoal or Aura art, follows the settings palette. */
export function Logo({ size = 28 }: { size?: number }) {
  const palette = useBrandPalette();
  return <BrandImg key={palette} src={markSrc(palette)} size={size} />;
}

/** Larger empty-state mark — same palette-aware brand art. */
export function EmptyMark() {
  const palette = useBrandPalette();
  return <BrandImg key={palette} className="brand-mark-empty" src={markSrc(palette)} size={88} />;
}

/** Boot / loader icon URL for the active palette (non-reactive helper). */
export function bootIconSrc(palette?: PaletteId): string {
  const id = palette ?? (typeof document !== "undefined" ? readPalette() : "charcoal");
  return bootSrc(id);
}

/** Live boot icon that follows the palette. */
export function BootLogo({ size = 88 }: { size?: number }) {
  const palette = useBrandPalette();
  return <BrandImg key={palette} src={bootSrc(palette)} size={size} />;
}

export function IconBack() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M14.5 6.5L9 12l5.5 5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconLogout() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M10 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19H10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M14 8l4 4-4 4M18 12H9.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconKey() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="8.5" cy="12" r="3.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 12h8M17 12v3M20 12v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconAthletes() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="9" cy="8" r="2.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="16.5" cy="9.5" r="2" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M4.5 18.5c.8-3.2 2.6-4.8 4.5-4.8s3.7 1.6 4.5 4.8M13.2 18.5c.5-2.2 1.7-3.4 3.3-3.4 1.1 0 2 .6 2.6 1.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconQueue() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M5 7.5h14M5 12h14M5 16.5h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconShield() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3.5l7 2.5v5.2c0 4.2-2.7 7.4-7 9.3-4.3-1.9-7-5.1-7-9.3V6L12 3.5z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconPlus() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 6.5v11M6.5 12h11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconChevron() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M9.5 6.5L15 12l-5.5 5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconClock() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="7.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 8.5V12l2.5 2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconSearch() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6" stroke="currentColor" strokeWidth="1.5" />
      <path d="M15 15l4.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconHelp() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.5" />
      <path d="M9.8 9.6a2.4 2.4 0 014.3 1.3c0 1.4-1.4 1.9-2.1 2.4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="12" cy="16.5" r="0.9" fill="currentColor" />
    </svg>
  );
}

export function IconMoon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M16.5 13.2A6.5 6.5 0 0110 5.4a6.8 6.8 0 108.1 9.6 6.4 6.4 0 01-1.6-1.8z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IconSun() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="3.5" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M12 4.5v1.5M12 18v1.5M4.5 12H6M18 12h1.5M6.8 6.8l1.1 1.1M16.1 16.1l1.1 1.1M17.2 6.8l-1.1 1.1M7.9 16.1l-1.1 1.1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function IconAura() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 4.5c2.2 2.4 3.5 4.8 3.5 7.2a3.5 3.5 0 11-7 0c0-2.4 1.3-4.8 3.5-7.2z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M8.5 18.5h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function IconPlay() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M8 6.5v11l9-5.5-9-5.5z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

export function FrameCorners() {
  return (
    <svg className="corners" viewBox="0 0 100 75" fill="none" aria-hidden="true">
      <path d="M8 22V10h12M80 10h12v12M92 53v12H80M20 65H8V53" stroke="white" strokeWidth="1.2" />
    </svg>
  );
}
