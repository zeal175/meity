import type { AgeGroup, Draft, TestCode } from "./types";

export type RecordMode = "reps" | "clock" | "tape" | "reach" | "none";

export type Point = { x: number; y: number; visibility: number; presence?: number };

export interface RepState {
  phase: "down" | "up";
  count: number;
  changedAt: number;
  reachedKnees: boolean;
  claspedAtTop: boolean;
  pushedOff: boolean;
  observedDown: number;
  observedUp: number;
}

export interface SitUpFrame {
  angle: number | null;
  wristsClasped: boolean;
  elbowsAtKnees: boolean;
  elbowsOnMat: boolean;
  pushedOff: boolean;
}

export interface ScaleMark {
  x: number;
  y: number;
  cm: number;
}

export interface ReachHoldState {
  bestCm: number | null;
  holdCm: number | null;
  holdStartedAt: number;
  accepted: boolean;
  kneesBent: boolean;
}

export interface SprintState {
  phase: "armed" | "running" | "finished";
  startedAt: number | null;
  finishedAt: number | null;
  samples: number[];
}

export interface LiveCapture {
  mode: Exclude<RecordMode, "none">;
  elapsedMs: number;
  reps: number;
  poseFrames: number;
  poseSeen: number;
  modelReady: boolean;
  windowMs: number | null;
  reachCm: number | null;
  heldMs: number;
  scaleReady: boolean;
  kneesStraight: boolean;
  finishMarked: boolean;
  movementStarted: boolean;
  handTimed: boolean;
  /** Recorded clip for on-device storage; null/omitted if MediaRecorder was unavailable. */
  videoBlob?: Blob | null;
}

const UP_ANGLE = 125;
const DOWN_ANGLE = 140;
const MIN_PHASE_MS = 300;
const MIN_CLIP_MS = 2000;
const HOLD_MS = 2000;
const HOLD_TOLERANCE_CM = 1;
const WRIST_MAX = 0.12;
const ELBOW_KNEE_MAX = 0.18;
const MOVE_THRESHOLD = 0.03;
const STILL_SAMPLES = 8;

const LEFT_SHOULDER = 11;
const RIGHT_SHOULDER = 12;
const LEFT_ELBOW = 13;
const RIGHT_ELBOW = 14;
const LEFT_WRIST = 15;
const RIGHT_WRIST = 16;
const LEFT_HIP = 23;
const RIGHT_HIP = 24;
const LEFT_KNEE = 25;
const RIGHT_KNEE = 26;
const LEFT_INDEX = 19;
const RIGHT_INDEX = 20;

const LEFT_SIDE = [LEFT_SHOULDER, LEFT_HIP, LEFT_KNEE];
const RIGHT_SIDE = [RIGHT_SHOULDER, RIGHT_HIP, RIGHT_KNEE];

export function recordMode(code: TestCode): RecordMode {
  if (code === "sit-ups") return "reps";
  // 800 m uses EnduranceTimer (coach laps or GPS), not the camera clock.
  if (code === "sprint-30" || code === "shuttle") return "clock";
  if (code === "sit-reach") return "reach";
  if (code === "vertical-jump" || code === "broad-jump" || code === "medicine-ball") return "tape";
  return "none";
}

export function recordWindowMs(code: TestCode, _group?: AgeGroup): number | null {
  if (code !== "sit-ups") return null;
  return 45_000;
}

export function initialRepState(): RepState {
  return {
    phase: "down",
    count: 0,
    changedAt: 0,
    reachedKnees: false,
    claspedAtTop: false,
    pushedOff: false,
    observedDown: 150,
    observedUp: 110,
  };
}

export function initialReachHold(): ReachHoldState {
  return { bestCm: null, holdCm: null, holdStartedAt: 0, accepted: false, kneesBent: false };
}

export function initialSprintState(): SprintState {
  return { phase: "armed", startedAt: null, finishedAt: null, samples: [] };
}

