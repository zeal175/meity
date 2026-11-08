import { dist, mid } from "./geometry";
import type { Keypoint, Pose, Vec } from "./types";

/**
 * One Euro filter (Casiez et al. 2012): little lag on fast moves, strong smoothing when still.
 * minCutoff in Hz, beta scales the cutoff with speed (units of the signal per second).
 */
export class OneEuro {
  private x: number | null = null;
  private dx = 0;
  private t = 0;

  constructor(
    private minCutoff = 1.5,
    private beta = 0.01,
    private dCutoff = 1.0,
  ) {}

  reset(): void {
    this.x = null;
    this.dx = 0;
  }

  filter(value: number, tMs: number): number {
    if (this.x == null) {
      this.x = value;
      this.t = tMs;
      return value;
    }
    const dt = Math.max(1e-3, (tMs - this.t) / 1000);
    this.t = tMs;
    const aD = alpha(this.dCutoff, dt);
    const rawDx = (value - this.x) / dt;
    this.dx = this.dx + aD * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = alpha(cutoff, dt);
    this.x = this.x + a * (value - this.x);
    return this.x;
  }
}

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

/**
 * Smooths every keypoint of one tracked person. `beta` is per pixel-per-second, so it is
 * scaled by the person's size to behave the same near and far from the camera.
 */
export class PoseSmoother {
  private fx: OneEuro[] = [];
  private fy: OneEuro[] = [];
  private lastT = -Infinity;

  constructor(private minCutoff = 1.6, private betaPerBody = 0.6) {}

  reset(): void {
    this.fx = [];
    this.fy = [];
    this.lastT = -Infinity;
  }

  apply(pose: Pose, tMs: number, bodyPx: number): Pose {
    // A gap of more than half a second means a new track: start fresh.
    if (tMs - this.lastT > 500) this.reset();
    this.lastT = tMs;
    const beta = this.betaPerBody / Math.max(40, bodyPx);
    const kp: Keypoint[] = pose.kp.map((point, index) => {
      if (!this.fx[index]) {
        this.fx[index] = new OneEuro(this.minCutoff, beta);
        this.fy[index] = new OneEuro(this.minCutoff, beta);
      }
      return {
        x: this.fx[index].filter(point.x, tMs),
        y: this.fy[index].filter(point.y, tMs),
        z: point.z,
        v: point.v,
      };
    });
    return { kp };
  }
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Bounding box of the confidently seen keypoints (falls back to all points). */
export function poseBox(pose: Pose, minV = 0.3): Box {
  let pts = pose.kp.filter((p) => p.v >= minV);
  if (pts.length < 4) pts = pose.kp;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return { x0, y0, x1, y1 };
}

export function boxIoU(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
  const iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const inter = ix * iy;
  const ua = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - inter;
  return ua <= 0 ? 0 : inter / ua;
}

/** Hip centre, or shoulder centre when the hips are hidden. */
export function poseCentre(pose: Pose): Vec {
  const k = pose.kp;
  if (k[23] && k[24] && (k[23].v > 0.3 || k[24].v > 0.3)) return mid(k[23], k[24]);
  if (k[11] && k[12]) return mid(k[11], k[12]);
  const b = poseBox(pose);
  return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
}

/** Rough body size in pixels: shoulder-centre to hip-centre, or the box diagonal / 3. */
export function bodyScale(pose: Pose): number {
  const k = pose.kp;
  const torso = dist(mid(k[11], k[12]), mid(k[23], k[24]));
  if (Number.isFinite(torso) && torso > 4) return torso;
  const b = poseBox(pose);
  return Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 3;
}

/**
 * Keeps hold of one athlete when the model returns several people (a partner holding the
 * feet, a second runner, a coach walking past). The first pick comes from `choose`; after
 * that the closest pose to the previous position wins.
 */
export class PersonTracker {
  private last: { centre: Vec; box: Box; scale: number; t: number } | null = null;

  constructor(
    private choose: (poses: Pose[]) => number,
    private lostAfterMs = 1200,
  ) {}

  reset(): void {
    this.last = null;
  }

  get locked(): boolean {
    return this.last != null;
  }

  select(poses: Pose[], tMs: number): { pose: Pose; index: number } | null {
    if (!poses.length) {
      if (this.last && tMs - this.last.t > this.lostAfterMs) this.last = null;
      return null;
    }
    let index = -1;
    if (this.last && tMs - this.last.t <= this.lostAfterMs) {
      let best = Infinity;
      poses.forEach((pose, i) => {
        const c = poseCentre(pose);
        const d = dist(c, this.last!.centre) / Math.max(20, this.last!.scale);
        const overlap = boxIoU(poseBox(pose), this.last!.box);
        const cost = d - overlap;
        if (cost < best) {
          best = cost;
          index = i;
        }
      });
      // Too far from where the athlete was: treat as lost rather than jump to someone else.
      if (best > 2.5) index = -1;
    } else {
      index = poses.length === 1 ? 0 : this.choose(poses);
    }
    if (index < 0) {
      if (this.last && tMs - this.last.t > this.lostAfterMs) this.last = null;
      return null;
    }
    const pose = poses[index];
    this.last = { centre: poseCentre(pose), box: poseBox(pose), scale: bodyScale(pose), t: tMs };
    return { pose, index };
  }
}
