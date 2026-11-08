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

export interface TrackerOptions {
  /** Drop the lock after not seeing the athlete for this long (ms). */
  lostAfterMs?: number;
  /**
   * How much a pose looks like the athlete (higher is more likely). With it, someone else who
   * scores clearly higher for a while takes over the lock: the partner holding the feet is
   * often the only person the model finds while the athlete lies flat, and used to keep the
   * lock for the whole attempt.
   */
  prefer?: (pose: Pose) => number;
  /** Lead on the smoothed score needed to take over. */
  preferMargin?: number;
  /** How long the lead must last (ms). */
  preferMs?: number;
}

interface Track {
  id: number;
  centre: Vec;
  box: Box;
  scale: number;
  t: number;
  /** `prefer` score, smoothed over about a second. */
  score: number | null;
  /** Since when this person has led the athlete on `prefer` by the margin. */
  aheadSince: number | null;
}

/** Above this cost a pose is someone else, not the tracked person a frame later. */
const MATCH_MAX_COST = 2.5;
/**
 * The athlete's track does not take a pose that another track explains this much better. Without
 * it, the partner kneeling at a sit-up athlete's feet is taken for the athlete whenever the model
 * misses the athlete for a frame (their hips are only a body length or so apart).
 */
const CLAIM_MARGIN = 0.5;

/**
 * Keeps hold of one athlete when the model returns several people (a partner holding the
 * feet, a second runner, a coach walking past). The first pick comes from `choose`; after
 * that the closest pose to the previous position wins. Everyone in view is followed loosely,
 * so that with `prefer` the lock can move to the real athlete when the first pick was wrong.
 */
export class PersonTracker {
  private tracks: Track[] = [];
  private lockedId: number | null = null;
  private nextId = 1;
  private readonly lostAfterMs: number;
  private readonly prefer: ((pose: Pose) => number) | null;
  private readonly margin: number;
  private readonly holdMs: number;

  constructor(
    private choose: (poses: Pose[]) => number,
    options: TrackerOptions | number = {},
  ) {
    const o = typeof options === "number" ? { lostAfterMs: options } : options;
    this.lostAfterMs = o.lostAfterMs ?? 1200;
    this.prefer = o.prefer ?? null;
    this.margin = o.preferMargin ?? 0.25;
    this.holdMs = o.preferMs ?? 700;
  }

  reset(): void {
    this.tracks = [];
    this.lockedId = null;
  }

  get locked(): boolean {
    return this.lockedId != null;
  }

  /** The person being followed. A new id means a different person (or the athlete found again after being lost). */
  get athleteId(): number | null {
    return this.lockedId;
  }

  select(poses: Pose[], tMs: number): { pose: Pose; index: number; id: number } | null {
    this.tracks = this.tracks.filter((tr) => tMs - tr.t <= this.lostAfterMs);
    if (this.lockedId != null && !this.tracks.some((tr) => tr.id === this.lockedId)) this.lockedId = null;
    if (!poses.length) return null;

    const centres = poses.map((pose) => poseCentre(pose));
    const boxes = poses.map((pose) => poseBox(pose));
    const cost = (tr: Track, i: number) => dist(centres[i], tr.centre) / Math.max(20, tr.scale) - boxIoU(boxes[i], tr.box);
    const taken = poses.map(() => false);
    const matched = new Map<number, number>();

    // The athlete first, as always: the nearest pose, unless it is too far to be the same person
    // or it plainly belongs to someone else's track.
    const locked = this.tracks.find((tr) => tr.id === this.lockedId) ?? null;
    if (locked) {
      const others = this.tracks.filter((tr) => tr !== locked);
      let best = Infinity;
      let index = -1;
      poses.forEach((_, i) => {
        const c = cost(locked, i);
        if (c >= best || c > MATCH_MAX_COST) return;
        const theirs = others.reduce((m, tr) => Math.min(m, cost(tr, i)), Infinity);
        if (theirs + CLAIM_MARGIN < c) return;
        best = c;
        index = i;
      });
      if (index >= 0) {
        matched.set(locked.id, index);
        taken[index] = true;
      }
    }
    // Everyone else, cheapest pairs first.
    const pairs: Array<[number, number, number]> = [];
    for (const tr of this.tracks) {
      if (tr === locked) continue;
      poses.forEach((_, i) => {
        if (!taken[i]) pairs.push([cost(tr, i), tr.id, i]);
      });
    }
    pairs.sort((a, b) => a[0] - b[0]);
    for (const [c, id, i] of pairs) {
      if (c > MATCH_MAX_COST || taken[i] || matched.has(id)) continue;
      matched.set(id, i);
      taken[i] = true;
    }
    for (const tr of this.tracks) {
      const i = matched.get(tr.id);
      if (i != null) this.follow(tr, poses[i], centres[i], boxes[i], tMs);
    }
    poses.forEach((pose, i) => {
      if (taken[i]) return;
      const tr: Track = { id: this.nextId++, centre: centres[i], box: boxes[i], scale: 0, t: tMs, score: null, aheadSince: null };
      this.follow(tr, pose, centres[i], boxes[i], tMs);
      this.tracks.push(tr);
      matched.set(tr.id, i);
    });

    if (this.lockedId == null) {
      const index = poses.length === 1 ? 0 : this.choose(poses);
      const id = [...matched.entries()].find(([, i]) => i === index)?.[0];
      if (id == null) return null;
      this.lockedId = id;
      for (const tr of this.tracks) tr.aheadSince = null;
    } else if (this.prefer) {
      const athlete = this.tracks.find((tr) => tr.id === this.lockedId)!;
      let challenger: Track | null = null;
      for (const tr of this.tracks) {
        if (tr.id === this.lockedId) continue;
        const ahead =
          matched.has(tr.id) && tr.score != null && athlete.score != null && tr.score > athlete.score + this.margin;
        if (!ahead) {
          tr.aheadSince = null;
          continue;
        }
        if (tr.aheadSince == null) tr.aheadSince = tMs;
        if (tMs - tr.aheadSince >= this.holdMs && (!challenger || (tr.score ?? 0) > (challenger.score ?? 0))) challenger = tr;
      }
      if (challenger) {
        this.lockedId = challenger.id;
        for (const tr of this.tracks) tr.aheadSince = null;
      }
    }
    const index = matched.get(this.lockedId);
    return index == null ? null : { pose: poses[index], index, id: this.lockedId };
  }

  private follow(tr: Track, pose: Pose, centre: Vec, box: Box, tMs: number): void {
    const dt = Math.max(0, tMs - tr.t);
    tr.centre = centre;
    tr.box = box;
    tr.scale = bodyScale(pose);
    if (this.prefer) {
      const s = this.prefer(pose);
      if (Number.isFinite(s)) tr.score = tr.score == null ? s : tr.score + (s - tr.score) * (1 - Math.exp(-dt / 1000));
    }
    tr.t = tMs;
  }
}
