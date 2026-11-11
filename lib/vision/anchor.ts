import type { Vec } from "./types";

/**
 * Keeps tapped marks on the thing they were tapped on while the phone moves.
 *
 * The sensors say how the phone turned, and a turn moves a point by K R K⁻¹ whatever its depth. They
 * cannot say how far the phone slid, and the lens model is only approximate. The picture can: a small
 * crop kept at each tap is searched for near the predicted spot. So the sensors predict and the
 * picture confirms. A mark with no detail of its own (the middle of a plain tape) can only be predicted.
 *
 * Everything here is arithmetic on plain arrays, so it can be tested without a phone
 * (scripts/check-anchor.ts). Reading the sensors and the camera is left to the capture screen.
 */

/** Tuning. Pixel values are in work pixels (see GreyFrame) unless a name says video. */
export const ANCHOR = {
  /** Long side of the grey picture the matching runs on: one size of everything for every camera mode. */
  workLongSide: 640,
  /** Side of the crop kept at a tap. */
  patchSize: 41,
  /** Least corner strength for a crop to be findable again (Shi–Tomasi, grey levels squared). */
  minTexture: 18,
  /** Least normalized correlation for a match. */
  minScore: 0.8,
  /** How far the best match must beat the best match elsewhere: a tape line matches anywhere along itself. */
  minMargin: 0.1,
  /** The same test on the crop in its own picture, where the best match is exactly 1. */
  minSelfMargin: 0.12,
  /** Search radius around the sensors' prediction. */
  relockRadius: 18,
  /** Search radius with no prediction (no sensors, or saved marks from an earlier session). */
  wideRadius: 32,
  /** Search radius while the phone should be still. */
  guardRadius: 14,
  /**
   * A crop not found this close to the frame's edge may be just outside it, so the miss does not
   * count. A mark turned out of reach of the search follows the sensors until it comes back.
   */
  edgeSpare: 4,
  /** Misses in a row, with the phone known to have moved, before a mark is called lost. */
  lostMisses: 3,
  /** Movement that counts as "the phone moved" for a lost mark. */
  lostShift: 8,
  /** A background point missed this many times in a row is on something that moves, and is dropped. */
  sceneDropMisses: 8,
  /** Background points kept to tell whether the phone moved. */
  scenePoints: 6,
  /** The marks agree on a shift of at least this: the phone moved. */
  movedPx: 2,
  /** The marks agree on a shift of at most this: the phone has not moved. */
  stillPx: 1,
  /** No sensor change above this over settleMs: the phone has come to rest. */
  settleDeg: 0.3,
  settleMs: 400,
  /** Stricter limit for the "Phone steady" chip, and how still the phone must be for Start. */
  steadyDeg: 0.2,
  /** The phone must turn this far from where the attempt was armed, for this long, to stop it. */
  guardDeg: 0.4,
  guardHoldMs: 250,
  /** Picture checks during an attempt, and re-locks on the setup screens. */
  guardEveryMs: 500,
  relockEveryMs: 600,
  /** Marks are rewritten only when they have moved by more than this many video pixels. */
  commitVideoPx: 0.5,
  /** How long the start waits for the phone to come to rest after the tap on the button. */
  settleWaitMs: 2000,
} as const;

// ---------- rotations ----------

/** x, y, z, w. Rotates device coordinates into a fixed world frame. */
export type Quat = readonly [number, number, number, number];
type V3 = readonly [number, number, number];

const RAD = Math.PI / 180;