function visible(point: Point | undefined, min = 0.4): boolean {
  return (point?.visibility ?? 0) >= min && (point?.presence ?? 1) >= min;
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function sideVisibility(points: Point[], indexes: number[]): number {
  return Math.min(...indexes.map((index) => points[index]?.visibility ?? 0));
}

function angleDegrees(a: Point, b: Point, c: Point): number {
  const abx = a.x - b.x;
  const aby = a.y - b.y;
  const cbx = c.x - b.x;
  const cby = c.y - b.y;
  const magnitude = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (magnitude === 0) return 180;
  const cosine = Math.min(1, Math.max(-1, (abx * cbx + aby * cby) / magnitude));
  return (Math.acos(cosine) * 180) / Math.PI;
}

/** Hip angle of the clearer side. Smaller means the athlete is sitting up. */
export function hipAngle(points: Point[]): number | null {
  if (points.length < 27) return null;
  const left = sideVisibility(points, LEFT_SIDE);
  const right = sideVisibility(points, RIGHT_SIDE);
  const indexes = left >= right ? LEFT_SIDE : RIGHT_SIDE;
  if (Math.max(left, right) < 0.25) return null;
  return angleDegrees(points[indexes[0]], points[indexes[1]], points[indexes[2]]);
}

export function sitUpFrame(points: Point[]): SitUpFrame {
  const angle = hipAngle(points);
  const leftWrist = points[LEFT_WRIST];
  const rightWrist = points[RIGHT_WRIST];
  const leftElbow = points[LEFT_ELBOW];
  const rightElbow = points[RIGHT_ELBOW];
  const leftKnee = points[LEFT_KNEE];
  const rightKnee = points[RIGHT_KNEE];
  const leftHip = points[LEFT_HIP];
  const rightHip = points[RIGHT_HIP];
  const leftShoulder = points[LEFT_SHOULDER];
  const rightShoulder = points[RIGHT_SHOULDER];

  const wristsClasped =
    visible(leftWrist, 0.25) &&
    visible(rightWrist, 0.25) &&
    dist(leftWrist, rightWrist) <= WRIST_MAX * 1.6 &&
    (!visible(leftShoulder, 0.25) ||
      !visible(rightShoulder, 0.25) ||
      (leftWrist.y + rightWrist.y) / 2 <= (leftShoulder.y + rightShoulder.y) / 2 + 0.22);

  // A side-on view often hides one arm. One clearly tracked elbow/knee pair is
  // sufficient, rather than requiring both sides to be visible.
  const elbowsAtKnees =
    (visible(leftElbow, 0.25) && visible(leftKnee, 0.25) && dist(leftElbow, leftKnee) <= ELBOW_KNEE_MAX * 1.5) ||
    (visible(rightElbow, 0.25) && visible(rightKnee, 0.25) && dist(rightElbow, rightKnee) <= ELBOW_KNEE_MAX * 1.5);

  const hipY = ((leftHip?.y ?? 0) + (rightHip?.y ?? 0)) / 2;
  const elbowY = ((leftElbow?.y ?? 0) + (rightElbow?.y ?? 0)) / 2;
  const elbowsOnMat =
    visible(leftElbow, 0.25) &&
    visible(rightElbow, 0.25) &&
    visible(leftHip, 0.25) &&
    visible(rightHip, 0.25) &&
    elbowY >= hipY - 0.04;

  const pushedOff =
    angle != null &&
    angle < DOWN_ANGLE &&
    angle > UP_ANGLE &&
    elbowsOnMat &&
    visible(leftShoulder) &&
    visible(rightShoulder) &&
    (leftShoulder.y + rightShoulder.y) / 2 < elbowY - 0.05;

  return { angle, wristsClasped, elbowsAtKnees, elbowsOnMat, pushedOff };
}

/**
 * A repetition counts only when the athlete reached the knees with hands clasped,
 * did not push off with the elbows, and returned the elbows to the mat.
 */
export function stepSitUp(state: RepState, frame: SitUpFrame, now: number): { state: RepState; counted: boolean } {
  if (frame.angle == null) return { state, counted: false };
  const observedDown = Math.max(state.observedDown, frame.angle);
  const observedUp = Math.min(state.observedUp, frame.angle);
  const range = observedDown - observedUp;
  const upThreshold = range >= 25 ? observedUp + range * 0.42 : UP_ANGLE;
  const downThreshold = range >= 25 ? observedDown - range * 0.42 : DOWN_ANGLE;
  const waited = now - state.changedAt >= MIN_PHASE_MS;

  if (state.phase === "down" && frame.angle < upThreshold && waited) {
    return {
      state: {
        ...state,
        observedDown,
        observedUp,
        phase: "up",
        changedAt: now,
        reachedKnees: frame.elbowsAtKnees,
        claspedAtTop: frame.wristsClasped && frame.elbowsAtKnees,
        pushedOff: frame.pushedOff,
      },
      counted: false,
    };
  }

  if (state.phase === "up") {
    const reachedKnees = state.reachedKnees || frame.elbowsAtKnees;
    const claspedAtTop = state.claspedAtTop || (frame.wristsClasped && frame.elbowsAtKnees);
    const pushedOff = state.pushedOff || frame.pushedOff;
    if (frame.angle > downThreshold && waited) {
      const legal = reachedKnees && claspedAtTop && !pushedOff && frame.elbowsOnMat;
      return {
        state: {
          phase: "down",
          count: legal ? state.count + 1 : state.count,
          changedAt: now,
          reachedKnees: false,
          claspedAtTop: false,
          pushedOff: false,
          observedDown,
          observedUp,
        },
        counted: legal,
      };
    }
    return {
      state: { ...state, reachedKnees, claspedAtTop, pushedOff, observedDown, observedUp },
      counted: false,
    };
  }

  return { state, counted: false };
}

/** Project a fingertip onto the calibrated floor scale. */
export function reachCm(fingertip: Point, a: ScaleMark, b: ScaleMark): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length < 0.01) return null;
  const t = ((fingertip.x - a.x) * dx + (fingertip.y - a.y) * dy) / (length * length);
  return a.cm + t * (b.cm - a.cm);
}

