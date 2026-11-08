import { bodyScale, PersonTracker, PoseSmoother, type TrackerOptions } from "./filters";
import type { Pose } from "./types";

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
  }

  process(poses: Pose[], t: number): TrackedFrame {
    const picked = this.tracker.select(poses, t);
    if (!picked) return { athlete: null, raw: null, others: poses, athleteId: this.tracker.athleteId };
    // Never blend two different people's joints.
    if (picked.id !== this.lastId) {
      this.smoother.reset();
      this.lastId = picked.id;
    }
    const others = poses.filter((_, i) => i !== picked.index);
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