export function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function quatConj(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

/** From a deviceorientation event: Z-X'-Y'' intrinsic angles in degrees (R = Rz(α) Rx(β) Ry(γ)). */
export function quatFromDeviceOrientation(alpha: number, beta: number, gamma: number): Quat {
  const a = (alpha * RAD) / 2;
  const b = (beta * RAD) / 2;
  const g = (gamma * RAD) / 2;
  const z: Quat = [0, 0, Math.sin(a), Math.cos(a)];
  const x: Quat = [Math.sin(b), 0, 0, Math.cos(b)];
  const y: Quat = [0, Math.sin(g), 0, Math.cos(g)];
  return quatMul(quatMul(z, x), y);
}

/** The angle between two orientations, in degrees. */
export function quatAngleDeg(a: Quat, b: Quat): number {
  const r = quatMul(quatConj(a), b);
  return (2 * Math.atan2(Math.hypot(r[0], r[1], r[2]), Math.abs(r[3]))) / RAD;
}

function rotate(q: Quat, v: V3): V3 {
  const tx = 2 * (q[1] * v[2] - q[2] * v[1]);
  const ty = 2 * (q[2] * v[0] - q[0] * v[2]);
  const tz = 2 * (q[0] * v[1] - q[1] * v[0]);
  return [
    v[0] + q[3] * tx + q[1] * tz - q[2] * ty,
    v[1] + q[3] * ty + q[2] * tx - q[0] * tz,
    v[2] + q[3] * tz + q[0] * ty - q[1] * tx,
  ];
}

// ---------- the camera ----------

export interface Lens {
  f: number;
  cx: number;
  cy: number;
}

/** A pinhole lens from the one number the app has for phone cameras: focal length per long side. */
export function lensFor(width: number, height: number, focalPerLongSide: number): Lens {
  return { f: focalPerLongSide * Math.max(width, height), cx: width / 2, cy: height / 2 };
}

/** How the phone was held: its rotation, and how far the picture is turned from the phone's top. */
export interface CameraPose {
  q: Quat;
  /** screen.orientation.angle: 0, 90, 180 or 270. */
  angle: number;
}

/**
 * Rear camera axes (x right, y down in the picture, z forward) from device axes (x right, y up,
 * z out of the screen) at this screen angle. The matrix is its own inverse, so it also goes back.
 */
function cameraAxes(angle: number, v: V3): V3 {
  const c = Math.round(Math.cos(angle * RAD));
  const s = Math.round(Math.sin(angle * RAD));
  return [c * v[0] - s * v[1], -s * v[0] - c * v[1], -v[2]];
}

/** Where a point seen at one pose is seen at another, the phone having only turned. Null: behind the camera. */
export function mapPoint(p: Vec, lens: Lens, from: CameraPose, to: CameraPose): Vec | null {
  const ray: V3 = [(p.x - lens.cx) / lens.f, (p.y - lens.cy) / lens.f, 1];
  const device = cameraAxes(from.angle, ray);
  const turned = rotate(quatMul(quatConj(to.q), from.q), device);
  const seen = cameraAxes(to.angle, turned);
  if (seen[2] < 0.05) return null;
  return { x: lens.cx + (lens.f * seen[0]) / seen[2], y: lens.cy + (lens.f * seen[1]) / seen[2] };
}

/** How a small crop around a point is stretched and turned between two poses: [a, b, c, d] of x' = ax + by, y' = cx + dy. */
export type Warp = readonly [number, number, number, number];
export const NO_WARP: Warp = [1, 0, 0, 1];

export function localWarp(p: Vec, lens: Lens, from: CameraPose | null, to: CameraPose | null): Warp {
  if (!from || !to) return NO_WARP;
  const step = 8;
  const o = mapPoint(p, lens, from, to);
  const dx = mapPoint({ x: p.x + step, y: p.y }, lens, from, to);
  const dy = mapPoint({ x: p.x, y: p.y + step }, lens, from, to);
  if (!o || !dx || !dy) return NO_WARP;
  return [(dx.x - o.x) / step, (dy.x - o.x) / step, (dx.y - o.y) / step, (dy.y - o.y) / step];
}

/**
 * The last two seconds of phone orientation, looked up by a frame's capture time. Browsers send a
 * reading only when an angle has changed (Chromium: by 0.1°), so silence means the phone is still.
 */
export class OrientationTrack {
  private samples: Array<{ t: number; q: Quat }> = [];

  push(t: number, q: Quat) {
    const s = this.samples;
    if (s.length && t < s[s.length - 1].t) return;
    s.push({ t, q });
    while (s.length > 2 && t - s[0].t > 2000) s.shift();
  }

  clear() {
    this.samples = [];
  }

  /** The orientation at a time, or null before the first reading. */
  at(t: number): Quat | null {
    const s = this.samples;
    if (!s.length) return null;
    const last = s[s.length - 1];
    if (t >= last.t) return last.q;
    if (t <= s[0].t) return s[0].q;
    let i = s.length - 1;
    while (i > 0 && s[i - 1].t > t) i--;
    const a = s[i - 1];
    const b = s[i];
    const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
    return nlerp(a.q, b.q, k);
  }

  /**
   * The most the phone has turned over the window ending at t, in degrees. The reading in effect
   * when the window began counts too: the browser sends a reading only when an angle changes by
   * 0.1° or more, and a busy page gets them late, so during a slow turn the window may hold a
   * single reading, and on its own that reading looks like a phone at rest.
   */
  restless(t: number, windowMs: number): number {
    const s = this.samples;
    if (!s.length) return Infinity;
    const end = this.at(t);
    if (!end) return Infinity;
    let most = 0;
    for (let i = s.length - 1; i >= 0; i--) {
      if (s[i].t > t) continue;
      most = Math.max(most, quatAngleDeg(end, s[i].q));
      if (t - s[i].t >= windowMs) break;
    }
    return most;
  }
}

function nlerp(a: Quat, b: Quat, k: number): Quat {
  const sign = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  const q = [0, 1, 2, 3].map((i) => a[i] + (sign * b[i] - a[i]) * k);
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

// ---------- matching the picture ----------

/** One frame of grey pixels at work size. `scale` is work pixels per video pixel. */
export interface GreyFrame {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  scale: number;
}

export interface Patch {
  size: number;
  data: Uint8ClampedArray;
}

/** Cuts the crop centred on the nearest pixel. `ox`, `oy` is where the point sits relative to that centre. */
export function cutPatch(frame: GreyFrame, x: number, y: number, size: number = ANCHOR.patchSize): { patch: Patch; ox: number; oy: number } | null {
  const cx = Math.round(x);
  const cy = Math.round(y);
  const half = (size - 1) / 2;
  if (cx - half < 0 || cy - half < 0 || cx + half >= frame.width || cy + half >= frame.height) return null;
  const data = new Uint8ClampedArray(size * size);
  for (let j = 0; j < size; j++) {
    const row = (cy - half + j) * frame.width + cx - half;
    for (let i = 0; i < size; i++) data[j * size + i] = frame.data[row + i];
  }
  return { patch: { size, data }, ox: x - cx, oy: y - cy };
}

/** Corner strength: the weaker of the two gradient directions (Shi–Tomasi). A line scores low, a corner high. */
export function textureScore(patch: Patch): number {
  const { size, data } = patch;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  let n = 0;
  for (let j = 1; j < size - 1; j++) {
    for (let i = 1; i < size - 1; i++) {
      const p = j * size + i;
      const gx = (data[p + 1] - data[p - 1]) / 2;
      const gy = (data[p + size] - data[p - size]) / 2;
      xx += gx * gx;
      yy += gy * gy;
      xy += gx * gy;
      n += 1;
    }
  }
  xx /= n;
  yy /= n;
  xy /= n;
  const half = (xx + yy) / 2;
  return half - Math.sqrt(Math.max(0, half * half - (xx * yy - xy * xy)));
}

/** The crop's own sums for one stride. They do not depend on where it is tried, so they are kept. */
const templateSums = new WeakMap<Patch, Map<number, { n: number; sumT: number; tt: number }>>();

function sumsOf(patch: Patch, stride: number): { n: number; sumT: number; tt: number } {
  let byStride = templateSums.get(patch);
  if (!byStride) {
    byStride = new Map();
    templateSums.set(patch, byStride);
  }
  let sums = byStride.get(stride);
  if (!sums) {
    const { size, data } = patch;
    let n = 0;
    let sumT = 0;
    let tt = 0;
    // Same order as the general loop below, so the sums are exactly the same numbers.
    for (let j = 0; j < size; j += stride) {
      for (let i = 0; i < size; i += stride) {
        const t = data[j * size + i];
        n += 1;
        sumT += t;
        tt += t * t;
      }
    }
    sums = { n, sumT, tt };
    byStride.set(stride, sums);
  }
  return sums;
}

function correlate(frame: GreyFrame, patch: Patch, cx: number, cy: number, warp: Warp, stride: number, smooth: boolean): number {
  const { size, data: template } = patch;
  const { width: W, height: H, data: image } = frame;
  const half = (size - 1) / 2;
  const [a, b, c, d] = warp;
  // Fast path, with the same result as the general loop: the crop is tried at a whole pixel and the
  // warp moves no sample by half a pixel, so each sample is the pixel straight under it (rounded;
  // or bilinear with no fraction, which needs the warp to be exactly none). This is most of the
  // search, and about four times quicker.
  if (
    Number.isInteger(cx) &&
    Number.isInteger(cy) &&
    (smooth
      ? a === 1 && b === 0 && c === 0 && d === 1
      : (Math.abs(a - 1) + Math.abs(b)) * half < 0.5 && (Math.abs(c) + Math.abs(d - 1)) * half < 0.5)
  ) {
    const last = Math.floor((size - 1) / stride) * stride - half;
    const pad = smooth ? 1 : 0;
    if (cx - half < 0 || cy - half < 0 || cx + last + pad >= W || cy + last + pad >= H) return -1;
    const { n, sumT, tt } = sumsOf(patch, stride);
    let sumS = 0;
    let ss = 0;
    let ts = 0;
    for (let j = 0; j < size; j += stride) {
      const row = (cy - half + j) * W + cx - half;
      const trow = j * size;
      for (let i = 0; i < size; i += stride) {
        const s = image[row + i];
        const t = template[trow + i];
        sumS += s;
        ss += s * s;
        ts += t * s;
      }
    }
    const varT = tt - (sumT * sumT) / n;
    const varS = ss - (sumS * sumS) / n;
    if (varT < 1e-6 || varS < 1e-6) return 0;
    return (ts - (sumT * sumS) / n) / Math.sqrt(varT * varS);
  }
  let n = 0;
  let sumT = 0;
  let sumS = 0;
  let tt = 0;
  let ss = 0;
  let ts = 0;
  for (let j = 0; j < size; j += stride) {
    const dy = j - half;
    for (let i = 0; i < size; i += stride) {
      const dx = i - half;
      const x = cx + a * dx + b * dy;
      const y = cy + c * dx + d * dy;
      let s: number;
      if (smooth) {
        const xi = Math.floor(x);
        const yi = Math.floor(y);
        if (xi < 0 || yi < 0 || xi + 1 >= W || yi + 1 >= H) return -1;
        const fx = x - xi;
        const fy = y - yi;
        const p = yi * W + xi;
        s = (image[p] * (1 - fx) + image[p + 1] * fx) * (1 - fy) + (image[p + W] * (1 - fx) + image[p + W + 1] * fx) * fy;
      } else {
        const xi = Math.round(x);
        const yi = Math.round(y);
        if (xi < 0 || yi < 0 || xi >= W || yi >= H) return -1;
        s = image[yi * W + xi];
      }
      const t = template[j * size + i];
      n += 1;
      sumT += t;
      sumS += s;
      tt += t * t;
      ss += s * s;
      ts += t * s;
    }
  }
  const varT = tt - (sumT * sumT) / n;
  const varS = ss - (sumS * sumS) / n;
  if (varT < 1e-6 || varS < 1e-6) return 0;
  return (ts - (sumT * sumS) / n) / Math.sqrt(varT * varS);
}

export interface Match {
  x: number;
  y: number;
  /** Normalized correlation at the match, 1 being a perfect copy. */
  score: number;
  /** How far the peak stands above the best position elsewhere in the search. */
  margin: number;
}

const COARSE = 2;
/** Positions this close to the peak are the peak itself, not a rival. */
const PEAK_REACH = 6;

/** Searches for a crop around (px, py). Coarsely on every other pixel, then finely around the best. */
export function matchPatch(frame: GreyFrame, patch: Patch, px: number, py: number, radius: number, warp: Warp = NO_WARP): Match | null {
  const ox = Math.round(px);
  const oy = Math.round(py);
  const span = Math.floor(radius / COARSE);
  const side = span * 2 + 1;
  const scores = new Float32Array(side * side);
  let best = -2;
  let bestI = 0;
  let bestJ = 0;
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const s = correlate(frame, patch, ox + (i - span) * COARSE, oy + (j - span) * COARSE, warp, COARSE, false);
      scores[j * side + i] = s;
      if (s > best) {
        best = s;
        bestI = i;
        bestJ = j;
      }
    }
  }
  if (best < 0.3) return null;
  let rival = -1;
  const reach = Math.ceil(PEAK_REACH / COARSE);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      if (Math.max(Math.abs(i - bestI), Math.abs(j - bestJ)) > reach) rival = Math.max(rival, scores[j * side + i]);
    }
  }
  const startX = ox + (bestI - span) * COARSE;
  const startY = oy + (bestJ - span) * COARSE;
  let fine = -2;
  let fx = startX;
  let fy = startY;
  for (let y = startY - COARSE; y <= startY + COARSE; y++) {
    for (let x = startX - COARSE; x <= startX + COARSE; x++) {
      const s = correlate(frame, patch, x, y, warp, 1, true);
      if (s > fine) {
        fine = s;
        fx = x;
        fy = y;
      }
    }
  }
  const dx = peakOffset(correlate(frame, patch, fx - 1, fy, warp, 1, true), fine, correlate(frame, patch, fx + 1, fy, warp, 1, true));
  const dy = peakOffset(correlate(frame, patch, fx, fy - 1, warp, 1, true), fine, correlate(frame, patch, fx, fy + 1, warp, 1, true));
  return { x: fx + dx, y: fy + dy, score: fine, margin: best - rival };
}