export function kneesStraight(points: Point[]): boolean {
  if (points.length < 29) return false;
  const leftAnkle = points[27];
  const rightAnkle = points[28];
  const left = angleDegrees(points[LEFT_HIP], points[LEFT_KNEE], leftAnkle);
  const right = angleDegrees(points[RIGHT_HIP], points[RIGHT_KNEE], rightAnkle);
  const leftOk = !visible(points[LEFT_KNEE]) || left > 160;
  const rightOk = !visible(points[RIGHT_KNEE]) || right > 160;
  return leftOk && rightOk;
}

export function fingertip(points: Point[]): Point | null {
  const left = points[LEFT_INDEX] ?? points[LEFT_WRIST];
  const right = points[RIGHT_INDEX] ?? points[RIGHT_WRIST];
  if (visible(left) && visible(right)) {
    return {
      x: (left.x + right.x) / 2,
      y: (left.y + right.y) / 2,
      visibility: Math.min(left.visibility, right.visibility),
    };
  }
  if (visible(left)) return left;
  if (visible(right)) return right;
  return null;
}

export function stepReachHold(
  state: ReachHoldState,
  cm: number | null,
  straight: boolean,
  now: number,
): ReachHoldState {
  // A completed 2 s hold is locked. Later pose flicker must not wipe the live
  // readout while finish still sees accepted=false (empty recapture result).
  if (!straight) {
    if (state.accepted && state.bestCm != null) {
      return { ...state, kneesBent: true, holdCm: null, holdStartedAt: 0 };
    }
    return {
      bestCm: state.bestCm,
      holdCm: null,
      holdStartedAt: 0,
      accepted: false,
      kneesBent: true,
    };
  }
  if (cm == null) {
    if (state.accepted && state.bestCm != null) {
      return { ...state, kneesBent: false, holdCm: null, holdStartedAt: 0 };
    }
    return {
      bestCm: state.bestCm,
      holdCm: null,
      holdStartedAt: 0,
      accepted: false,
      kneesBent: false,
    };
  }
  if (state.holdCm == null || Math.abs(cm - state.holdCm) > HOLD_TOLERANCE_CM) {
    return {
      bestCm: state.bestCm,
      holdCm: cm,
      holdStartedAt: now,
      accepted: state.accepted,
      kneesBent: false,
    };
  }
  const held = now - state.holdStartedAt >= HOLD_MS;
  const best = state.bestCm == null ? cm : Math.max(state.bestCm, cm);
  return {
    bestCm: held || state.accepted ? best : state.bestCm,
    holdCm: state.holdCm,
    holdStartedAt: state.holdStartedAt,
    accepted: held || state.accepted,
    kneesBent: false,
  };
}

export function shoulderX(points: Point[]): number | null {
  const left = points[LEFT_SHOULDER];
  const right = points[RIGHT_SHOULDER];
  if (!visible(left) && !visible(right)) return null;
  if (visible(left) && visible(right)) return (left.x + right.x) / 2;
  return visible(left) ? left.x : right.x;
}

export function stepSprint(
  state: SprintState,
  x: number | null,
  finishX: number | null,
  now: number,
  moveThreshold = MOVE_THRESHOLD,
): SprintState {
  if (x == null) return state;
  const samples = [...state.samples, x].slice(-STILL_SAMPLES);

  if (state.phase === "armed") {
    if (state.samples.length < STILL_SAMPLES) return { ...state, samples };
    const mean = state.samples.reduce((sum, value) => sum + value, 0) / state.samples.length;
    const spread = Math.max(...state.samples) - Math.min(...state.samples);
    if (spread <= moveThreshold * 0.5 && Math.abs(x - mean) >= moveThreshold) {
      return { phase: "running", startedAt: now, finishedAt: null, samples };
    }
    return { ...state, samples };
  }

  if (state.phase === "running") {
    if (finishX != null && state.startedAt != null) {
      const start = state.samples[0] ?? x;
      const goingRight = finishX >= start;
      const crossed = goingRight ? x >= finishX : x <= finishX;
      if (crossed) {
        return { phase: "finished", startedAt: state.startedAt, finishedAt: now, samples };
      }
    }
    return { ...state, samples };
  }

  return state;
}

