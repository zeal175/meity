"use client";

import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle } from "@capacitor/core";

/**
 * The app's own small native plugin ("Station"), in MainActivity's package on Android and in
 * SceneDelegate.swift on iOS:
 *  - print: the system print sheet for the current page, which also offers "Save as PDF".
 *    The page is laid out by the print CSS, and the WebView shapes Hindi text correctly.
 *  - keepAwake: keeps the screen on during an attempt (older WebViews have no Wake Lock API).
 * In a plain browser both fall back to the web APIs.
 */
interface StationPlugin {
  print(options: { name: string }): Promise<{ completed?: boolean }>;
  keepAwake(options: { on: boolean }): Promise<void>;
}

const Station = registerPlugin<StationPlugin>("Station");

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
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
 * Status-bar and gesture-bar icons follow the app's theme, not the phone's: light icons on dark /
 * aura, dark icons in sunlight mode. Capacitor's default follows the phone, which left dark icons on
 * the dark app whenever the phone was in light mode.
 */
export function syncSystemBars(themeOrSun: boolean | "dark" | "aura" | "sun"): void {
  if (!isNative()) return;
  const sun = themeOrSun === true || themeOrSun === "sun";
  SystemBars.setStyle({ style: sun ? SystemBarsStyle.Light : SystemBarsStyle.Dark }).catch(() => undefined);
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
