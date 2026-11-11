"use client";

import { getPoseEngine, releasePoseEngine, type Delegate, type PoseEngine, type PoseEngineOptions } from "../../lib/vision/runtime";
import {
  DelegateProbe,
  otherDelegate,
  recallDelegate,
  rememberDelegate,
  type KeyValueStore,
  type ProbeStep,
} from "../../lib/vision/speed";

/** Detections in a row that throw before the engine is replaced by the other delegate. */
export const FAILS_TO_REPLACE = 3;

/** Where engines come from and go; replaced by stand-ins in scripts/check.ts. */
export interface EngineSource {
  get(options: PoseEngineOptions): Promise<PoseEngine>;
  release(engine: PoseEngine): void;
  /** Where the timed answer is kept. Default: the app's local storage. */
  store?: KeyValueStore | null;
}

const APP_ENGINES: EngineSource = { get: getPoseEngine, release: releasePoseEngine };

export interface LiveEngineHooks {
  /** The engine the frame loop should use from now on. */
  onEngine(engine: PoseEngine): void;
  /** The phone is timed: other engines (full model, zoom) should move to this delegate. */
  onDecided(delegate: Delegate): void;
  /** Neither delegate works on this phone. */
  onFailed(): void;
}

/**
 * The live pose model, on whichever MediaPipe delegate is faster on this phone.
 *
 * With nothing remembered for this phone and WebView version, it times the first delegate on live
 * frames between attempts, loads the other one if the first is slow, times that too, keeps the
 * faster and remembers it (lib/vision/speed.ts). An engine that keeps throwing, for example after
 * the GPU context is lost when a low-memory phone puts the app in the background, is replaced by
 * the other delegate. Engines are swapped only between attempts, unless the running one is broken.
 *
 * Every live engine is made for one delegate only (no silent fallback), so its cache entry means
 * the same thing on the next test.
 */
export class LiveEngine {
  engine: PoseEngine | null = null;
  private readonly made: Partial<Record<Delegate, PoseEngine>> = {};
  private readonly broken = new Set<Delegate>();
  private probe: DelegateProbe | null = null;
  private chosen: Delegate | null;
  private waiting: PoseEngine | null = null;
  private loading: Delegate | null = null;
  private fails = 0;
  private closed = false;

  private readonly ua: string;
  private readonly source: EngineSource;

  constructor(
    private readonly options: (delegate: Delegate) => PoseEngineOptions,
    private readonly guess: Delegate,
    private readonly hooks: LiveEngineHooks,
    extra: { ua?: string; source?: EngineSource } = {},
  ) {
    this.ua = extra.ua ?? (typeof navigator === "undefined" ? "" : navigator.userAgent);
    this.source = extra.source ?? APP_ENGINES;
    this.chosen = recallDelegate(this.ua, this.storeOrDefault());
  }

  private storeOrDefault(): KeyValueStore | null | undefined {
    // undefined: recallDelegate/rememberDelegate use the app's local storage.
    return this.source.store;
  }

  /** The delegate the other engines should be made with now. */
  get delegate(): Delegate {
    return this.chosen ?? this.engine?.delegate ?? this.guess;
  }

  /** True while this phone is still being timed. */
  get timing(): boolean {
    return this.probe != null;
  }

  async start(): Promise<PoseEngine> {
    const first = this.chosen ?? this.guess;
    let engine: PoseEngine;
    try {
      engine = await this.make(first);
    } catch {
      this.broken.add(first);
      engine = await this.make(otherDelegate(first));
    }
    if (this.closed) return engine;
    this.use(engine);
    // Nothing remembered, or the remembered delegate no longer loads: time this phone.
    if (this.chosen !== engine.delegate) {
      this.chosen = null;
      this.probe = new DelegateProbe(engine.delegate);
    }
    return engine;
  }

  /**
   * One live detection that worked: its time including the frame copy, and how many people it
   * found. `busy`: an attempt is on, so nothing is swapped and nothing is timed.
   */
  report(ms: number, people: number, busy: boolean): void {
    this.fails = 0;
    if (!busy) this.swapIn();
    if (!this.probe || busy || !this.engine) return;
    this.act(this.probe.record(this.engine.delegate, ms, people));
  }

