"use client";

/**
 * Starter signals with WebAudio. Beeps are scheduled on the audio clock, and the time each one
 * actually leaves the speaker is converted to the performance clock, which is the clock the
 * camera frames are stamped with. That lets "GO" start a clock to within a few milliseconds.
 */

type Ctx = AudioContext & { outputLatency?: number };

let ctx: Ctx | null = null;

function context(): Ctx | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor({ latencyHint: "interactive" }) as Ctx;
  }
  return ctx;
}

/** Call from a tap handler: browsers only start audio after a user gesture. */
export async function unlockAudio(): Promise<void> {
  const c = context();
  if (c && c.state !== "running") {
    try {
      await c.resume();
    } catch {
      // Audio stays off; visual cues still work.
    }
  }
}

function latencySeconds(c: Ctx): number {
  return (c.outputLatency ?? 0) + (c.baseLatency ?? 0);
}

/** performance.now() value for an audio-clock time, including output latency. */
function toPerformance(c: Ctx, audioTime: number): number {
  const stamp = typeof c.getOutputTimestamp === "function" ? c.getOutputTimestamp() : null;
  if (stamp && typeof stamp.contextTime === "number" && typeof stamp.performanceTime === "number" && stamp.performanceTime > 0) {
    return stamp.performanceTime + (audioTime - stamp.contextTime) * 1000 + latencySeconds(c) * 1000;
  }
  return performance.now() + (audioTime - c.currentTime) * 1000 + latencySeconds(c) * 1000;
}

export interface Tone {
  freq: number;
  ms: number;
  gain?: number;
}

/** Plays a tone `delayMs` from now. Returns the performance-clock time it is heard. */
export function beep(tone: Tone, delayMs = 0): number {
  const c = context();
  const fallback = performance.now() + delayMs;
  if (!c || c.state !== "running") return fallback;
  const at = c.currentTime + delayMs / 1000;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = "square";
  osc.frequency.value = tone.freq;
  const peak = tone.gain ?? 0.18;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(peak, at + 0.004);
  gain.gain.setValueAtTime(peak, at + tone.ms / 1000 - 0.01);
  gain.gain.linearRampToValueAtTime(0, at + tone.ms / 1000);
  osc.connect(gain).connect(c.destination);
  osc.start(at);
  osc.stop(at + tone.ms / 1000 + 0.02);
  pending.add(osc);
  osc.onended = () => pending.delete(osc);
  return toPerformance(c, at);
}

const pending = new Set<OscillatorNode>();

/** Stops every beep that is still scheduled. */
export function silence(): void {
  for (const osc of pending) {
    try {
      osc.stop();
    } catch {
      // Already stopped.
    }
  }
  pending.clear();
}

export const TONES = {
  tick: { freq: 660, ms: 140 },
  go: { freq: 1046, ms: 420, gain: 0.24 },
  stop: { freq: 392, ms: 700, gain: 0.24 },
  good: { freq: 880, ms: 90, gain: 0.14 },
  bad: { freq: 220, ms: 160, gain: 0.14 },
  mark: { freq: 740, ms: 60, gain: 0.1 },
} satisfies Record<string, Tone>;

/**
 * Three ticks one second apart, then GO. Calls onCount(3,2,1,0) as each is heard and
 * resolves with the performance-clock time of GO.
 */
export function countdown(seconds: number, onCount: (left: number) => void): { go: number; cancel: () => void } {
  const timers: number[] = [];
  const tickAt: number[] = [];
  for (let i = 0; i < seconds; i++) tickAt.push(beep(TONES.tick, i * 1000));
  const go = beep(TONES.go, seconds * 1000);
  const now = performance.now();
  tickAt.forEach((at, i) => {
    timers.push(window.setTimeout(() => onCount(seconds - i), Math.max(0, at - now)));
  });
  timers.push(window.setTimeout(() => onCount(0), Math.max(0, go - now)));
  return {
    go,
    cancel: () => {
      timers.forEach((id) => window.clearTimeout(id));
      silence();
    },
  };
}

export function vibrate(pattern: number | number[]): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Not allowed here.
    }
  }
}
