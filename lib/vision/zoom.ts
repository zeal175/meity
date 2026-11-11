import { bodyScale, boxIoU, poseBox, poseCentre, type Box } from "./filters";
import { dist } from "./geometry";
import type { PoseEngine } from "./runtime";
import type { Pose, Vec } from "./types";

/**
 * A closer look for an athlete the full-frame detector misses.
 *
 * MediaPipe finds people with a 224 px detector that sees the whole frame, and that detector
 * keys on the face. A small athlete lying side-on with an arm across the face (the sit-up start)
 * is often missed, while the partner holding the feet is found. When the test prefers a kind of
 * pose (lying, for sit-ups) and nobody like that is in view, this looks at one square crop of the
 * frame at a time with an IMAGE engine. Once it finds the athlete, it follows them with a VIDEO
 * engine on a fixed square around them (moved only when they drift towards its edge) and hands
 * that pose to the tracker with the full-frame ones.
 */

export interface Square {
  x: number;
  y: number;
  s: number;
}

/** Draws a square of the frame at side × side pixels and returns an image an engine can read. */
export type Cropper = (source: CanvasImageSource, square: Square, side: number) => TexImageSource;

export interface ZoomEngines {
  /** IMAGE mode: looks at one crop at a time while nobody preferred is in view. */
  search: PoseEngine;
  /** VIDEO mode, its own instance: follows the athlete inside a fixed crop. */
  follow: PoseEngine;
}

export interface ZoomOptions {
  /** A person whose `prefer` score is at least this is who we are looking for. Default 0.6. */
  want?: number;
  /** Look at one crop at most this often. Default 400 ms. */
  searchEveryMs?: number;
  /**
   * Search only after the full frame has shown nobody preferred for this long. Someone whose hips
   * are where a preferred person's were (an athlete at the top of a sit-up) still counts.
   * Default 600 ms.
   */
  graceMs?: number;
  /** Stop following after this long without the athlete in the crop. Default 1000 ms. */
  lostAfterMs?: number;
  /** Stop following someone who has not looked preferred (lain down) for this long. Default 8000 ms. */
  staleAfterMs?: number;
  /** Pixel size the crop is drawn at. The models work at 224–256 px, so more buys nothing. */
  side?: number;
}

