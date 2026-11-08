import { dist, mid } from "../vision/geometry";
import { SIDES, type Keypoint, type Pose, type SideIndex, type SideName } from "../vision/types";

export function seen(p: Keypoint | undefined, min = 0.5): p is Keypoint {
  return !!p && p.v >= min;
}

/** Mean visibility of a set of joints on one side. */
export function sideScore(pose: Pose, side: SideName): number {
  const s = SIDES[side];
  const joints = [s.shoulder, s.elbow, s.hip, s.knee, s.ankle];
  let total = 0;
  for (const j of joints) total += pose.kp[j]?.v ?? 0;
  return total / joints.length;
}

/**
 * Picks the side facing the camera and sticks to it. In a side view the far arm and leg are
 * hidden behind the body, so measuring both sides (as the old code did) fails every frame.
 */
export class SideLock {
  private ema = { left: 0.5, right: 0.5 };
  private side: SideName | null = null;
  private frames = 0;
  private betterSince: number | null = null;

  reset(): void {
    this.ema = { left: 0.5, right: 0.5 };
    this.side = null;
    this.frames = 0;
    this.betterSince = null;
  }

  get current(): SideName | null {
    return this.side;
  }

  update(pose: Pose, t: number): SideName {
    const l = sideScore(pose, "left");
    const r = sideScore(pose, "right");
    this.ema.left += (l - this.ema.left) * 0.2;
    this.ema.right += (r - this.ema.right) * 0.2;
    this.frames += 1;
    const leader: SideName = this.ema.left >= this.ema.right ? "left" : "right";
    if (!this.side) {
      if (this.frames >= 5) this.side = leader;
      return this.side ?? leader;
    }
    if (leader !== this.side && Math.abs(this.ema.left - this.ema.right) > 0.2) {
      if (this.betterSince == null) this.betterSince = t;
      else if (t - this.betterSince > 1000) {
        this.side = leader;
        this.betterSince = null;
      }
    } else {
      this.betterSince = null;
    }
    return this.side;
  }
}

export function sideOf(pose: Pose, side: SideName): Record<keyof SideIndex, Keypoint> {
  const s = SIDES[side];
  const k = pose.kp;
  return {
    ear: k[s.ear],
    shoulder: k[s.shoulder],
    elbow: k[s.elbow],
    wrist: k[s.wrist],
    index: k[s.index],
    hip: k[s.hip],
    knee: k[s.knee],
    ankle: k[s.ankle],
    heel: k[s.heel],
    foot: k[s.foot],
  };
}

/** Shoulder-centre to hip-centre distance in pixels. */
export function torsoLength(pose: Pose): number {
  const k = pose.kp;
  return dist(mid(k[11], k[12]), mid(k[23], k[24]));
}

/** Centre of the head: the visible ears, or the nose when both ears are hidden. */
export function headCentre(pose: Pose): Keypoint {
  const k = pose.kp;
  const ears = [k[7], k[8]].filter((p) => p.v > 0.3);
  if (ears.length) {
    const x = ears.reduce((s, p) => s + p.x, 0) / ears.length;
    const y = ears.reduce((s, p) => s + p.y, 0) / ears.length;
    return { x, y, z: 0, v: Math.max(...ears.map((p) => p.v)) };
  }
  return k[0];
}
