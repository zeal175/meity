"use client";

import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle } from "@capacitor/core";
import type { PaletteId } from "@/lib/theme";

/**
 * The app's own small native plugin ("Station"), in MainActivity's package on Android and in
 * SceneDelegate.swift on iOS:
 *  - print: the system print sheet for the current page, which also offers "Save as PDF".
 *    The page is laid out by the print CSS, and the WebView shapes Tamil text correctly.
 *  - keepAwake: keeps the screen on during an attempt (older WebViews have no Wake Lock API).
 * In a plain browser both fall back to the web APIs.
 */
interface StationPlugin {
  print(options: { name: string }): Promise<{ completed?: boolean }>;
  keepAwake(options: { on: boolean }): Promise<void>;
}

const Station = registerPlugin<StationPlugin>("Station");

/** Android activity-alias / iOS alternate icon set for the Aura palette. Charcoal = primary. */
const AURA_LAUNCHER_ICON = "Aura";

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

/**
 * Match the home-screen launcher icon to the Color palette (Instagram-style alternate icons).
 * Charcoal restores the primary icon; Aura switches to the pre-bundled Aura set.
 * No-ops on web, when unsupported, or when already on the right icon (avoids the iOS alert).
 */
export async function syncLauncherIcon(palette: PaletteId): Promise<void> {
  if (!isNative()) return;
  try {
    const { AppIcon } = await import("@capawesome/capacitor-app-icon");
    const { available } = await AppIcon.isAvailable();
    if (!available) return;
    const { icon } = await AppIcon.getCurrentIcon();
    if (palette === "aura") {
      if (icon !== AURA_LAUNCHER_ICON) await AppIcon.setIcon({ icon: AURA_LAUNCHER_ICON });
    } else if (icon != null) {
      await AppIcon.resetIcon();
    }
  } catch {
    // Plugin missing in an older shell, or icon assets not yet installed.
  }
}

export async function printDocument(name: string): Promise<void> {
  if (isNative()) {
    try {
      await Station.print({ name });
      return;
    } catch {
      // Plugin missing in an older shell: try the WebView's own print.
    }
  }
  window.print();
}

/**
 * Status-bar and gesture-bar icons follow the app appearance, not the phone's:
 * light icons on dark charcoal/aura, dark icons in light appearance.
 */
export function syncSystemBars(appearanceOrLight: boolean | "dark" | "light" | "aura" | "sun"): void {
  if (!isNative()) return;
  const light =
    appearanceOrLight === true ||
    appearanceOrLight === "light" ||
    appearanceOrLight === "sun";
  SystemBars.setStyle({ style: light ? SystemBarsStyle.Light : SystemBarsStyle.Dark }).catch(() => undefined);
}

/** Turns the native keep-screen-on flag on or off. Returns false when there is no native shell. */
export async function nativeKeepAwake(on: boolean): Promise<boolean> {
  if (!isNative()) return false;
  try {
    await Station.keepAwake({ on });
    return true;
  } catch {
    return false;
  }
}
