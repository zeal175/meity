import type { Sex, TestCode } from "../types";
import type { Pose } from "../vision/types";
import { chooseLargest } from "../vision/pipeline";
import { createBroadJump } from "./bjump";
import type { Calibration, CalibrationStep } from "./calibration";
import { createHeight } from "./height";
import { createMedicineBall } from "./medball";
import { createShuttle } from "./shuttle";
import { createSitReach } from "./sitreach";
import { chooseLyingPerson, createSitUps, lyingScore } from "./situps";
import { createSprint } from "./sprint";
import type { Analyzer } from "./types";
import { createVerticalJump } from "./vjump";

export type Diagram = "situp" | "reach" | "vjump" | "bjump" | "throw" | "sprint" | "shuttle" | "height";

export interface PlanContext {
  calibration: Calibration;
  athlete: { heightCm: number | null; sex: Sex; dob: string };
  windowMs: number | null;
  /** Ball mass for the throw; sets the ball size the tracker looks for. */
  ballKg: number | null;
}

export interface CapturePlan {
  code: TestCode;
  orientation: "portrait" | "landscape";
  /** Where to put the phone, in one line. */
  placement: string;
  setup: string[];
  diagram: Diagram;
  calibration: CalibrationStep[];
  /** countdown: 3-2-1-GO starts the attempt. armed: the analyzer waits for the athlete to move. */
  start: "countdown" | "armed";
  /** The phone says Ready, then Go, once the athlete is set (the handbook's start command). The clock still starts at the first movement. */
  cue?: "ready-go";
  /** null: no pose model at all (the runner is too small at sprint distances; motion only). */
  pose: {
    numPoses: number;
    choose: (poses: Pose[]) => number;
    /** Athlete-likeness per pose; lets the tracker move off a wrong first pick (see PersonTracker). */
    prefer?: (pose: Pose) => number;
    minCutoff?: number;
    beta?: number;
  } | null;
  motion: boolean;
  /** Phone must be level (height, vertical jump). */
  level: boolean;
  /** Requested capture rate. Jumps and sprints benefit from 60 fps where the phone allows. */
  fps: number;
  /**
   * Long side (px) to ask the camera for after it opens. Height reads the head against the wall
   * marks: 1280 px halves the size of a pixel on the wall (about 0.3 cm at 2.5 m, 0.55 cm at 640).
   */
  cameraLongSide?: number;
  /** Safety stop for armed tests that never see the action. */
  maxMs: number;
  /** Loads the full model + person mask during setup for still-frame reads (height, reach, landing). */
  precise?: boolean;
  /**
   * Most of the time precise looks may take, so live tracking keeps the rest. Default a third.
   * Height's reading is the precise look itself, so it gets half: a slow phone collects its
   * readings sooner, each read the same way.
   */
  preciseShare?: number;
  /** Frames of history kept at low resolution so the decisive frame can be shown as evidence. */
  keyFrames?: number;
  /** Minimum time between kept frames: longer for tests whose decisive moment is seconds before the end. */
  keyFrameGapMs?: number;
  make(ctx: PlanContext): Analyzer;
}