/** Does a crop, shaped by the warp and centred here (work pixels), lie inside the frame with `spare` pixels left over? */
function fitsInside(frame: GreyFrame, size: number, x: number, y: number, warp: Warp, spare: number): boolean {
  const half = (size - 1) / 2;
  const reachX = half * (Math.abs(warp[0]) + Math.abs(warp[1])) + spare;
  const reachY = half * (Math.abs(warp[2]) + Math.abs(warp[3])) + spare;
  return x - reachX >= 0 && y - reachY >= 0 && x + reachX + 1 < frame.width && y + reachY + 1 < frame.height;
}

/** The top of a parabola through three scores, relative to the middle one. */
function peakOffset(before: number, middle: number, after: number): number {
  const curve = before - 2 * middle + after;
  if (curve >= -1e-6) return 0;
  return Math.max(-0.5, Math.min(0.5, (before - after) / (2 * curve)));
}

/** Can this crop be found again? It needs corners, and nothing else nearby that looks the same. */
export function isFindable(frame: GreyFrame, cut: { patch: Patch; ox: number; oy: number }, x: number, y: number): boolean {
  if (textureScore(cut.patch) < ANCHOR.minTexture) return false;
  const self = matchPatch(frame, cut.patch, x - cut.ox, y - cut.oy, ANCHOR.wideRadius);
  return !!self && self.margin >= ANCHOR.minSelfMargin;
}

