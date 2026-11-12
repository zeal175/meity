import type { Delegate } from "./runtime";

/**
 * Which MediaPipe delegate runs the pose models faster on this phone: the GPU path (WebGL) or the
 * CPU path (WASM). Neither wins on every phone. Budget Android GPUs differ a lot, and the WebView
 * reports only coarse memory and core figures, so a guess from those is often wrong. The app times
 * both delegates on live frames once per phone, keeps the faster, and remembers it until the
 * WebView is updated (its version is in the user agent).
 *
 * Both delegates give the same landmarks, so the choice changes speed, not accuracy. The native
 * Android path times its own CPU and GPU the same way, and checks the GPU's landmarks against the
 * CPU's on the phone before using it (lib/vision/nativeDelegate.ts).
 */
export const PROBE = {
  /** Detections ignored after a switch: the first ones compile shaders and start tracking. */
  skip: 5,
  /** Timed detections with somebody in view, per delegate. */
  samples: 12,
  /** Stop waiting for somebody to be in view after this many detections on one delegate. */
  maxFrames: 150,
  /** A first delegate this fast is kept without trying the other: 25 ms leaves room for 30 fps. */
  fastMs: 25,
  /** The other delegate has to be this much faster to replace the preferred one; closer is a tie. */
  tie: 0.15,
} as const;

export type ProbeStep =
  /** Keep timing the delegate that is running. */
  | { kind: "measure" }
  /** Run `to` next: load it if needed, swap it in, and keep reporting. */
  | { kind: "switch"; to: Delegate }
  /** The answer. `remember` is false when it rests on too little (nobody was in view). */
  | { kind: "done"; delegate: Delegate; remember: boolean; ms: Partial<Record<Delegate, number>> };

interface Tally {
  skipped: number;
  frames: number;
  times: number[];
}

const fresh = (times: number[] = []): Tally => ({ skipped: 0, frames: 0, times });

export function otherDelegate(delegate: Delegate): Delegate {
  return delegate === "GPU" ? "CPU" : "GPU";
}

export function median(values: number[]): number {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Times the first delegate; if it is slow, times the other; keeps the faster. Only detections
 * that found somebody count, so both delegates are timed on the same work: with nobody in view
 * the model runs its person detector on every frame, with somebody tracked the landmark model
 * instead, and in the two-person tests with one person in view, both.
 *
 * `prefer` wins a tie: the GPU in the WebView (MediaPipe's default), the CPU on the native path,
 * where the GPU costs memory.
 */
export class DelegateProbe {
  private current: Delegate;
  private readonly other: Delegate;
  private readonly tally: Record<Delegate, Tally> = { GPU: fresh(), CPU: fresh() };
  private triedOther = false;
  private retriedFirst = false;
  private answer: Extract<ProbeStep, { kind: "done" }> | null = null;

  constructor(
    private readonly first: Delegate,
    private readonly prefer: Delegate = "GPU",
  ) {
    this.current = first;
    this.other = otherDelegate(first);
  }

  /** The delegate being timed now. */
  get running(): Delegate {
    return this.current;
  }

  get result(): Extract<ProbeStep, { kind: "done" }> | null {
    return this.answer;
  }

  /** One live detection on `delegate`: how long it took and how many people it found. */
  record(delegate: Delegate, ms: number, people: number): ProbeStep {
    if (this.answer) return this.answer;
    // A frame from the engine that is being replaced.
    if (delegate !== this.current) return { kind: "measure" };
    const tally = this.tally[delegate];
    if (tally.skipped < PROBE.skip) {
      tally.skipped += 1;
      return { kind: "measure" };
    }
    tally.frames += 1;
    if (people > 0 && Number.isFinite(ms) && tally.times.length < PROBE.samples) tally.times.push(ms);
    const complete = tally.times.length >= PROBE.samples;
    if (!complete && tally.frames < PROBE.maxFrames) return { kind: "measure" };
    return this.next();
  }

  /** `delegate` could not be loaded, or kept failing: the other one is the answer. */
  unavailable(delegate: Delegate): ProbeStep {
    if (this.answer) return this.answer;
    return this.finish(otherDelegate(delegate), false);
  }

  private done(delegate: Delegate): boolean {
    return this.tally[delegate].times.length >= PROBE.samples;
  }

  private next(): ProbeStep {
    const first = this.first;
    const other = this.other;
    if (!this.triedOther) {
      if (this.done(first) && median(this.tally[first].times) <= PROBE.fastMs) return this.finish(first, true);
      this.triedOther = true;
      this.current = other;
      return { kind: "switch", to: other };
    }
    if (this.current === other && this.done(other) && !this.done(first) && !this.retriedFirst) {
      // Nobody was in view while the first delegate ran; somebody is now, so time it again.
      this.retriedFirst = true;
      this.tally[first] = fresh(this.tally[first].times);
      this.current = first;
      return { kind: "switch", to: first };
    }
    if (this.done(first) && this.done(other)) {
      const preferred = median(this.tally[this.prefer].times);
      const challenger = otherDelegate(this.prefer);
      const beats = median(this.tally[challenger].times) < preferred * (1 - PROBE.tie);
      return this.finish(beats ? challenger : this.prefer, true);
    }
    // Only one delegate ever saw somebody: use it, and time both again next session.
    if (this.done(other)) return this.finish(other, false);
    return this.finish(first, false);
  }

  private finish(delegate: Delegate, remember: boolean): ProbeStep {
    const ms: Partial<Record<Delegate, number>> = {};
    for (const d of ["GPU", "CPU"] as const) {
      if (this.tally[d].times.length) ms[d] = Math.round(median(this.tally[d].times) * 10) / 10;
    }
    this.answer = { kind: "done", delegate, remember, ms };
    return this.answer;
  }
}

// ---------- remembered answer ----------

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const DELEGATE_KEY = "athletevision.poseDelegate.v1";

interface Remembered {
  ua: string;
  delegate: Delegate;
  ms: Partial<Record<Delegate, number>>;
  at: string;
}

function deviceStore(): KeyValueStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The delegate timed on this phone and WebView version, if any. */
export function recallDelegate(ua: string, store: KeyValueStore | null = deviceStore()): Delegate | null {
  try {
    const raw = store?.getItem(DELEGATE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<Remembered>;
    if (saved.ua !== ua) return null;
    return saved.delegate === "GPU" || saved.delegate === "CPU" ? saved.delegate : null;
  } catch {
    return null;
  }
}

export function rememberDelegate(
  ua: string,
  delegate: Delegate,
  ms: Partial<Record<Delegate, number>>,
  store: KeyValueStore | null = deviceStore(),
): void {
  try {
    const saved: Remembered = { ua, delegate, ms, at: new Date().toISOString() };
    store?.setItem(DELEGATE_KEY, JSON.stringify(saved));
  } catch {
    // Storage full or blocked: the phone is timed again next time.
  }
}

export function forgetDelegate(store: KeyValueStore | null = deviceStore()): void {
  try {
    store?.removeItem(DELEGATE_KEY);
  } catch {
    // ignore
  }
}
