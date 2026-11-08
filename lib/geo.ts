"use client";

import type { Geo } from "./types";

/**
 * Geo-tag for attempts. One coarse fix is taken when a capture starts and reused for ten
 * minutes, so saving never waits on GPS. No fix (permission off, indoors) simply means no tag.
 */
const MAX_AGE_MS = 10 * 60 * 1000;
let cached: Geo | null = null;
let pending: Promise<Geo | null> | null = null;

export function warmGeo(): void {
  if (cached && Date.now() - Date.parse(cached.at) < MAX_AGE_MS) return;
  if (pending || typeof navigator === "undefined" || !navigator.geolocation) return;
  pending = new Promise<Geo | null>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        cached = {
          lat: Math.round(position.coords.latitude * 1e5) / 1e5,
          lon: Math.round(position.coords.longitude * 1e5) / 1e5,
          accuracy: Math.round(position.coords.accuracy),
          at: new Date(position.timestamp || Date.now()).toISOString(),
        };
        resolve(cached);
      },
      () => resolve(null),
      { enableHighAccuracy: false, maximumAge: MAX_AGE_MS, timeout: 15000 },
    );
  }).finally(() => {
    pending = null;
  });
}

/** The latest fix if it is recent enough, else null. */
export function currentGeo(): Geo | null {
  if (!cached) return null;
  return Date.now() - Date.parse(cached.at) < MAX_AGE_MS * 3 ? cached : null;
}

export function formatGeo(geo: Geo): string {
  return `${geo.lat.toFixed(4)}, ${geo.lon.toFixed(4)} (±${geo.accuracy} m)`;
}