  /** One live detection threw. */
  failed(): void {
    if (!this.engine) return;
    this.fails += 1;
    if (this.fails < FAILS_TO_REPLACE) return;
    this.fails = 0;
    const bad = this.engine;
    this.broken.add(bad.delegate);
    this.engine = null;
    delete this.made[bad.delegate];
    this.source.release(bad);
    if (this.probe) {
      this.act(this.probe.unavailable(bad.delegate));
      return;
    }
    // Remembered or timed earlier: the other delegate for the rest of this session.
    this.chosen = otherDelegate(bad.delegate);
    this.hooks.onDecided(this.chosen);
    this.load(this.chosen);
  }

  close(): void {
    this.closed = true;
    this.probe = null;
    // The chosen engine (or the one in use) stays cached for the next test; the spare is freed.
    const keep = this.keeper();
    for (const delegate of ["GPU", "CPU"] as const) {
      const engine = this.made[delegate];
      if (engine && delegate !== keep) {
        delete this.made[delegate];
        this.source.release(engine);
      }
    }
    this.waiting = null;
  }

  private keeper(): Delegate | null {
    return this.chosen ?? this.engine?.delegate ?? null;
  }

  private make(delegate: Delegate): Promise<PoseEngine> {
    return this.source.get({ ...this.options(delegate), delegate, strict: true });
  }

  private act(step: ProbeStep): void {
    if (step.kind === "measure") return;
    if (step.kind === "switch") {
      this.load(step.to);
      return;
    }
    this.probe = null;
    this.chosen = step.delegate;
    if (step.remember) rememberDelegate(this.ua, step.delegate, step.ms, this.storeOrDefault());
    this.hooks.onDecided(step.delegate);
    if (this.engine?.delegate === step.delegate) this.dropOther(step.delegate);
    else this.load(step.delegate);
  }

  /** Gets the engine for `delegate` (made earlier, or made now) and swaps it in at the next chance. */
  private load(delegate: Delegate): void {
    if (this.broken.has(delegate)) {
      this.noEngine(delegate);
      return;
    }
    const ready = this.made[delegate];
    if (ready) {
      this.offer(ready);
      return;
    }
    if (this.loading === delegate) return;
    this.loading = delegate;
    this.make(delegate)
      .then((engine) => {
        if (this.loading === delegate) this.loading = null;
        if (this.closed) {
          if (delegate !== this.keeper()) this.source.release(engine);
          return;
        }
        this.made[delegate] = engine;
        this.offer(engine);
      })
      .catch(() => {
        if (this.loading === delegate) this.loading = null;
        if (this.closed) return;
        this.broken.add(delegate);
        this.noEngine(delegate);
      });
  }

  private noEngine(delegate: Delegate): void {
    if (this.probe) {
      this.act(this.probe.unavailable(delegate));
      return;
    }
    if (!this.engine) this.hooks.onFailed();
  }

  /** Swaps at once when nothing is running (the old engine broke), else between attempts. */
  private offer(engine: PoseEngine): void {
    if (engine === this.engine) return;
    if (!this.engine) {
      this.use(engine);
      return;
    }
    this.waiting = engine;
  }

  private swapIn(): void {
    const next = this.waiting;
    this.waiting = null;
    if (next && next !== this.engine) this.use(next);
  }

  private use(engine: PoseEngine): void {
    this.engine = engine;
    this.made[engine.delegate] = engine;
    this.hooks.onEngine(engine);
    if (this.chosen === engine.delegate) this.dropOther(engine.delegate);
  }

  /** Frees the slower delegate's engine once the answer is in use. */
  private dropOther(keep: Delegate): void {
    const spare = otherDelegate(keep);
    const engine = this.made[spare];
    if (!engine || engine === this.engine) return;
    delete this.made[spare];
    if (this.waiting === engine) this.waiting = null;
    this.source.release(engine);
  }
}
