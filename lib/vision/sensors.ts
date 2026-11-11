"use client";

import { nativeKeepAwake } from "../native";
import { quatFromDeviceOrientation, type Quat } from "./anchor";

/**
 * Phone tilt from the accelerometer, for the "phone level" check. Pitch is how far the camera
 * looks up or down from horizontal; roll is how far the picture is rotated from the nearest
 * upright or sideways position. Signs differ between platforms, so only magnitudes are used.
 */

export interface Tilt {
  available: boolean;
  /** Degrees the camera axis is tilted up or down from horizontal (magnitude). */
  pitch: number;
  /** Degrees the frame is rotated from the nearest 0/90/180/270 position (magnitude). */
  roll: number;
  orientation: "portrait" | "landscape";
}

export const NO_TILT: Tilt = { available: false, pitch: 0, roll: 0, orientation: "portrait" };

type PermissionApi = { requestPermission?: () => Promise<"granted" | "denied"> };

/** True where motion sensors stay silent until the user has allowed them (iOS). */
export function motionNeedsPermission(): boolean {
  return typeof DeviceMotionEvent !== "undefined" && typeof (DeviceMotionEvent as unknown as PermissionApi).requestPermission === "function";
}

/** iOS asks for motion access, and only from a tap. Android resolves immediately. */
export async function requestTiltPermission(): Promise<boolean> {
  if (typeof window === "undefined" || typeof DeviceMotionEvent === "undefined") return false;
  const api = DeviceMotionEvent as unknown as PermissionApi;
  if (typeof api.requestPermission !== "function") return true;
  try {
    return (await api.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

/** Calls onTilt about 10 times a second with smoothed values. Returns a stop function. */
export function watchTilt(onTilt: (tilt: Tilt) => void): () => void {
  if (typeof window === "undefined" || typeof DeviceMotionEvent === "undefined") {
    onTilt(NO_TILT);
    return () => {};
  }
  let gx = 0;
  let gy = 0;
  let gz = 0;
  let primed = false;
  let lastEmit = 0;

  const handler = (event: DeviceMotionEvent) => {
    const a = event.accelerationIncludingGravity;
    if (!a || a.x == null || a.y == null || a.z == null) return;
    const k = primed ? 0.15 : 1;
    gx += (a.x - gx) * k;
    gy += (a.y - gy) * k;
    gz += (a.z - gz) * k;
    primed = true;
    const now = performance.now();
    if (now - lastEmit < 100) return;
    lastEmit = now;
    const g = Math.hypot(gx, gy, gz);
    if (g < 5) return;
    const pitch = (Math.asin(Math.min(1, Math.abs(gz) / g)) * 180) / Math.PI;
    const inPlane = (Math.atan2(gx, gy) * 180) / Math.PI; // 0 = upright, ±90 = sideways
    const nearest = Math.round(inPlane / 90) * 90;
    const roll = Math.abs(inPlane - nearest);
    const orientation = Math.abs(nearest) === 90 ? "landscape" : "portrait";
    onTilt({ available: true, pitch, roll, orientation });
  };

  window.addEventListener("devicemotion", handler);
  // Desktop browsers expose the event but never fire it.
  const timer = window.setTimeout(() => {
    if (!primed) onTilt(NO_TILT);
  }, 1500);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("devicemotion", handler);
  };
}

/** How far the picture is turned from the phone's natural position: 0, 90, 180 or 270. */
export function screenAngle(): number {
  const legacy = (window as Window & { orientation?: number }).orientation;
  const angle = window.screen?.orientation?.angle ?? legacy ?? 0;
  return (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
}

/**
 * How the phone is turned. A gyroscope is required: without one, phones report only rough angles
 * with the heading stuck at zero, which `rotationRate` being empty gives away. Readings are in
 * the same clock as camera frames. Returns a stop function.
 */
export function watchOrientation(onSample: (t: number, q: Quat) => void, onUsable: (usable: boolean) => void): () => void {
  if (typeof window === "undefined" || typeof DeviceOrientationEvent === "undefined" || typeof DeviceMotionEvent === "undefined") {
    onUsable(false);
    return () => {};
  }
  let gyro = false;
  let looks = 0;
  let angles = false;
  let reported = false;

  const stopMotion = () => window.removeEventListener("devicemotion", onMotion);
  const stop = () => {
    stopMotion();
    window.removeEventListener("deviceorientation", onOrientation);
  };
  const report = () => {
    if (reported || !gyro || !angles) return;
    reported = true;
    onUsable(true);
  };
  function onMotion(event: DeviceMotionEvent) {
    const rate = event.rotationRate;
    looks += 1;
    if (rate && rate.alpha != null && rate.beta != null && rate.gamma != null) {
      gyro = true;
      stopMotion();
      report();
    } else if (looks >= 5) {
      stop();
      onUsable(false);
    }
  }
  function onOrientation(event: DeviceOrientationEvent) {
    if (event.alpha == null || event.beta == null || event.gamma == null) return;
    angles = true;
    onSample(performance.now(), quatFromDeviceOrientation(event.alpha, event.beta, event.gamma));
    report();
  }

  window.addEventListener("devicemotion", onMotion);
  window.addEventListener("deviceorientation", onOrientation);
  return stop;
}

/**
 * Keeps the screen awake during long captures: the native flag inside the app (older WebViews have
 * no Wake Lock API), the Wake Lock API in a browser. Returns the release function.
 */
export async function keepAwake(): Promise<() => void> {
  if (await nativeKeepAwake(true)) {
    return () => {
      void nativeKeepAwake(false);
    };
  }
  type WakeLock = { release: () => Promise<void> };
  const nav = navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<WakeLock> } };
  if (!nav.wakeLock) return () => {};
  try {
    const lock = await nav.wakeLock.request("screen");
    return () => {
      void lock.release().catch(() => undefined);
    };
  } catch {
    return () => {};
  }
}