const PLANS: Partial<Record<TestCode, CapturePlan>> = {
  height: {
    code: "height",
    orientation: "portrait",
    placement: "Phone level at about head height, 2–3 m from the wall, portrait.",
    setup: [
      "Put two tape marks on the wall at known heights, for example 100 cm and 200 cm, beside where the athlete stands.",
      "Phone on a stand or propped up, level at about head height, 2–3 m from the wall and square to it.",
      "Tap the two marks and correct their readings if needed.",
      "Barefoot, heels, buttocks and upper back on the wall, feet together, arms by the sides, palms facing the thighs, looking straight ahead.",
      "Press start. The athlete stretches up without raising the heels, holds a full breath and stays still for a few seconds.",
    ],
    diagram: "height",
    calibration: [
      { id: "low", kind: "mark", prompt: "Tap the lower wall mark", tag: "Low", value: 100, editable: true },
      { id: "high", kind: "mark", prompt: "Tap the upper wall mark", tag: "High", value: 200, editable: true },
    ],
    start: "armed",
    pose: { numPoses: 1, choose: chooseLargest, minCutoff: 1.0, beta: 0.4 },
    motion: false,
    level: true,
    fps: 30,
    cameraLongSide: 1280,
    maxMs: 22_000,
    precise: true,
    preciseShare: 0.5,
    keyFrames: 20,
    keyFrameGapMs: 700,
    make: (ctx) => createHeight({ calibration: ctx.calibration }),
  },
  "sit-reach": {
    code: "sit-reach",
    orientation: "landscape",
    placement: "Side-on about 2 m away and 1 m up, tilted down so the tape between the legs shows, landscape.",
    setup: [
      "Fix the tape flat between the legs with the 23 cm mark on the heel line, 0 cm towards the athlete.",
      "Phone side-on about 1 m up and 2 m away, tilted down so the tape between the legs is visible past the near leg.",
      "Tap two readings on the tape, for example 10 cm and 40 cm, and correct them if needed.",
      "Athlete sits in a V, heels on the 23 cm line, knees flat, palms down. Press start, reach slowly and hold the furthest point for 2 seconds.",
    ],
    diagram: "reach",
    calibration: [
      { id: "a", kind: "mark", prompt: "Tap a reading on the tape near the athlete", tag: "A", value: 10, editable: true },
      { id: "b", kind: "mark", prompt: "Tap a reading on the tape towards the feet", tag: "B", value: 40, editable: true },
    ],
    start: "armed",
    pose: { numPoses: 1, choose: chooseLargest, minCutoff: 1.2, beta: 0.5 },
    motion: false,
    level: false,
    fps: 30,
    maxMs: 30_000,
    precise: true,
    // The 2 s hold is timed from the live frames; half the time stays with them.
    preciseShare: 0.5,
    keyFrames: 24,
    keyFrameGapMs: 200,
    make: (ctx) => createSitReach({ calibration: ctx.calibration, heightCm: ctx.athlete.heightCm }),
  },
  "vertical-jump": {
    code: "vertical-jump",
    orientation: "portrait",
    placement: "Phone level, facing the wall from about 3 m, portrait, with room above the highest reach.",
    setup: [
      "Put two tape marks on the wall at known heights, for example 150 cm and 250 cm, where the athlete will reach.",
      "Phone level, 2.5–3.5 m from the wall and square to it, with the feet and 50 cm above the highest reach in view.",
      "Tap the two marks and correct their readings if needed.",
      "Athlete side-on to the wall. Press start, reach up with the heels down and hold for a second, then jump from the spot.",
    ],
    diagram: "vjump",
    calibration: [
      { id: "low", kind: "mark", prompt: "Tap the lower wall mark", tag: "Low", value: 150, editable: true },
      { id: "high", kind: "mark", prompt: "Tap the upper wall mark", tag: "High", value: 250, editable: true },
    ],
    start: "armed",
    pose: { numPoses: 1, choose: chooseLargest, minCutoff: 1.4, beta: 1.2 },
    motion: false,
    level: true,
    fps: 60,
    maxMs: 30_000,
    keyFrames: 40,
    make: (ctx) => createVerticalJump({ calibration: ctx.calibration, heightCm: ctx.athlete.heightCm }),
  },
  "broad-jump": {
    code: "broad-jump",
    orientation: "landscape",
    placement: "Side-on to the landing area, 3–4 m away at knee to hip height, landscape.",
    setup: [
      "Lay the tape along the landing area from the take-off line.",
      "Phone side-on and square to the tape, 3–4 m away, with the line and about 3 m beyond it in view.",
      "Tap both ends of the take-off line, then two readings on the tape, for example 100 cm and 200 cm.",
      "Athlete stands with the toes behind the line. Press start, then jump when ready and hold the landing.",
    ],
    diagram: "bjump",
    calibration: [
      { id: "line", kind: "line", prompt: "Tap the take-off line", tag: "Line" },
      { id: "m1", kind: "mark", prompt: "Tap a reading on the tape", tag: "Tape", value: 100, editable: true },
      { id: "m2", kind: "mark", prompt: "Tap a second reading further along the tape", tag: "Tape", value: 200, editable: true },
    ],
    start: "armed",
    pose: { numPoses: 1, choose: chooseLargest, minCutoff: 1.4, beta: 1.0 },
    motion: false,
    level: false,
    fps: 60,
    maxMs: 30_000,
    precise: true,
    keyFrames: 40,
    make: (ctx) => createBroadJump({ calibration: ctx.calibration }),
  },
  "medicine-ball": {
    code: "medicine-ball",
    orientation: "landscape",
    placement: "On a stand side-on to the throwing area, far enough back to see the line and the landing, landscape.",
    setup: [
      "Lay the tape out from the throw line along the throwing direction.",
      "Phone on a stand, side-on and square to the tape, far enough back to see from the line past the longest throw.",
      "Tap both ends of the throw line, then two readings on the tape, for example 3 m and 6 m.",
      "Athlete stands with the back to the throw, heels at the line. Press start, then throw when ready.",
    ],
    diagram: "throw",
    calibration: [
      { id: "line", kind: "line", prompt: "Tap the throw line", tag: "Line" },
      { id: "m1", kind: "mark", prompt: "Tap a reading on the tape", tag: "Tape", value: 300, editable: true, unit: "m" },
      { id: "m2", kind: "mark", prompt: "Tap a second reading further along the tape", tag: "Tape", value: 600, editable: true, unit: "m" },
    ],
    start: "armed",
    pose: { numPoses: 1, choose: chooseLargest },
    motion: true,
    level: false,
    fps: 60,
    maxMs: 30_000,
    keyFrames: 30,
    make: (ctx) => createMedicineBall({ calibration: ctx.calibration, ballKg: ctx.ballKg }),
  },
  "sprint-30": {
    code: "sprint-30",
    orientation: "landscape",
    placement: "On a stand side-on to the middle of the track, far enough back to see both lines, landscape.",
    setup: [
      "Mark the start and finish lines 30 m apart, with a cone at each end of both lines.",
      "Phone on a stand, side-on to the middle of the track, about 20 m back, with both lines in view.",
      "Tap both ends of the start line, then both ends of the finish line.",
      "One runner at a time. Press start and let the runner stand still behind the line. The phone says Ready, then Go: give the start on Go.",
    ],
    diagram: "sprint",
    calibration: [
      { id: "start", kind: "line", prompt: "Tap the start line", tag: "Start" },
      { id: "finish", kind: "line", prompt: "Tap the finish line", tag: "Finish" },
    ],
    start: "armed",
    cue: "ready-go",
    pose: null,
    motion: true,
    level: false,
    fps: 60,
    maxMs: 40_000,
    keyFrames: 20,
    make: (ctx) => createSprint({ calibration: ctx.calibration }),
  },
  shuttle: {
    code: "shuttle",
    orientation: "landscape",
    placement: "On a stand side-on to the lane, about 9 m back, both lines in view, landscape.",
    setup: [
      "Mark two lines 10 m apart.",
      "Phone on a stand side-on to the middle of the lane, with both lines and some space beyond them in view.",
      "Tap both ends of the start line, then both ends of the far line.",
      "Athlete behind the start line. Press start: the run begins on GO.",
      "If two athletes run together, the camera times the one nearest the phone. Time the other with a stopwatch and enter it by hand under their own name.",
    ],
    diagram: "shuttle",
    calibration: [
      { id: "a", kind: "line", prompt: "Tap the start line", tag: "Start" },
      { id: "b", kind: "line", prompt: "Tap the far line", tag: "Far" },
    ],
    start: "countdown",
    pose: { numPoses: 2, choose: chooseLargest, minCutoff: 1.4, beta: 1.0 },
    motion: false,
    level: false,
    fps: 30,
    maxMs: 40_000,
    keyFrames: 20,
    make: (ctx) => createShuttle({ calibration: ctx.calibration }),
  },
  "sit-ups": {
    code: "sit-ups",
    orientation: "landscape",
    placement: "Side-on to the mat, 2–3 m away, phone on the floor or a low stand, landscape.",
    setup: [
      "Put the phone at mat height, side-on, so shoulders, hips, knees and elbows are all in the picture.",
      "Athlete lies back, knees bent under 90°, fingers clasped behind the neck, elbows on the mat.",
      "The partner holds the feet from the far side, not between the phone and the athlete.",
      "Press start. The window opens on GO and closes on the stop tone.",
    ],
    diagram: "situp",
    calibration: [],
    start: "countdown",
    pose: { numPoses: 2, choose: chooseLyingPerson, prefer: lyingScore, minCutoff: 2.2, beta: 0.7 },
    motion: false,
    level: false,
    fps: 30,
    maxMs: 60_000,
    make: (ctx) => createSitUps({ windowMs: ctx.windowMs ?? 45_000 }),
  },
};

export function capturePlan(code: TestCode): CapturePlan | null {
  return PLANS[code] ?? null;
}

export { chooseLargest };