/** Points in the background that can be found again, away from the given boxes (video pixels). One per cell of a coarse grid. */
export function pickScenePoints(
  frame: GreyFrame,
  avoid: ReadonlyArray<{ x0: number; y0: number; x1: number; y1: number }>,
  count: number = ANCHOR.scenePoints,
): Vec[] {
  const half = (ANCHOR.patchSize - 1) / 2;
  const cols = 4;
  const rows = 3;
  const step = 12;
  const picked: Array<{ x: number; y: number; texture: number }> = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x0 = Math.max(half + 1, Math.round((col * frame.width) / cols));
      const x1 = Math.min(frame.width - half - 2, Math.round(((col + 1) * frame.width) / cols));
      const y0 = Math.max(half + 1, Math.round((row * frame.height) / rows));
      const y1 = Math.min(frame.height - half - 2, Math.round(((row + 1) * frame.height) / rows));
      let best: { x: number; y: number; texture: number } | null = null;
      for (let y = y0; y <= y1; y += step) {
        for (let x = x0; x <= x1; x += step) {
          const vx = x / frame.scale;
          const vy = y / frame.scale;
          const pad = half / frame.scale;
          if (avoid.some((b) => vx + pad >= b.x0 && vx - pad <= b.x1 && vy + pad >= b.y0 && vy - pad <= b.y1)) continue;
          const cut = cutPatch(frame, x, y);
          if (!cut) continue;
          const texture = textureScore(cut.patch);
          if (texture >= ANCHOR.minTexture && (!best || texture > best.texture)) best = { x, y, texture };
        }
      }
      if (best) picked.push(best);
    }
  }
  return picked
    .sort((a, b) => b.texture - a.texture)
    .slice(0, count)
    .map((p) => ({ x: p.x / frame.scale, y: p.y / frame.scale }));
}

