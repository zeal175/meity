"use client";

import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle, type PluginListenerHandle } from "@capacitor/core";
import type { PaletteId } from "@/lib/theme";

/**
 * The app's own small native plugin ("Station"), in MainActivity's package on Android and in
 * SceneDelegate.swift on iOS:
 *  - print: the system print sheet for the current page, which also offers "Save as PDF".
 *    The page is laid out by the print CSS, and the WebView shapes Hindi text correctly.
 *  - keepAwake: keeps the screen on during an attempt (older WebViews have no Wake Lock API).
 *  - prepareVoice, speak: spoken prompts (Android only; Android's WebView has no speechSynthesis).
 *  - captureKeys: a volume key or Bluetooth remote starts the attempt (Android only).
 *  - deviceHealth: heat and battery (Android only).
 * In a plain browser these fall back to the web APIs, or do nothing.
 */
interface StationPlugin {
  print(options: { name: string }): Promise<{ completed?: boolean }>;
  keepAwake(options: { on: boolean }): Promise<void>;
  prepareVoice(options: { lang: string }): Promise<{ available?: boolean }>;
  speak(options: { text: string }): Promise<void>;
  captureKeys(options: { on: boolean }): Promise<void>;
  deviceHealth(): Promise<{ thermal?: number; battery?: number; charging?: boolean }>;
  addListener(event: "captureKey", listener: () => void): Promise<PluginListenerHandle>;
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

/** Readies a voice installed on the phone for this language. False: none, or no such plugin. */
export async function nativePrepareVoice(lang: string): Promise<boolean> {
  if (!isNative()) return false;
  try {
    return (await Station.prepareVoice({ lang })).available === true;
  } catch {
    return false;
  }
}

export function nativeSpeak(text: string): void {
  Station.speak({ text }).catch(() => undefined);
}

/** While on, the phone's volume keys and Bluetooth remotes call `onKey`. Returns the off switch. */
export function watchCaptureKeys(onKey: () => void): () => void {
  if (!isNative()) return () => {};
  let handle: PluginListenerHandle | null = null;
  let stopped = false;
  Station.addListener("captureKey", onKey)
    .then((listener) => {
      if (stopped) void listener.remove();
      else handle = listener;
    })
    .catch(() => undefined);
  Station.captureKeys({ on: true }).catch(() => undefined);
  return () => {
    stopped = true;
    void handle?.remove();
    Station.captureKeys({ on: false }).catch(() => undefined);
  };
}

export interface DeviceHealth {
  /** Android's thermal status, 0 (none) to 6 (shutdown). Null where the phone cannot say. */
  thermal: number | null;
  /** Percent. Null where the phone cannot say. */
  battery: number | null;
  charging: boolean;
}

export async function deviceHealth(): Promise<DeviceHealth> {
  if (isNative()) {
    try {
      const health = await Station.deviceHealth();
      return { thermal: health.thermal ?? null, battery: health.battery ?? null, charging: health.charging ?? false };
    } catch {
      // Plugin missing in an older shell, or iOS: the web API below, where there is one.
    }
  }
  type BatteryManagerLike = { level: number; charging: boolean };
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> };
  if (!nav.getBattery) return { thermal: null, battery: null, charging: false };
  try {
    const battery = await nav.getBattery();
    return { thermal: null, battery: Math.round(battery.level * 100), charging: battery.charging };
  } catch {
    return { thermal: null, battery: null, charging: false };
  }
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
