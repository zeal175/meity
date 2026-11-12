import { DelegateProbe, type KeyValueStore, type ProbeStep } from "./speed";
import type { NativeDelegate } from "./nativePose";

/**
 * Which delegate runs the native live model on this phone (docs/native-pose.md): the CPU
 * (XNNPACK threads) or the GPU. Neither wins on every phone. On the CPH1823 the GPU took about a
 * third of the CPU's time; on the Galaxy A36 it was slower and used about 400 MB more.
 *
 * The CPU is the default. A phone not timed yet is timed between attempts on live frames with
 * somebody in view (DelegateProbe in lib/vision/speed.ts, the CPU first). If the CPU is not fast
 * enough, the GPU is tried. The plugin builds the GPU model while the CPU goes on, checks its
 * landmarks against the CPU's on frames the CPU saw, and swaps it in only if they agree
 * (NativePose.setDelegate). Then the GPU is timed and kept only if it is clearly faster; a tie
 * stays on the CPU. The full model for precise looks stays on the CPU either way.
 *
 * The answer is remembered for this system build and app version, so a system update (which
 * brings new GPU drivers) or an app update times the phone again. A GPU try is counted before it
 * starts and uncounted when it ends cleanly, so a GPU that takes the app down or stalls the
 * camera is not tried a third time.
 */

/** Why setDelegate did not move the model. */
export type SwitchRefusal = "MEMORY" | "MODEL" | "MISMATCH" | "NOBODY" | "CANCELLED" | "STOPPED";

/** NativePose.setDelegate's answer. */
export interface DelegateSwitch {
  /** What runs now: the new delegate, or after a refusal the one that ran before. */
  delegate: NativeDelegate;
  ok: boolean;
  reason?: SwitchRefusal;
  message?: string;
  /** The GPU check: median gap from the CPU's landmarks, and the CPU's own one-pixel noise (px at 640). */
  gapPx?: number;
  noisePx?: number;
  /** Frames checked, and how many of them agreed. */
  frames?: number;
  passed?: number;
  /** Free system memory and this app's PSS (MB), before and after the GPU model was built. */
  availMb?: number[];
  pssMb?: number[];
}

/** The camera end: NativeCamera, or a stand-in in scripts/check.ts. */
export interface DelegateSwitcher {
  setDelegate(delegate: NativeDelegate, checkFrames: boolean): Promise<DelegateSwitch>;
}

export interface ChooserHooks {
  /** The answer for this phone, and why in a few words (shown in debug builds). */
  onDecided?(delegate: NativeDelegate, why: string): void;
}

export const NATIVE_DELEGATE_KEY = "athletevision.nativeDelegate.v1";
/** GPU tries that did not end cleanly before the GPU is left alone on this phone. */
export const GPU_TRIES = 2;
/** GPU tries on one screen (each one an attempt called off, or nobody to check with). */
export const GPU_REQUESTS = 3;
/** Longest a GPU model may take to build and check before the CPU is kept. */
export const GPU_SWITCH_MS = 20_000;
/** A screen that closes with frames this recent was closed by the coach, not by a stalled model. */
const RECENT_FRAME_MS = 2000;

/** What is remembered for this phone. */
export interface NativeRecord {
  /** System build and app version (NativePose.isAvailable). */
  id: string;
  delegate?: NativeDelegate;
  ms?: Partial<Record<NativeDelegate, number>>;
  why?: string;
  check?: Omit<DelegateSwitch, "delegate" | "ok" | "reason">;
  /** GPU tries started and not ended cleanly. */
  gpuTries?: number;
  at: string;
}