// ---------- the marks ----------

export type AnchorKind = "mark" | "scene";

/** What is saved with the marks. Orientation is not: the sensor's reference changes between sessions. */
export interface StoredAnchor {
  kind: AnchorKind;
  x: number;
  y: number;
  ox: number;
  oy: number;
  size: number;
  /** The crop's grey values, base64. Null: too close to the frame's edge to cut one. */
  grey: string | null;
  textured: boolean;
}

interface Anchor {
  key: string;
  kind: AnchorKind;
  patch: Patch | null;
  ox: number;
  oy: number;
  /** The crop can be searched for. */
  textured: boolean;
  /** Where the crop was cut, in video pixels, and the phone's pose then. */
  baseX: number;
  baseY: number;
  basePose: CameraPose | null;
  /** Where the point is now, in video pixels, and the pose that is true at. */
  x: number;
  y: number;
  pose: CameraPose | null;
  misses: number;
  /** Where the picture last confirmed it. */
  lockX: number;
  lockY: number;
  /** Set when an attempt is armed: the point and the crop's shape then. */
  armX: number;
  armY: number;
  armWarp: Warp;
}

export interface Relock {
  /** Crops searched for. */
  tested: number;
  matched: number;
  /** Marks the phone has moved away from and the picture cannot find. */
  lost: string[];
}

