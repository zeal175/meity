export type DeviceTier = "low" | "mid" | "high";

export interface DeviceProfile {
  tier: DeviceTier;
  label: string;
  /** Target pose samples per second. */
  poseFps: number;
  /** Minimum acceptable sustained pose samples per second after warm-up. */
  minPoseFps: number;
  /** Camera capture preferences for this tier. */
  camera: {
    width: number;
    height: number;
    frameRate: number;
  };
  /**
   * Prefer CPU on weak GPUs that stall under WebGL. Only the first guess: the capture screen
   * times both delegates on the phone once and keeps the faster (lib/vision/speed.ts).
   */
  preferCpu: boolean;
  reason: string;
}

export interface PoseBudget {
  intervalMs: number;
  minIntervalMs: number;
  maxIntervalMs: number;
}

export interface PosePerfSample {
  at: number;
  durationMs: number;
  processed: boolean;
}

export interface PosePerfSnapshot {
  samples: number;
  avgMs: number;
  fps: number;
  tooSlow: boolean;
}

const LOW: DeviceProfile = {
  tier: "low",
  label: "Low-power mode",
  poseFps: 12,
  minPoseFps: 8,
  camera: { width: 640, height: 480, frameRate: 24 },
  preferCpu: true,
  reason: "This phone is treated as a baseline device (iPhone X / modest Android class).",
};

const MID: DeviceProfile = {
  tier: "mid",
  label: "Balanced mode",
  poseFps: 15,
  minPoseFps: 10,
  camera: { width: 960, height: 540, frameRate: 30 },
  preferCpu: false,
  reason: "Mid-range camera and pose settings.",
};

const HIGH: DeviceProfile = {
  tier: "high",
  label: "Full mode",
  poseFps: 20,
  minPoseFps: 12,
  camera: { width: 1280, height: 720, frameRate: 30 },
  preferCpu: false,
  reason: "This device can sustain a higher pose rate.",
};

/** iPhones on iOS 15 or later: WebGL 2 and an Apple GPU, which runs the pose models several times faster than the WASM CPU path. */
const IPHONE: DeviceProfile = {
  ...MID,
  reason: "iPhone: pose models run on the GPU.",
};

/** Classify the phone before the camera opens. Conservative for iPhone X / modest Android. */
export function classifyDevice(input: {
  ua?: string;
  cores?: number;
  memoryGb?: number;
} = {}): DeviceProfile {
  const ua = input.ua ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  const cores =
    input.cores ?? (typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4);
  const memoryGb =
    input.memoryGb ??
    (typeof navigator !== "undefined"
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory
      : undefined);

  const ios = /iPhone|iPad|iPod/i.test(ua);
  const iphoneMatch = /iPhone OS (\d+)[._](\d+)/i.exec(ua);
  const iosMajor = iphoneMatch ? Number(iphoneMatch[1]) : null;
  // iPhone X shipped with iOS 11; iOS 14 and older have no WebGL 2, so the GPU delegate cannot run.
  const oldIphone = ios && iosMajor != null && iosMajor <= 14;
  if (oldIphone) return { ...LOW, reason: "Older iPhone class. Using low-power camera and pose settings." };
  // Safari caps hardwareConcurrency and hides deviceMemory, so neither says anything about an
  // iPhone: reading them put every iPhone on the slow CPU path.
  if (ios) return IPHONE;

  if ((memoryGb != null && memoryGb <= 2) || cores <= 4) {
    return LOW;
  }
  if ((memoryGb != null && memoryGb <= 4) || cores <= 6) {
    return MID;
  }
  return HIGH;
}

export function poseBudget(profile: DeviceProfile): PoseBudget {
  const intervalMs = Math.round(1000 / profile.poseFps);
  return {
    intervalMs,
    minIntervalMs: Math.max(40, intervalMs - 20),
    // When a sudden move is detected, allow a faster follow-up sample on the next frame.
    maxIntervalMs: Math.round(1000 / Math.max(6, profile.minPoseFps - 2)),
  };
}

export function cameraConstraints(
  _profile: DeviceProfile,
  facingMode: "environment" | "user" = "environment",
): MediaStreamConstraints {
  // Facing only — capping width/height made WebViews pick soft modes like 960×443.
  return {
    audio: false,
    video: {
      facingMode: { ideal: facingMode },
    },
  };
}

/**
 * Rolling pose performance. After warm-up, if sustained FPS stays under the tier floor
 * the assessor should move to a stronger phone.
 */
export function summarizePosePerf(
  samples: PosePerfSample[],
  now: number,
  minPoseFps: number,
  windowMs = 3000,
  warmUpMs = 1500,
): PosePerfSnapshot {
  const recent = samples.filter((item) => now - item.at <= windowMs && item.processed);
  if (recent.length < 4) {
    return { samples: recent.length, avgMs: 0, fps: 0, tooSlow: false };
  }
  const avgMs = recent.reduce((sum, item) => sum + item.durationMs, 0) / recent.length;
  const span = Math.max(1, recent[recent.length - 1].at - recent[0].at);
  const fps = ((recent.length - 1) * 1000) / span;
  const warmed = samples.length > 0 && now - samples[0].at >= warmUpMs;
  const tooSlow = warmed && (fps < minPoseFps || avgMs > 1000 / minPoseFps);
  return { samples: recent.length, avgMs, fps, tooSlow };
}

/**
 * On a slow cadence, treat a larger shoulder jump as the same “sudden change”
 * a higher FPS phone would have seen across two frames.
 */
export function motionThreshold(intervalMs: number): number {
  const base = 0.03;
  if (intervalMs <= 50) return base;
  return Math.min(0.08, base * (intervalMs / 50));
}
