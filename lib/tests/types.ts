import type { Validity } from "../types";
import type { MotionSample } from "../vision/motion";
import type { GreyPatch, Pose, Rect, SegMask, Vec } from "../vision/types";

/** A high-precision look at one frame: full model, person mask, and the pixels. */
export interface PreciseFrame {
  pose: Pose | null;
  /** May cover only the part of the frame around the athlete (see SegMask.rect). */
  mask: SegMask | null;
  /** Full-resolution grey pixels of the rectangle the analyzer asked for (preciseGrey), or null. */
  grey: GreyPatch | null;
}

/** What every analyzer sees for each processed frame. Keypoints are in video pixels. */
export interface AnalyzerFrame {
  t: number;
  width: number;
  height: number;
  /** The tracked athlete, smoothed for stable angles. */
  athlete: Pose | null;
  /** The same athlete without smoothing, for event timing. */
  raw: Pose | null;
  /** Everyone else in view (partner, second runner). */
  others: Pose[];
  /** Who `athlete` is. A change means the tracker moved to a different person. */
  athleteId?: number | null;
  motion?: MotionSample | null;
  /** Present only on frames where the analyzer asked for it (needsPrecise). */
  precise?: PreciseFrame | null;
  /** Phone tilt from the motion sensor (degrees), when the phone has one. */
  level?: { pitch: number; roll: number } | null;
}

export type Ink = "good" | "warn" | "bad" | "info" | "guide";

/** Minimal drawing surface in video pixels, so analyzers can annotate the live view without the DOM. */
export interface Painter {
  line(a: Vec, b: Vec, ink: Ink, width?: number, dashed?: boolean): void;
  dot(c: Vec, radius: number, ink: Ink): void;
  ring(c: Vec, radius: number, ink: Ink): void;
  label(p: Vec, text: string, ink?: Ink): void;
}

export type CueTone = "good" | "warn" | "bad" | "info";

export interface Cue {
  text: string;
  tone: CueTone;
  at: number;
}

export interface Check {
  id: string;
  label: string;
  /** null when it cannot be judged yet. */
  ok: boolean | null;
}

export type AnalyzerStatus = "setup" | "running" | "done";

export interface LiveView {
  primary: string;
  unit?: string;
  /** English text with `{name}` placeholders; the screen translates it and fills captionParams. */
  caption: string;
  captionParams?: Record<string, string | number>;
  status: AnalyzerStatus;
  /** 0..1 progress gauge, e.g. how far up the athlete is. */
  gauge?: number | null;
  cue?: Cue | null;
  checks?: Check[];
  /**
   * The one thing to fix right now, in plain words, shown until it is fixed (unlike a cue, which
   * flashes). Good tone when nothing is wrong.
   */
  coach?: Coach | null;
}

export interface Coach {
  /** Stable id of the problem, for tests and to keep the message steady. */
  id: string;
  /** English text with `{name}` placeholders, translated on screen. */
  text: string;
  params?: Record<string, string | number>;
  tone: "good" | "warn" | "bad";
}

export interface TestEvent {
  /** Milliseconds from the start of the attempt. */
  t: number;
  kind: string;
  label: string;
  ok: boolean;
  value?: number | null;
}

export type QualityLabel = "high" | "medium" | "low";

export interface Outcome {
  value: number | null;
  validity: Validity;
  invalidReason: string | null;
  feedback: string;
  /** 0..100 capture-quality score. */
  confidence: number | null;
  quality: QualityLabel;
  events: TestEvent[];
  details: Record<string, number | string | boolean | null>;
  modelVersion: string;
  durationMs: number;
}

export interface Analyzer {
  /** Attempt starts (GO, or armed for first-movement tests). Uses the frame clock. */
  start(t: number): void;
  push(frame: AnalyzerFrame): void;
  view(t: number): LiveView;
  /** Events since the last call, for beeps and flashes. */
  drainEvents(): TestEvent[];
  /** True once the analyzer has everything it needs (buzzer, finish line, landing). */
  readonly finished: boolean;
  finish(t: number): Outcome;
  /** Optional live annotations (reach line, finish line crossing, elbow–knee link). */
  draw?(painter: Painter, t: number): void;
  /** Ask for a full-model + mask pass on the next frame (height, reach hold, landing). */
  needsPrecise?(t: number): boolean;
  /**
   * The rectangle of the frame whose grey pixels a precise look should include (height: around
   * the head). Absent or null: no pixels, which keeps the precise look cheap.
   */
  preciseGrey?(): Rect | null;
  /** Frame-clock time of the decisive frame (landing, peak), for the evidence still. */
  keyFrameTime?(): number | null;
  /** The athlete is set and the start can be given (tests whose clock starts at the first movement). */
  readyForGo?(): boolean;
}

export function qualityLabel(score: number | null): QualityLabel {
  if (score == null) return "low";
  if (score >= 80) return "high";
  if (score >= 60) return "medium";
  return "low";
}

export function recaptureOutcome(reason: string, modelVersion: string, durationMs: number, events: TestEvent[] = []): Outcome {
  return {
    value: null,
    validity: "recapture",
    invalidReason: reason,
    feedback: reason,
    confidence: null,
    quality: "low",
    events,
    details: {},
    modelVersion,
    durationMs,
  };
}