export type StillState = "still" | "moved" | "unknown";

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export class AnchorTracker {
  readonly width: number;
  readonly height: number;
  private readonly lens: Lens;
  private anchors: Anchor[] = [];
  private blind = 0;
  private sceneId = 0;

  constructor(options: { width: number; height: number; focalPerLongSide: number }) {
    this.width = options.width;
    this.height = options.height;
    this.lens = lensFor(options.width, options.height, options.focalPerLongSide);
  }

  get count(): number {
    return this.anchors.length;
  }

  get sceneCount(): number {
    return this.anchors.filter((a) => a.kind === "scene").length;
  }

  /** Records a tapped point. Without a frame it can only follow the sensors. */
  add(key: string, kind: AnchorKind, point: Vec, pose: CameraPose | null, frame: GreyFrame | null): void {
    this.remove(key);
    let patch: Patch | null = null;
    let ox = 0;
    let oy = 0;
    let textured = false;
    if (frame) {
      const wx = point.x * frame.scale;
      const wy = point.y * frame.scale;
      const cut = cutPatch(frame, wx, wy);
      if (cut) {
        patch = cut.patch;
        ox = cut.ox;
        oy = cut.oy;
        textured = isFindable(frame, cut, wx, wy);
      }
    }
    this.anchors.push({
      key,
      kind,
      patch,
      ox,
      oy,
      textured,
      baseX: point.x,
      baseY: point.y,
      basePose: pose,
      x: point.x,
      y: point.y,
      pose,
      misses: 0,
      lockX: point.x,
      lockY: point.y,
      armX: point.x,
      armY: point.y,
      armWarp: NO_WARP,
    });
  }

  /** Adds background points so the picture can tell the phone moved even with the marks covered or plain. */
  addScene(frame: GreyFrame, pose: CameraPose | null, avoid: ReadonlyArray<{ x0: number; y0: number; x1: number; y1: number }>): void {
    const wanted = ANCHOR.scenePoints - this.sceneCount;
    if (wanted <= 0) return;
    const taken = this.anchors.map((a) => ({ x0: a.x - 40 / frame.scale, y0: a.y - 40 / frame.scale, x1: a.x + 40 / frame.scale, y1: a.y + 40 / frame.scale }));
    for (const p of pickScenePoints(frame, [...avoid, ...taken], wanted)) this.add(`s:${this.sceneId++}`, "scene", p, pose, frame);
    this.anchors = this.anchors.filter((a) => a.kind === "mark" || a.textured);
  }

  remove(key: string): void {
    this.anchors = this.anchors.filter((a) => a.key !== key);
  }

  clear(): void {
    this.anchors = [];
    this.blind = 0;
  }

  private predict(a: Anchor, pose: CameraPose | null): Vec {
    if (!a.pose || !pose) return { x: a.x, y: a.y };
    return mapPoint({ x: a.x, y: a.y }, this.lens, a.pose, pose) ?? { x: a.x, y: a.y };
  }

  /** Where a point should be seen at this pose, or null if it is not tracked. */
  where(key: string, pose: CameraPose | null): Vec | null {
    const a = this.anchors.find((item) => item.key === key);
    return a ? this.predict(a, pose) : null;
  }

  /** Where a point was last placed by a tap or a re-lock. */
  current(key: string): Vec | null {
    const a = this.anchors.find((item) => item.key === key);
    return a ? { x: a.x, y: a.y } : null;
  }

  /**
   * Looks for a point's crop near a spot. Null: it is not there. Undefined: no answer, because the
   * crop has no detail of its own, or the phone has turned the point so close to the frame's edge
   * that the crop does not fit there, or may only just not fit.
   */
  private search(a: Anchor, frame: GreyFrame, at: Vec, pose: CameraPose | null, radius: number, armed: boolean): Vec | null | undefined {
    if (!a.patch || !a.textured) return undefined;
    const warp = armed ? a.armWarp : localWarp({ x: a.baseX, y: a.baseY }, this.lens, a.basePose, pose);
    const offX = warp[0] * a.ox + warp[1] * a.oy;
    const offY = warp[2] * a.ox + warp[3] * a.oy;
    const cx = at.x * frame.scale - offX;
    const cy = at.y * frame.scale - offY;
    if (!fitsInside(frame, a.patch.size, cx, cy, warp, 0)) return undefined;
    const m = matchPatch(frame, a.patch, cx, cy, radius, warp);
    if (m && m.score >= ANCHOR.minScore && m.margin >= ANCHOR.minMargin) return { x: (m.x + offX) / frame.scale, y: (m.y + offY) / frame.scale };
    return fitsInside(frame, a.patch.size, cx, cy, warp, ANCHOR.edgeSpare) ? null : undefined;
  }

  /**
   * Looks for every crop near where the sensors put it, and moves the points to what was found. A
   * point that was not found moves with the others, by the difference between what the sensors
   * predicted and what the picture showed.
   */
  relock(frame: GreyFrame, pose: CameraPose | null, radius: number = pose ? ANCHOR.relockRadius : ANCHOR.wideRadius): Relock {
    const lost: string[] = [];
    const rows = this.anchors.map((a) => {
      const predicted = this.predict(a, pose);
      return { a, predicted, found: this.search(a, frame, predicted, pose, radius, false) };
    });
    // Plain crops and crops at the frame's edge give no answer, so they cannot be missed.
    const tested = rows.filter((row) => row.found !== undefined).length;
    const hits = rows.filter((row): row is typeof row & { found: Vec } => !!row.found);
    // Marks first: background points can sit at a very different depth when the phone slides.
    const markHits = hits.filter((row) => row.a.kind === "mark");
    const basis = markHits.length ? markHits : hits;
    const offX = basis.length ? median(basis.map((row) => row.found.x - row.predicted.x)) : 0;
    const offY = basis.length ? median(basis.map((row) => row.found.y - row.predicted.y)) : 0;
    const shiftLimit = ANCHOR.lostShift / frame.scale;
    // Most of the crops gone at once: the view has changed, further than the sensors or the search can follow.
    const viewChanged = tested >= 3 && hits.length <= tested * 0.4;
    for (const { a, predicted, found } of rows) {
      if (found) {
        a.x = found.x;
        a.y = found.y;
        a.lockX = found.x;
        a.lockY = found.y;
        a.misses = 0;
        // A saved crop has now been seen at this pose: it can be turned with the phone from here on.
        if (!a.basePose) {
          a.basePose = pose;
          a.baseX = found.x;
          a.baseY = found.y;
        }
      } else {
        a.x = predicted.x + offX;
        a.y = predicted.y + offY;
        if (found === null) {
          a.misses += 1;
          const movedAway = Math.hypot(a.x - a.lockX, a.y - a.lockY) >= shiftLimit;
          if (a.kind === "mark" && a.misses >= ANCHOR.lostMisses && (movedAway || viewChanged)) lost.push(a.key);
        }
      }
      a.pose = pose;
    }
    this.anchors = this.anchors.filter((a) => a.kind === "mark" || a.misses < ANCHOR.sceneDropMisses);
    return { tested, matched: hits.length, lost };
  }

  /** An attempt is starting: this is where the points must stay. */
  arm(pose: CameraPose | null): void {
    this.blind = 0;
    for (const a of this.anchors) {
      a.armX = a.x;
      a.armY = a.y;
      a.armWarp = localWarp({ x: a.baseX, y: a.baseY }, this.lens, a.basePose, pose);
    }
  }

  /** During an attempt: have the crops stayed where they were armed? */
  stillCheck(frame: GreyFrame): StillState {
    let tested = 0;
    const shifts: Vec[] = [];
    for (const a of this.anchors) {
      const found = this.search(a, frame, { x: a.armX, y: a.armY }, null, ANCHOR.guardRadius, true);
      if (found === undefined) continue;
      tested += 1;
      if (found) shifts.push({ x: (found.x - a.armX) * frame.scale, y: (found.y - a.armY) * frame.scale });
    }
    if (tested < 2) return "unknown";
    if (!shifts.length) {
      // Nothing where it should be. One look proves little (the athlete may be in the way); a run of them does.
      if (tested >= 3) this.blind += 1;
      return this.blind >= 3 ? "moved" : "unknown";
    }
    this.blind = 0;
    if (shifts.length < 2) return "unknown";
    const mx = median(shifts.map((s) => s.x));
    const my = median(shifts.map((s) => s.y));
    const near = shifts.filter((s) => Math.hypot(s.x - mx, s.y - my) <= 1.5).length;
    if (near < Math.ceil(shifts.length * 0.6)) return "unknown";
    const size = Math.hypot(mx, my);
    if (size >= ANCHOR.movedPx) return "moved";
    return size <= ANCHOR.stillPx ? "still" : "unknown";
  }

  export(): Record<string, StoredAnchor> {
    const out: Record<string, StoredAnchor> = {};
    for (const a of this.anchors) {
      out[a.key] = { kind: a.kind, x: a.x, y: a.y, ox: a.ox, oy: a.oy, size: a.patch?.size ?? 0, grey: a.patch ? toBase64(a.patch.data) : null, textured: a.textured };
    }
    return out;
  }

  /** Saved points have no pose: they can be found again only by looking. */
  import(stored: Record<string, StoredAnchor>): void {
    this.anchors = Object.entries(stored).map(([key, s]) => ({
      key,
      kind: s.kind,
      patch: s.grey ? { size: s.size, data: fromBase64(s.grey) } : null,
      ox: s.ox,
      oy: s.oy,
      textured: s.textured,
      baseX: s.x,
      baseY: s.y,
      basePose: null,
      x: s.x,
      y: s.y,
      pose: null,
      misses: 0,
      lockX: s.x,
      lockY: s.y,
      armX: s.x,
      armY: s.y,
      armWarp: NO_WARP,
    }));
  }
}

