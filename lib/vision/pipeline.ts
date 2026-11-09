import { bodyScale, PersonTracker, PoseSmoother, type TrackerOptions } from "./filters";
import type { Pose, Vec } from "./types";

/**
 * MediaPipe sometimes swaps head and feet on a person lying flat (the sit-up start): for a frame
 * or a few, the "shoulders" sit on the knees and the "knees" on the shoulders. A torso cannot
 * turn this far (120°) between two frames, so such a frame is dropped rather than smoothed into
 * the real pose, which would be worse than a gap.
 */
const FLIP_DOT = -0.5;
/** A flip that lasts this long is taken as the real orientation (the earlier one was the error). */
const FLIP_ACCEPT_MS = 600;
/** Compare only against an orientation seen this recently. */
const FLIP_MEMORY_MS = 1000;

/** Unit hips → shoulders direction, or null when the torso is too short to tell. */
export function torsoAxis(pose: Pose): Vec | null {
  const k = pose.kp;
  if (!k[11] || !k[12] || !k[23] || !k[24]) return null;
  const x = (k[11].x + k[12].x - k[23].x - k[24].x) / 2;
  const y = (k[11].y + k[12].y - k[23].y - k[24].y) / 2;
  const n = Math.hypot(x, y);
  return n < 4 ? null : { x: x / n, y: y / n };
}

export interface TrackedFrame {
  athlete: Pose | null;
  raw: Pose | null;
  others: Pose[];
  /** The person being followed; a change means the tracker moved to someone else. */
  athleteId: number | null;
}

/**
 * Picks the athlete out of every detected person and smooths their keypoints. The camera
 * screen and the offline checks share this so both see the same signal.
 */
export class AthletePipeline {
  private tracker: PersonTracker;
  private smoother: PoseSmoother;
  private lastId: number | null = null;
  private axis: Vec | null = null;
  private axisT = -Infinity;
  private flippedSince: number | null = null;

  constructor(
    choose: (poses: Pose[]) => number,
    smoothing: { minCutoff?: number; beta?: number } = {},
    tracking: TrackerOptions = {},
  ) {
    this.tracker = new PersonTracker(choose, tracking);
    this.smoother = new PoseSmoother(smoothing.minCutoff ?? 1.6, smoothing.beta ?? 0.6);
  }

  reset(): void {
    this.tracker.reset();
    this.smoother.reset();
    this.lastId = null;
    this.axis = null;
    this.axisT = -Infinity;
    this.flippedSince = null;
  }

  process(poses: Pose[], t: number): TrackedFrame {
    const picked = this.tracker.select(poses, t);
    if (!picked) return { athlete: null, raw: null, others: poses, athleteId: this.tracker.athleteId };
    // Never blend two different people's joints.
    if (picked.id !== this.lastId) {
      this.smoother.reset();
      this.lastId = picked.id;
      this.axis = null;
      this.flippedSince = null;
    }
    const others = poses.filter((_, i) => i !== picked.index);
    const axis = torsoAxis(picked.pose);
    if (axis && this.axis && t - this.axisT <= FLIP_MEMORY_MS && axis.x * this.axis.x + axis.y * this.axis.y < FLIP_DOT) {
      if (this.flippedSince == null) this.flippedSince = t;
      if (t - this.flippedSince < FLIP_ACCEPT_MS) return { athlete: null, raw: null, others, athleteId: picked.id };
      this.smoother.reset();
    }
    this.flippedSince = null;
    if (axis) {
      this.axis = axis;
      this.axisT = t;
    }
    const athlete = this.smoother.apply(picked.pose, t, bodyScale(picked.pose));
    return { athlete, raw: picked.pose, others, athleteId: picked.id };
  }
}

/** Default choice: the largest person in view. */
export function chooseLargest(poses: Pose[]): number {
  let best = 0;
  let bestSize = -1;
  poses.forEach((pose, i) => {
    const size = bodyScale(pose);
    if (size > bestSize) {
      bestSize = size;
      best = i;
    }
  });
  return best;
}