function recapture(reason: string, elapsedMs: number): Draft {
  return {
    value: null,
    confidence: null,
    validity: "recapture",
    method: "ai",
    invalidReason: reason,
    feedback: null,
    modelVersion: null,
    durationMs: elapsedMs,
  };
}

export function draftFromLive(live: LiveCapture): Draft {
  if (live.elapsedMs < MIN_CLIP_MS) {
    return recapture("The recording was under two seconds. Hold the camera and try again.", live.elapsedMs);
  }

  if (live.mode === "reps") {
    if (!live.modelReady) {
      return recapture(
        "The pose model did not load, so the repetitions could not be counted. Enter the count by hand.",
        live.elapsedMs,
      );
    }
    const seen = live.poseFrames === 0 ? 0 : live.poseSeen / live.poseFrames;
    if (seen < 0.4) {
      return recapture(
        "The athlete was not visible for enough of the attempt. Keep the whole body in frame.",
        live.elapsedMs,
      );
    }
    const windowSeconds = live.windowMs == null ? null : Math.round(live.windowMs / 1000);
    const finishedWindow = live.windowMs == null || live.elapsedMs + 500 >= live.windowMs;
    const noun = live.reps === 1 ? "repetition" : "repetitions";
    const feedback = finishedWindow
      ? `${live.reps} ${noun} counted${windowSeconds ? ` inside the ${windowSeconds}s window` : ""}. Only a legal return to the mat counts.`
      : `${live.reps} ${noun} counted. Recording stopped at ${(live.elapsedMs / 1000).toFixed(1)}s of the ${windowSeconds}s window.`;
    return {
      value: live.reps,
      confidence: Math.round(Math.min(92, 50 + seen * 45)),
      validity: "valid",
      method: "ai",
      invalidReason: null,
      feedback,
      modelVersion: "pose-situp-1",
      durationMs: live.elapsedMs,
    };
  }

  if (live.mode === "reach") {
    if (!live.scaleReady) {
      return recapture("Mark the 23 cm heel line and one other tape mark before recording.", live.elapsedMs);
    }
    if (!live.kneesStraight) {
      return recapture("The knees bent during the reach. Keep them flat and try again.", live.elapsedMs);
    }
    if (live.reachCm == null || live.heldMs < HOLD_MS) {
      return recapture("Hold the furthest reach for 2 seconds with the fingertips visible.", live.elapsedMs);
    }
    return {
      value: Math.round(live.reachCm),
      confidence: 80,
      validity: "valid",
      method: "ai",
      invalidReason: null,
      feedback: `Furthest held reach on the floor tape. The 23 cm mark is the heel line.`,
      modelVersion: "pose-reach-1",
      durationMs: live.elapsedMs,
    };
  }

  if (live.mode === "clock") {
    const seconds = Math.round(live.elapsedMs / 10) / 100;
    const movement = live.movementStarted
      ? "Time from the first body movement"
      : "Time from the record tap";
    const finish = live.finishMarked && !live.handTimed
      ? "to the torso at the finish line"
      : "to the stop tap";
    const note = live.handTimed
      ? " Hand timed. A difference within 0.24 s of an electronic time is acceptable."
      : "";
    return {
      value: seconds,
      confidence: live.finishMarked && live.movementStarted ? 90 : 75,
      validity: "valid",
      method: "ai",
      invalidReason: null,
      feedback: `${movement} ${finish}, to 0.01 s.${note}`,
      modelVersion: "clock-1",
      durationMs: live.elapsedMs,
    };
  }

  return {
    value: null,
    confidence: null,
    validity: "valid",
    method: "manual",
    invalidReason: null,
    feedback: `Filmed for ${(live.elapsedMs / 1000).toFixed(1)}s on this device. Enter the tape reading.`,
    modelVersion: null,
    durationMs: live.elapsedMs,
  };
}

export function formatClock(ms: number, decimals = 2): string {
  const total = Math.max(0, ms) / 1000;
  if (total < 60) return total.toFixed(decimals);
  const minutes = Math.floor(total / 60);
  const seconds = (total - minutes * 60).toFixed(decimals).padStart(3 + decimals, "0");
  return `${minutes}:${seconds}`;
}
