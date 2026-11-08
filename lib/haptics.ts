"use client";

import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";
import { isNative } from "./native";
import { prefersReducedMotion } from "./navMotion";

async function run(action: () => Promise<void>): Promise<void> {
  if (!isNative() || prefersReducedMotion()) return;
  try {
    await action();
  } catch {
    // Older shell or missing plugin — ignore.
  }
}

export function hapticLight(): void {
  void run(() => Haptics.impact({ style: ImpactStyle.Light }));
}

export function hapticMedium(): void {
  void run(() => Haptics.impact({ style: ImpactStyle.Medium }));
}

export function hapticSuccess(): void {
  void run(() => Haptics.notification({ type: NotificationType.Success }));
}

export function hapticWarning(): void {
  void run(() => Haptics.notification({ type: NotificationType.Warning }));
}
