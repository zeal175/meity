import { bodyScale, PersonTracker, PoseSmoother } from "./filters";
import type { Pose } from "./types";

export interface TrackedFrame {
  athlete: Pose | null;
  raw: Pose | null;
  others: Pose[];
}

/**
 * Picks the athlete out of every detected person and smooths their keypoints. The camera
 * screen and the offline checks share this so both see the same signal.
 */
export class AthletePipeline {
  private tracker: PersonTracker;
  private smoother: PoseSmoother;

  constructor(choose: (poses: Pose[]) => number, smoothing: { minCutoff?: number; beta?: number } = {}) {
    this.tracker = new PersonTracker(choose);
    this.smoother = new PoseSmoother(smoothing.minCutoff ?? 1.6, smoothing.beta ?? 0.6);
  }

  reset(): void {
    this.tracker.reset();
    this.smoother.reset();
  }

  process(poses: Pose[], t: number): TrackedFrame {
    const picked = this.tracker.select(poses, t);
    if (!picked) return { athlete: null, raw: null, others: poses };
    const others = poses.filter((_, i) => i !== picked.index);
    const athlete = this.smoother.apply(picked.pose, t, bodyScale(picked.pose));
    return { athlete, raw: picked.pose, others };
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