/**
 * Do the saved marks still line up with the picture? `unknown`: there is nothing to go on (older
 * marks, plain spots), or too little to say (one of two crops found: the athlete may be in the way).
 */
export function savedVerdict(result: Relock): "ok" | "changed" | "unknown" {
  if (result.tested === 0) return "unknown";
  if (result.tested < 3) return result.matched === result.tested ? "ok" : result.matched > 0 ? "unknown" : "changed";
  return result.matched >= Math.ceil(result.tested * 0.5) ? "ok" : "changed";
}

function toBase64(data: Uint8ClampedArray): string {
  let text = "";
  for (let i = 0; i < data.length; i++) text += String.fromCharCode(data[i]);
  return btoa(text);
}

function fromBase64(text: string): Uint8ClampedArray {
  const raw = atob(text);
  const data = new Uint8ClampedArray(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  return data;
}

// ---------- the guard ----------

/**
 * Decides that the phone moved during an attempt. A turn beyond the limit, held long enough to
 * rule out a knock that came straight back, stops it; so does the picture showing the marks have
 * shifted. When the picture shows they have not, the reference is refreshed, so a slowly drifting
 * sensor never stops a good attempt.
 */
export class MoveGuard {
  private base: Quat | null = null;
  private overSince: number | null = null;
  private movedLooks = 0;

  arm(q: Quat | null): void {
    this.base = q;
    this.overSince = null;
    this.movedLooks = 0;
  }

  /** True when the phone has turned too far for too long. */
  sensor(t: number, q: Quat | null): boolean {
    if (!this.base || !q || quatAngleDeg(this.base, q) <= ANCHOR.guardDeg) {
      this.overSince = null;
      return false;
    }
    if (this.overSince == null) this.overSince = t;
    return t - this.overSince >= ANCHOR.guardHoldMs;
  }

  /** True when the picture has shown the phone moved, twice running. */
  picture(state: StillState, q: Quat | null): boolean {
    if (state === "moved") {
      this.movedLooks += 1;
      return this.movedLooks >= 2;
    }
    this.movedLooks = 0;
    if (state === "still" && q) {
      this.base = q;
      this.overSince = null;
    }
    return false;
  }
}