function canvasCropper(): Cropper {
  let canvas: HTMLCanvasElement | null = null;
  return (source, square, side) => {
    if (!canvas) canvas = document.createElement("canvas");
    if (canvas.width !== side || canvas.height !== side) {
      canvas.width = side;
      canvas.height = side;
    }
    canvas.getContext("2d")?.drawImage(source, square.x, square.y, square.s, square.s, 0, 0, side, side);
    return canvas;
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Overlapping squares that together cover the frame, each as large as the short side allows. */
export function searchSquares(width: number, height: number): Square[] {
  const short = Math.min(width, height);
  const long = Math.max(width, height);
  const s = Math.round(Math.min(short, long * 0.75));
  const spread = (range: number) => (range <= 0 ? [0] : range < s * 0.5 ? [0, range] : [0, range / 2, range]);
  const out: Square[] = [];
  for (const y of spread(height - s)) for (const x of spread(width - s)) out.push({ x: Math.round(x), y: Math.round(y), s });
  return out;
}

/** A square around a person with room to sit up or move, kept inside the frame. */
export function squareAround(box: Box, width: number, height: number, pad = 1.6): Square {
  const limit = Math.min(width, height);
  const size = Math.max(box.x1 - box.x0, box.y1 - box.y0);
  const s = Math.round(Math.min(limit, Math.max(limit * 0.4, size * pad)));
  const cx = (box.x0 + box.x1) / 2;
  const cy = (box.y0 + box.y1) / 2;
  return { x: Math.round(clamp(cx - s / 2, 0, width - s)), y: Math.round(clamp(cy - s / 2, 0, height - s)), s };
}

/** A crop for the native plugin to run (lib/vision/nativePose.ts). */
export interface ZoomAsk {
  square: Square;
  /** True: the VIDEO follower, on every frame until the next ask. False: one IMAGE search. */
  follow: boolean;
}

/** A crop the native plugin ran on a frame, poses already in frame pixels. */
export interface ZoomLook extends ZoomAsk {
  poses: Pose[];
}

export class ZoomAssist {
  private crop: Square | null = null;
  /**
   * The followed athlete: hip centre (it barely moves during a sit-up), torso length, box now and
   * box when last lying (the larger extent the crop must hold).
   */
  private target: { c: Vec; r: number; box: Box; lyingBox: Box; preferredAt: number } | null = null;
  private seenAt = -Infinity;
  private lastSearch = -Infinity;
  private lastPreferred = -Infinity;
  /** Hips and torso length of the last preferred person seen, and when. */
  private anchor: { c: Vec; r: number; t: number } | null = null;
  private turn = 0;
  private readonly want: number;
  private readonly searchEveryMs: number;
  private readonly graceMs: number;
  private readonly lostAfterMs: number;
  private readonly staleAfterMs: number;
  private readonly side: number;
  /** Milliseconds of extra inference in the last step. */
  lastMs = 0;

  constructor(
    private readonly prefer: (pose: Pose) => number,
    options: ZoomOptions = {},
    private readonly cropper: Cropper = canvasCropper(),
  ) {
    this.want = options.want ?? 0.6;
    this.searchEveryMs = options.searchEveryMs ?? 400;
    this.graceMs = options.graceMs ?? 600;
    this.lostAfterMs = options.lostAfterMs ?? 1000;
    this.staleAfterMs = options.staleAfterMs ?? 8000;
    this.side = options.side ?? 384;
  }

  /** True while an athlete found in a crop is being followed. */
  get following(): boolean {
    return this.crop != null;
  }

  /** The square being followed, for drawing while debugging. */
  get region(): Square | null {
    return this.crop;
  }

  reset(): void {
    this.crop = null;
    this.target = null;
    this.seenAt = -Infinity;
    this.lastSearch = -Infinity;
    this.lastPreferred = -Infinity;
    this.anchor = null;
    this.turn = 0;
    this.lastMs = 0;
  }

  // The native path (lib/vision/nativePose.ts) runs the crops in the plugin, on the same frame as
  // the full-frame model. Per frame, in this order, it does what `step` does in one call:
  // observe (the full-frame poses) → apply (the crop that ran on this frame, if any) → plan (the
  // crop for the next frame). The search decision lands one frame later than on the WebView path;
  // the pixels each model sees are the same.

  /** The full-frame poses of this frame (they say whether anyone preferred is in view). */
  observe(width: number, height: number, t: number, poses: Pose[]): void {
    this.note(poses, width, height, t);
  }

  /**
   * Folds the crop the plugin ran on this frame into the full-frame poses. A follow look that
   * arrives after following stopped, or a search look while following, is ignored.
   */
  apply(look: ZoomLook, width: number, height: number, t: number, poses: Pose[]): Pose[] {
    const cropPoses = look.poses;
    let found: Pose | null = null;
    if (look.follow && this.crop && this.target) {
      found = this.match(cropPoses, this.target);
      if (found) {
        this.seenAt = t;
        const preferred = this.prefer(found) >= this.want;
        const box = poseBox(found);
        this.target = {
          c: poseCentre(found),
          r: preferred ? bodyScale(found) : this.target.r,
          box,
          lyingBox: preferred ? box : this.target.lyingBox,
          preferredAt: preferred ? t : this.target.preferredAt,
        };
        if (preferred) this.remember(found, t);
        this.recentre(width, height);
      }
    } else if (!look.follow && !this.crop) {
      let best = -Infinity;
      for (const pose of cropPoses) {
        if (!this.usable(pose, width, height)) continue;
        const score = this.prefer(pose);
        if (score >= this.want && score > best) {
          best = score;
          found = pose;
        }
      }
      if (found) {
        // Follow inside the square that found them; it moves only if they drift or outgrow it.
        const box = poseBox(found);
        this.target = { c: poseCentre(found), r: bodyScale(found), box, lyingBox: box, preferredAt: t };
        this.seenAt = t;
        this.crop = { ...look.square };
        this.remember(found, t);
        this.recentre(width, height);
      }
    }
    return this.merge(found, poses);
  }

  /** The crop for the next frame: the followed square, a search square when one is due, or null. */
  plan(width: number, height: number, t: number): ZoomAsk | null {
    if (this.crop && this.target && (t - this.seenAt > this.lostAfterMs || t - this.target.preferredAt > this.staleAfterMs)) {
      this.crop = null;
      this.target = null;
    }
    if (this.crop) return { square: { ...this.crop }, follow: true };
    if (t - this.lastPreferred >= this.graceMs && t - this.lastSearch >= this.searchEveryMs) {
      this.lastSearch = t;
      const squares = searchSquares(width, height);
      return { square: squares[this.turn++ % squares.length], follow: false };
    }
    return null;
  }

  /**
   * This frame's poses for the tracker: the full-frame ones plus the athlete found or followed in
   * a crop. A full-frame pose of the same person is dropped in favour of the closer look.
   * Runs at most one extra inference.
   */
  step(source: CanvasImageSource, width: number, height: number, t: number, poses: Pose[], engines: ZoomEngines): Pose[] {
    this.lastMs = 0;
    this.note(poses, width, height, t);

    let found: Pose | null = null;
    if (this.crop && this.target) {
      found = this.match(this.look(engines.follow, source, this.crop, t), this.target);
      if (found) {
        this.seenAt = t;
        const preferred = this.prefer(found) >= this.want;
        const box = poseBox(found);
        this.target = {
          c: poseCentre(found),
          r: preferred ? bodyScale(found) : this.target.r,
          box,
          lyingBox: preferred ? box : this.target.lyingBox,
          preferredAt: preferred ? t : this.target.preferredAt,
        };
        if (preferred) this.remember(found, t);
        this.recentre(width, height);
      }
      if (t - this.seenAt > this.lostAfterMs || t - this.target.preferredAt > this.staleAfterMs) {
        this.crop = null;
        this.target = null;
      }
    } else if (t - this.lastPreferred >= this.graceMs && t - this.lastSearch >= this.searchEveryMs) {
      this.lastSearch = t;
      const squares = searchSquares(width, height);
      const square = squares[this.turn++ % squares.length];
      let best = -Infinity;
      for (const p of this.look(engines.search, source, square)) {
        if (!this.usable(p, width, height)) continue;
        const score = this.prefer(p);
        if (score >= this.want && score > best) {
          best = score;
          found = p;
        }
      }
      if (found) {
        // Follow inside the square that found them; it moves only if they drift or outgrow it.
        const box = poseBox(found);
        this.target = { c: poseCentre(found), r: bodyScale(found), box, lyingBox: box, preferredAt: t };
        this.seenAt = t;
        this.crop = square;
        this.remember(found, t);
        this.recentre(width, height);
      }
    }
    return this.merge(found, poses);
  }

  private note(poses: Pose[], width: number, height: number, t: number): void {
    for (const p of poses) {
      if (!this.usable(p, width, height)) continue;
      if (this.prefer(p) >= this.want) {
        this.lastPreferred = t;
        this.remember(p, t);
      } else if (this.atAnchor(p, t)) {
        this.lastPreferred = t;
      }
    }
  }

  private merge(found: Pose | null, poses: Pose[]): Pose[] {
    if (!found) return poses;
    const box = poseBox(found);
    const c = poseCentre(found);
    const r = this.target?.r ?? bodyScale(found);
    return [...poses.filter((p) => boxIoU(poseBox(p), box) < 0.4 && dist(poseCentre(p), c) > r * 0.6), found];
  }

  private look(engine: PoseEngine, source: CanvasImageSource, square: Square, t?: number): Pose[] {
    const image = this.cropper(source, square, this.side);
    const result = t == null ? engine.detect(image, this.side, this.side) : engine.detect(image, this.side, this.side, t);
    this.lastMs += result.inferenceMs;
    const k = square.s / this.side;
    return result.poses.map((pose) => ({
      kp: pose.kp.map((q) => ({ x: square.x + q.x * k, y: square.y + q.y * k, z: q.z * k, v: q.v })),
    }));
  }

  /**
   * The followed athlete among the crop's poses: hips where theirs just were. Boxes are no use
   * here: the partner holding the feet overlaps the athlete's box, while their hips are a leg's
   * length apart.
   */
  private match(poses: Pose[], target: { c: Vec; r: number }): Pose | null {
    let best: Pose | null = null;
    let bestD = target.r * 0.6;
    for (const pose of poses) {
      const d = dist(poseCentre(pose), target.c);
      if (d <= bestD) {
        bestD = d;
        best = pose;
      }
    }
    return best;
  }

  /**
   * Moves the crop only when the athlete's hips drift off-centre or their lying length no longer
   * fits; every move makes the VIDEO engine find them again. It never shrinks: sitting up makes
   * the body compact for a moment, and the crop must still hold them lying back.
   */
  private recentre(width: number, height: number): void {
    const c = this.crop;
    const tg = this.target;
    if (!c || !tg) return;
    const all: Box = {
      x0: Math.min(tg.box.x0, tg.lyingBox.x0),
      y0: Math.min(tg.box.y0, tg.lyingBox.y0),
      x1: Math.max(tg.box.x1, tg.lyingBox.x1),
      y1: Math.max(tg.box.y1, tg.lyingBox.y1),
    };
    const size = Math.max(all.x1 - all.x0, all.y1 - all.y0);
    const off = Math.abs(tg.c.x - (c.x + c.s / 2)) > c.s * 0.3 || Math.abs(tg.c.y - (c.y + c.s / 2)) > c.s * 0.3;
    if (!off && size <= c.s * 0.85) return;
    const next = squareAround(all, width, height);
    if (next.s < c.s) {
      const s = Math.min(c.s, Math.min(width, height));
      const cx = (all.x0 + all.x1) / 2;
      const cy = (all.y0 + all.y1) / 2;
      next.s = s;
      next.x = Math.round(Math.min(width - s, Math.max(0, cx - s / 2)));
      next.y = Math.round(Math.min(height - s, Math.max(0, cy - s / 2)));
    }
    if (Math.abs(next.x - c.x) + Math.abs(next.y - c.y) > c.s * 0.05 || Math.abs(next.s - c.s) > c.s * 0.1) this.crop = next;
  }

  private remember(pose: Pose, t: number): void {
    this.anchor = { c: poseCentre(pose), r: bodyScale(pose), t };
  }

  /** Same hips as the last preferred person, seen within a few seconds: them, now sitting up. */
  private atAnchor(pose: Pose, t: number): boolean {
    const a = this.anchor;
    return !!a && t - a.t <= 5000 && dist(poseCentre(pose), a.c) <= a.r * 0.6;
  }

  /** Enough of a body to trust: shoulders and hips seen, torso not a speck. */
  private usable(pose: Pose, width: number, height: number): boolean {
    const k = pose.kp;
    const seen = (a: number, b: number) => Math.max(k[a]?.v ?? 0, k[b]?.v ?? 0) >= 0.5;
    if (!seen(11, 12) || !seen(23, 24)) return false;
    const sx = (k[11].x + k[12].x) / 2 - (k[23].x + k[24].x) / 2;
    const sy = (k[11].y + k[12].y) / 2 - (k[23].y + k[24].y) / 2;
    return Math.hypot(sx, sy) >= Math.min(width, height) * 0.04;
  }
}