function deviceStore(): KeyValueStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function recallNativeDelegate(id: string, store: KeyValueStore | null = deviceStore()): NativeRecord | null {
  try {
    const raw = store?.getItem(NATIVE_DELEGATE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<NativeRecord> | null;
    if (!saved || saved.id !== id) return null;
    const delegate = saved.delegate === "CPU" || saved.delegate === "GPU" ? saved.delegate : undefined;
    const gpuTries = typeof saved.gpuTries === "number" && saved.gpuTries > 0 ? Math.floor(saved.gpuTries) : 0;
    return { ...saved, id, delegate, gpuTries, at: String(saved.at ?? "") };
  } catch {
    return null;
  }
}

export function forgetNativeDelegate(store: KeyValueStore | null = deviceStore()): void {
  try {
    store?.removeItem(NATIVE_DELEGATE_KEY);
  } catch {
    // ignore
  }
}

/** A GPU model was refused for want of memory: not built again until the app restarts. */
let gpuShortOfMemory = false;

/** For scripts/check.ts. */
export function resetNativeDelegateRun(): void {
  gpuShortOfMemory = false;
}

type Done = Extract<ProbeStep, { kind: "done" }>;

function describe(step: Done): string {
  const { CPU: cpu, GPU: gpu } = step.ms;
  if (cpu != null && gpu != null) {
    return step.delegate === "GPU" ? `GPU ${gpu} ms, CPU ${cpu} ms` : `CPU ${cpu} ms, GPU ${gpu} ms`;
  }
  if (step.delegate === "CPU" && cpu != null && step.remember) return `CPU ${cpu} ms, fast enough`;
  return "nobody in view to time";
}

/** The GPU check's numbers, kept with the answer. */
function checkNumbers(result: DelegateSwitch): NativeRecord["check"] {
  const { gapPx, noisePx, frames, passed, availMb, pssMb, message } = result;
  return { gapPx, noisePx, frames, passed, availMb, pssMb, message };
}

function refusal(result: DelegateSwitch): string {
  if (result.message) return result.message;
  return `the GPU was refused (${result.reason ?? "no answer"})`;
}

/**
 * Times this phone's native delegates and keeps the faster one (see the top of this file). One
 * per camera session: NativeCamera reports every analysed frame and closes it with the camera.
 */
export class NativeDelegateChooser {
  /** The delegate to open the camera with: the answer remembered for this phone, else the CPU. */
  readonly first: NativeDelegate;
  private probe: DelegateProbe | null = null;
  private readonly store: KeyValueStore | null;
  private readonly now: () => number;
  private readonly later: (run: () => void, ms: number) => void;
  /** setDelegate calls not answered yet, and whether the GPU one is among them. */
  private out = 0;
  private gpuOut = false;
  private cancelSent = false;
  private requests = 0;
  /** A GPU try is counted in the record and not yet uncounted. */
  private charged = false;
  private check: DelegateSwitch | null = null;
  private lastFrameAt = -Infinity;
  private decided = false;
  private closed = false;

  constructor(
    private readonly switcher: DelegateSwitcher,
    private readonly id: string,
    private readonly hooks: ChooserHooks = {},
    extra: { store?: KeyValueStore | null; now?: () => number; later?: (run: () => void, ms: number) => void } = {},
  ) {
    this.store = extra.store === undefined ? deviceStore() : extra.store;
    this.now = extra.now ?? (() => (typeof performance === "undefined" ? Date.now() : performance.now()));
    this.later = extra.later ?? ((run, ms) => void setTimeout(run, ms));
    const saved = recallNativeDelegate(id, this.store);
    if (saved?.delegate) {
      this.first = saved.delegate;
      this.decided = true;
      return;
    }
    this.first = "CPU";
    if ((saved?.gpuTries ?? 0) >= GPU_TRIES) {
      // The GPU was tried and never came back cleanly: the app closed, or the model stalled.
      this.remember({ delegate: "CPU", why: "the GPU never finished a try" });
      this.decided = true;
      return;
    }
    if (gpuShortOfMemory) {
      this.decided = true;
      return;
    }
    this.probe = new DelegateProbe("CPU", "CPU");
  }

  /** True while this phone is being timed: the plugin keeps frames for a GPU check. */
  get timing(): boolean {
    return this.probe != null && !this.closed;
  }

  /**
   * One analysed frame: the delegate it ran on, the full-frame model's time (null when that model
   * skipped the frame), and how many people it found. `busy`: an attempt is on, so nothing is
   * timed and the model is not moved; a GPU still being built and checked is called off.
   */
  report(delegate: NativeDelegate, ms: number | null, people: number, busy: boolean): void {
    if (this.closed) return;
    this.lastFrameAt = this.now();
    const probe = this.probe;
    if (!probe) return;
    if (busy) {
      if (this.gpuOut && !this.cancelSent && delegate !== "GPU") {
        this.cancelSent = true;
        void this.send(delegate, true);
      }
      return;
    }
    if (ms != null && Number.isFinite(ms)) {
      const step = probe.record(delegate, ms, people);
      if (step.kind === "done") {
        this.done(step);
        return;
      }
    }
    // The probe times the other delegate next (a switch step, or one an attempt called off).
    if (this.out === 0 && this.probe && this.probe.running !== delegate) this.request(this.probe.running);
  }

  /** The remembered GPU did not load when the camera opened: the CPU from now on. */
  loadFailed(message: string): void {
    this.probe = null;
    this.decided = true;
    this.remember({ delegate: "CPU", why: `the GPU did not load: ${message}` });
    this.hooks.onDecided?.("CPU", `the GPU did not load: ${message}`);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    // A GPU try still open while frames were coming: the coach closed the screen, so it does not count.
    if (this.charged && this.now() - this.lastFrameAt < RECENT_FRAME_MS) this.uncharge();
    this.probe = null;
  }

  private request(delegate: NativeDelegate): void {
    if (delegate === "GPU") {
      if (this.requests >= GPU_REQUESTS) {
        // Attempts kept calling the GPU off, or nobody stayed in view to check it with: the CPU
        // for this screen, and the phone is timed again next time.
        this.done({ kind: "done", delegate: "CPU", remember: false, ms: {} }, "the GPU try did not finish on this screen");
        return;
      }
      this.requests += 1;
      this.charge();
      const asked = this.requests;
      this.later(() => {
        if (this.gpuOut && this.requests === asked && !this.decided && !this.closed) {
          // The answer to a newer call replaces the GPU in the plugin if it comes in late.
          this.done({ kind: "done", delegate: "CPU", remember: true, ms: {} }, `the GPU took over ${GPU_SWITCH_MS / 1000} s to build and check`);
        }
      }, GPU_SWITCH_MS);
    }
    void this.send(delegate, true);
  }

  private send(delegate: NativeDelegate, checkFrames: boolean): Promise<void> {
    this.out += 1;
    if (delegate === "GPU") this.gpuOut = true;
    const answered = (result: DelegateSwitch) => {
      this.out -= 1;
      if (delegate === "GPU") this.gpuOut = false;
      if (!this.gpuOut) this.cancelSent = false;
      this.answered(delegate, result);
    };
    return this.switcher
      .setDelegate(delegate, checkFrames)
      .then(answered, (error: unknown) => answered({ delegate: "CPU", ok: false, reason: "STOPPED", message: String(error) }));
  }

  private answered(asked: NativeDelegate, result: DelegateSwitch): void {
    if (asked !== "GPU" || this.decided) return;
    if (result.ok) {
      // The GPU agreed with the CPU and runs from the next frame; the probe times it there.
      this.check = result;
      return;
    }
    const probe = this.probe;
    switch (result.reason) {
      case "MISMATCH":
      case "MODEL": {
        // This phone's GPU gives other landmarks, or none: the CPU, remembered.
        this.check = result;
        const step = probe?.unavailable("GPU");
        this.done({ kind: "done", delegate: "CPU", remember: true, ms: step?.kind === "done" ? step.ms : {} }, refusal(result));
        return;
      }
      case "MEMORY": {
        gpuShortOfMemory = true;
        this.uncharge();
        const step = probe?.unavailable("GPU");
        this.done({ kind: "done", delegate: "CPU", remember: false, ms: step?.kind === "done" ? step.ms : {} }, refusal(result));
        return;
      }
      case "NOBODY":
        // Nobody to check the GPU with yet: time the CPU again until somebody is in view.
        this.uncharge();
        if (probe) this.probe = new DelegateProbe("CPU", "CPU");
        return;
      default:
        // Called off by an attempt (asked again between attempts), or the camera stopped.
        this.uncharge();
        if (result.reason === "STOPPED") this.probe = null;
    }
  }

  private done(step: Done, why?: string): void {
    if (this.decided) return;
    this.decided = true;
    this.probe = null;
    const reason = why ?? describe(step);
    if (step.remember) {
      this.remember({ delegate: step.delegate, ms: step.ms, why: reason, ...(this.check ? { check: checkNumbers(this.check) } : {}) });
    } else {
      this.uncharge();
    }
    this.hooks.onDecided?.(step.delegate, reason);
    // Move to the answer if the other delegate runs, and stop keeping frames for a check.
    if (!this.closed) void this.send(step.delegate, false);
  }

  private charge(): void {
    const saved = recallNativeDelegate(this.id, this.store);
    this.write({ gpuTries: (saved?.gpuTries ?? 0) + 1 });
    this.charged = true;
  }

  private uncharge(): void {
    if (!this.charged) return;
    this.charged = false;
    const saved = recallNativeDelegate(this.id, this.store);
    if (saved?.delegate) return;
    this.write({ gpuTries: Math.max(0, (saved?.gpuTries ?? 1) - 1) });
  }

  private remember(entry: Omit<NativeRecord, "id" | "at">): void {
    this.charged = false;
    this.write(entry);
  }

  private write(entry: Omit<NativeRecord, "id" | "at">): void {
    try {
      const record: NativeRecord = { id: this.id, ...entry, at: new Date().toISOString() };
      this.store?.setItem(NATIVE_DELEGATE_KEY, JSON.stringify(record));
    } catch {
      // Storage full or blocked: the phone is timed again next time.
    }
  }
}
