import type { Vec } from "./types";

export const DEG = 180 / Math.PI;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function sub(a: Vec, b: Vec): Vec {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function add(a: Vec, b: Vec): Vec {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function scale(a: Vec, k: number): Vec {
  return { x: a.x * k, y: a.y * k };
}

export function mid(a: Vec, b: Vec): Vec {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function dot(a: Vec, b: Vec): number {
  return a.x * b.x + a.y * b.y;
}

export function cross(a: Vec, b: Vec): number {
  return a.x * b.y - a.y * b.x;
}

export function len(a: Vec): number {
  return Math.hypot(a.x, a.y);
}

export function dist(a: Vec, b: Vec): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function unit(a: Vec): Vec {
  const l = len(a);
  return l === 0 ? { x: 0, y: 0 } : { x: a.x / l, y: a.y / l };
}

/** Interior angle at b, in degrees (0..180). */
export function angleAt(a: Vec, b: Vec, c: Vec): number {
  const u = sub(a, b);
  const v = sub(c, b);
  const m = len(u) * len(v);
  if (m === 0) return 180;
  return Math.acos(clamp(dot(u, v) / m, -1, 1)) * DEG;
}

/** Unsigned angle between two directions, in degrees (0..180). */
export function angleBetween(u: Vec, v: Vec): number {
  const m = len(u) * len(v);
  if (m === 0) return 0;
  return Math.acos(clamp(dot(u, v) / m, -1, 1)) * DEG;
}

/** Parameter of p projected on the line a→b, in units of |b - a|. */
export function projectT(p: Vec, a: Vec, b: Vec): number {
  const d = sub(b, a);
  const l2 = dot(d, d);
  return l2 === 0 ? 0 : dot(sub(p, a), d) / l2;
}

/** Signed perpendicular distance from p to the line a→b (positive on the left of a→b in image space). */
export function lineDistance(p: Vec, a: Vec, b: Vec): number {
  const d = sub(b, a);
  const l = len(d);
  return l === 0 ? dist(p, a) : cross(d, sub(p, a)) / l;
}

/** x of the line through a and b at row y (for near-vertical lines in the image). */
export function lineXAtY(a: Vec, b: Vec, y: number): number {
  if (Math.abs(b.y - a.y) < 1e-6) return (a.x + b.x) / 2;
  return a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x);
}

// ---------- statistics ----------

export function mean(values: number[]): number {
  if (!values.length) return NaN;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

export function quantile(values: number[], q: number): number {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lerp(sorted[lo], sorted[hi], pos - lo);
}

export function median(values: number[]): number {
  return quantile(values, 0.5);
}

/** Median absolute deviation, scaled to match a standard deviation for normal data. */
export function mad(values: number[]): number {
  if (values.length < 2) return 0;
  const m = median(values);
  return 1.4826 * median(values.map((v) => Math.abs(v - m)));
}

/** Values within k robust deviations of the median. */
export function trimOutliers(values: number[], k = 2.5): number[] {
  if (values.length < 4) return values;
  const m = median(values);
  const s = mad(values);
  if (s === 0) return values;
  return values.filter((v) => Math.abs(v - m) <= k * s);
}

/** Linear interpolation of the time at which a signal crosses `level` between two samples. */
export function crossingTime(t1: number, v1: number, t2: number, v2: number, level: number): number {
  if (v2 === v1) return t2;
  return t1 + ((level - v1) / (v2 - v1)) * (t2 - t1);
}

/**
 * Vertex of the parabola through three samples. Used for sub-frame peaks (jump apex, reach).
 * Falls back to the middle sample when the points are degenerate.
 */
export function parabolaVertex(
  t0: number, y0: number, t1: number, y1: number, t2: number, y2: number,
): { t: number; y: number } {
  const denom = (t0 - t1) * (t0 - t2) * (t1 - t2);
  if (Math.abs(denom) < 1e-9) return { t: t1, y: y1 };
  const a = (t2 * (y1 - y0) + t1 * (y0 - y2) + t0 * (y2 - y1)) / denom;
  const b = (t2 * t2 * (y0 - y1) + t1 * t1 * (y2 - y0) + t0 * t0 * (y1 - y2)) / denom;
  const c = (t1 * t2 * (t1 - t2) * y0 + t2 * t0 * (t2 - t0) * y1 + t0 * t1 * (t0 - t1) * y2) / denom;
  if (Math.abs(a) < 1e-12) return { t: t1, y: y1 };
  const tv = -b / (2 * a);
  // Only trust the vertex inside the sampled span.
  if (tv < Math.min(t0, t2) || tv > Math.max(t0, t2)) return { t: t1, y: y1 };
  return { t: tv, y: c - (b * b) / (4 * a) };
}

// ---------- screen ↔ video mapping ----------

export interface Fit {
  /** Screen pixels per video pixel. */
  scale: number;
  /** Top-left of the drawn video inside the box, in screen pixels. */
  ox: number;
  oy: number;
  /** Drawn size in screen pixels. */
  w: number;
  h: number;
}

/** Matches CSS `object-fit: contain` for a source of srcW×srcH inside a box of boxW×boxH. */
export function fitContain(srcW: number, srcH: number, boxW: number, boxH: number): Fit {
  if (srcW <= 0 || srcH <= 0 || boxW <= 0 || boxH <= 0) return { scale: 1, ox: 0, oy: 0, w: 0, h: 0 };
  const s = Math.min(boxW / srcW, boxH / srcH);
  const w = srcW * s;
  const h = srcH * s;
  return { scale: s, ox: (boxW - w) / 2, oy: (boxH - h) / 2, w, h };
}

/** Matches CSS `object-fit: cover` — fills the stage; edges of the source may be cropped. */
export function fitCover(srcW: number, srcH: number, boxW: number, boxH: number): Fit {
  if (srcW <= 0 || srcH <= 0 || boxW <= 0 || boxH <= 0) return { scale: 1, ox: 0, oy: 0, w: 0, h: 0 };
  const s = Math.max(boxW / srcW, boxH / srcH);
  const w = srcW * s;
  const h = srcH * s;
  return { scale: s, ox: (boxW - w) / 2, oy: (boxH - h) / 2, w, h };
}

export function videoToScreen(p: Vec, fit: Fit): Vec {
  return { x: fit.ox + p.x * fit.scale, y: fit.oy + p.y * fit.scale };
}

export function screenToVideo(p: Vec, fit: Fit): Vec {
  return { x: (p.x - fit.ox) / fit.scale, y: (p.y - fit.oy) / fit.scale };
}

// ---------- calibrated scales ----------

export interface ScaleMark extends Vec {
  /** Real-world reading at this mark (cm). */
  value: number;
}

export interface LineScale {
  kind: "linear" | "projective";
  /** Axis through the marks, in video pixels. */
  origin: Vec;
  dir: Vec;
  /** Real value for any image point, projected perpendicularly onto the axis. */
  valueAt(p: Vec): number;
  /** Axis parameter (pixels from origin) for a real value. */
  tAt(value: number): number;
  /** Image point on the axis for a real value. */
  pointAt(value: number): Vec;
  /** Pixels per real unit around a value (local scale). */
  pxPerUnit(value: number): number;
  /** Largest disagreement between a mark and the fitted map, in real units (0 for 2 marks). */
  residual: number;
}

/**
 * Builds a 1-D scale from 2 or 3 marks on a straight tape. Two marks give a linear map.
 * Three marks give a 1-D projective map v = (p·t + q) / (r·t + 1), which corrects the
 * perspective along a tape that is not parallel to the image plane.
 */
export function makeLineScale(marks: ScaleMark[]): LineScale | null {
  if (marks.length < 2) return null;
  const pts = marks.slice(0, 3);
  // Axis: from the lowest-value mark towards the highest-value mark.
  const sorted = [...pts].sort((a, b) => a.value - b.value);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const axis = unit(sub(last, first));
  if (len(sub(last, first)) < 8 || last.value - first.value <= 0) return null;
  const origin: Vec = { x: first.x, y: first.y };
  const tOf = (p: Vec) => dot(sub(p, origin), axis);
  const ts = pts.map((m) => tOf(m));

  if (pts.length === 2) {
    const [t0, t1] = ts;
    const [v0, v1] = [pts[0].value, pts[1].value];
    if (Math.abs(t1 - t0) < 4) return null;
    const k = (v1 - v0) / (t1 - t0);
    if (k <= 0) return null;
    return {
      kind: "linear",
      origin,
      dir: axis,
      valueAt: (p) => v0 + (tOf(p) - t0) * k,
      tAt: (value) => t0 + (value - v0) / k,
      pointAt: (value) => add(origin, scale(axis, t0 + (value - v0) / k)),
      pxPerUnit: () => 1 / k,
      residual: 0,
    };
  }

  // Solve p·t + q − r·t·v = v for (p, q, r).
  const rows = pts.map((m, i) => [ts[i], 1, -ts[i] * m.value, m.value]);
  const sol = solve3(rows);
  if (!sol) return makeLineScale(pts.slice(0, 2));
  const [p, q, r] = sol;
  const f = (t: number) => (p * t + q) / (r * t + 1);
  const finv = (v: number) => (v - q) / (p - r * v);
  // The map must be monotonic and finite across the marks and a margin beyond them.
  const tMin = Math.min(...ts);
  const tMax = Math.max(...ts);
  const span = tMax - tMin;
  const pole = r === 0 ? Infinity : -1 / r;
  if (pole > tMin - span && pole < tMax + span) return makeLineScale(pts.slice(0, 2));
  const derivative = (t: number) => (p - q * r) / ((r * t + 1) * (r * t + 1));
  if (derivative(tMin) <= 0 || derivative(tMax) <= 0) return makeLineScale(pts.slice(0, 2));
  const residual = Math.max(...pts.map((m, i) => Math.abs(f(ts[i]) - m.value)));
  return {
    kind: "projective",
    origin,
    dir: axis,
    valueAt: (pt) => f(tOf(pt)),
    tAt: (value) => finv(value),
    pointAt: (value) => add(origin, scale(axis, finv(value))),
    pxPerUnit: (value) => 1 / derivative(finv(value)),
    residual,
  };
}

export function solve3(rows: number[][]): [number, number, number] | null {
  // Gaussian elimination with partial pivoting on a 3×4 augmented matrix.
  const m = rows.map((r) => [...r]);
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (Math.abs(m[pivot][col]) < 1e-12) return null;
    [m[col], m[pivot]] = [m[pivot], m[col]];
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const k = m[r][col] / m[col][col];
      for (let c = col; c < 4; c++) m[r][c] -= k * m[col][c];
    }
  }
  const out = [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]] as [number, number, number];
  return out.every(Number.isFinite) ? out : null;
}
