import { add, clamp, cross, dist, dot, len, makeLineScale, quantile, scale as scaleVec, sub, unit, type LineScale } from "../vision/geometry";
import type { GreyPatch, Keypoint, SegMask, Vec } from "../vision/types";
import type { Calibration, LinePoints } from "./calibration";
import { scaleFrom } from "./calibration";

/**
 * Measurement helpers shared by the jump, throw, reach and run analyzers.
 *
 * Ground readings. A tape on the ground gives a 1-D scale along its own line. A point beside
 * the tape (a heel 10 cm to one side, a ball that lands off the line) has to be carried to the
 * tape along a line perpendicular to the tape on the ground. In the image those across-lines
 * meet at a vanishing point. With the phone square to the tape, that point lies on the image's
 * centre column, and the tapped take-off (or throw) line, which is itself an across-line, fixes
 * where on that column. Carrying points to the tape through it removes most of the side-offset
 * error that a plain perpendicular projection makes.
 */
export interface GroundScale {
  scale: LineScale;
  /** Vanishing point of lines across the tape, or null when they are parallel in the image. */
  vp: Vec | null;
  /** Direction of the across-lines when vp is null. */
  across: Vec;
  /** Reading (cm) for a point on the ground. */
  read(p: Vec): number;
  /** The point on the tape axis that `p` is carried to. */
  foot(p: Vec): Vec;
}

function intersect(p: Vec, d: Vec, q: Vec, e: Vec): Vec | null {
  const denom = cross(d, e);
  if (Math.abs(denom) < 1e-9) return null;
  const t = cross(sub(q, p), e) / denom;
  return add(p, scaleVec(d, t));
}

export function groundScale(scale: LineScale, acrossLine: LinePoints | null, frameWidth: number): GroundScale {
  let vp: Vec | null = null;
  let across: Vec = { x: -scale.dir.y, y: scale.dir.x };
  if (acrossLine) {
    const d = sub(acrossLine.b, acrossLine.a);
    if (len(d) > 4) {
      across = unit(d);
      const cx = frameWidth / 2;
      if (Math.abs(d.x) > 1e-3 * Math.abs(d.y)) {
        const s = (cx - acrossLine.a.x) / d.x;
        // A point hundreds of line-lengths away is effectively at infinity.
        if (Math.abs(s) < 60) vp = add(acrossLine.a, scaleVec(d, s));
      }
    }
  }
  const foot = (p: Vec): Vec => {
    let dir: Vec = across;
    if (vp) {
      const toVp = sub(vp, p);
      // Too close to the vanishing point to define a direction: fall back to the line's own.
      if (len(toVp) > 2) dir = unit(toVp);
    }
    // Across-line nearly parallel to the tape: project straight onto it instead.
    if (Math.abs(cross(dir, scale.dir)) < 0.15) {
      const t = dot(sub(p, scale.origin), scale.dir);
      return add(scale.origin, { x: scale.dir.x * t, y: scale.dir.y * t });
    }
    return intersect(p, dir, scale.origin, scale.dir) ?? p;
  };
  return { scale, vp, across, foot, read: (p) => scale.valueAt(foot(p)) };
}

/**
 * Tape scale through the marks plus, when the start line is part of the setup, its crossing
 * with the tape as the zero mark. Three points give the perspective-correct map.
 */
export function tapeWithZero(cal: Calibration, markIds: string[], zeroLine: string | null): LineScale | null {
  const marks = markIds.map((id) => cal.marks[id]).filter(Boolean);
  if (marks.length < 2) return null;
  const line = zeroLine ? cal.lines[zeroLine] : undefined;
  const base = scaleFrom(cal, markIds);
  if (!base || !line) return base;
  // Where the zero line meets the tape axis is the 0 cm point.
  const zero = intersect(line.a, sub(line.b, line.a), base.origin, base.dir);
  if (!zero) return base;
  // Ignore a zero far outside the image (a mis-tap).
  if (Math.abs(zero.x) > cal.width * 3 || Math.abs(zero.y) > cal.height * 3) return base;
  // The zero point plus two marks: three points on the tape give the perspective-correct map.
  const all = [{ x: zero.x, y: zero.y, value: 0 }, ...marks.slice(0, 2).map((m) => ({ x: m.x, y: m.y, value: m.value }))];
  return makeLineScale(all) ?? base;
}

// ---------- hands ----------

/** Wrist to middle fingertip as a share of stature (children and adults, 0.105–0.11). */
export const HAND_PER_STATURE = 0.108;
/** Wrist→index-knuckle landmark distance as a share of the full hand length. */
export const KNUCKLE_SHARE = 0.46;

/**
 * Middle fingertip from the wrist and index-knuckle landmarks. BlazePose stops at the knuckle,
 * which reads 6–9 cm short on a child's hand. The hand points along the mean of the forearm and
 * the palm; its length comes from the athlete's stature when known.
 */
export function fingertip(elbow: Keypoint | null, wrist: Keypoint, knuckle: Keypoint, handLenPx: number | null): Vec {
  const palm = sub(knuckle, wrist);
  const palmLen = len(palm);
  let dir = unit(palm);
  if (elbow && elbow.v > 0.4) {
    const fore = unit(sub(wrist, elbow));
    const mix = { x: fore.x * 0.5 + dir.x * 0.5, y: fore.y * 0.5 + dir.y * 0.5 };
    if (len(mix) > 0.3) dir = unit(mix);
  }
  const hand = handLenPx && handLenPx > palmLen * 1.3 && handLenPx < palmLen * 3.5 ? handLenPx : palmLen / KNUCKLE_SHARE;
  return add(wrist, scaleVec(dir, hand));
}

// ---------- person mask ----------

/** Person probability at a frame pixel. A mask that covers only part of the frame reads 0 outside it. */
export function maskValue(mask: SegMask, x: number, y: number, frameW: number, frameH: number): number {
  const r = mask.rect;
  const mx = Math.round(((x - (r?.x ?? 0)) / (r?.w ?? frameW)) * mask.width - 0.5);
  const my = Math.round(((y - (r?.y ?? 0)) / (r?.h ?? frameH)) * mask.height - 0.5);
  if (mx < 0 || my < 0 || mx >= mask.width || my >= mask.height) return 0;
  return mask.data[my * mask.width + mx];
}

/** Grey value at a frame pixel, from the nearest pixel inside the patch (flat outside it, so no false edge). */
export function greyAt(patch: GreyPatch, x: number, y: number): number {
  const px = clamp(Math.round(x) - patch.x, 0, patch.width - 1);
  const py = clamp(Math.round(y) - patch.y, 0, patch.height - 1);
  return patch.data[py * patch.width + px];
}

/** A whole frame of grey pixels as a patch (simulations and tools). */
export function wholeFrame(data: Uint8ClampedArray, width: number, height: number): GreyPatch {
  return { x: 0, y: 0, width, height, data };
}

/**
 * Top of the head inside a column band, from the person mask, refined to the strongest edge in
 * the grey frame. Returns the vertex point, or null when the mask has no clear head there.
 */
export function vertexFromMask(
  mask: SegMask,
  grey: GreyPatch | null,
  frameW: number,
  frameH: number,
  head: Vec,
  headWidth: number,
): Vec | null {
  const half = Math.max(4, headWidth * 0.32);
  const x0 = Math.max(0, Math.floor(head.x - half));
  const x1 = Math.min(frameW - 1, Math.ceil(head.x + half));
  const yStart = Math.min(frameH - 1, Math.round(head.y));
  const yStop = Math.max(0, Math.round(head.y - headWidth * 2.2));
  const tops: Array<{ x: number; y: number }> = [];
  for (let x = x0; x <= x1; x += Math.max(1, Math.round((x1 - x0) / 24))) {
    let top: number | null = null;
    let gap = 0;
    for (let y = yStart; y >= yStop; y--) {
      if (maskValue(mask, x, y, frameW, frameH) >= 0.5) {
        top = y;
        gap = 0;
      } else if (top != null && ++gap > 3) break;
    }
    if (top != null) tops.push({ x, y: top });
  }
  if (tops.length < 3) return null;
  // Highest point, ignoring the odd stray hair: 15th percentile of the column tops.
  const yTop = quantile(
    tops.map((p) => p.y),
    0.15,
  );
  const near = tops.reduce((best, p) => (Math.abs(p.y - yTop) < Math.abs(best.y - yTop) ? p : best), tops[0]);
  let y = yTop;
  if (grey) {
    // The mask edge is soft (computed at 256 px). Snap to the strongest light/dark step nearby.
    // A centred difference peaks on the two rows either side of a sharp edge: take the middle
    // of the run of equal peaks, and +0.5 turns a row index into the edge's image coordinate.
    let bestGrad = 0;
    let first = -1;
    let last = -1;
    const reach = Math.max(3, Math.round(headWidth * 0.12));
    const cx = Math.round(near.x);
    for (let yy = Math.max(1, Math.round(y - reach)); yy <= Math.min(frameH - 2, Math.round(y + reach)); yy++) {
      let g = 0;
      for (let dx = -2; dx <= 2; dx++) {
        const xx = clamp(cx + dx, 0, frameW - 1);
        g += Math.abs(greyAt(grey, xx, yy - 1) - greyAt(grey, xx, yy + 1));
      }
      if (g > bestGrad) {
        bestGrad = g;
        first = yy;
        last = yy;
      } else if (g === bestGrad && last === yy - 1) {
        last = yy;
      }
    }
    if (bestGrad / 5 > 16 && first >= 0) y = (first + last) / 2 + 0.5;
  }
  return { x: near.x, y };
}

/** Spread between the 10th and 90th percentiles: a hold test that one noisy frame cannot break. */
export function spread1090(values: number[]): number {
  if (values.length < 2) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return quantile(sorted, 0.9) - quantile(sorted, 0.1);
}

/**
 * Rear edge of a foot on the ground (the back of the heel) from the mask: among the lowest mask
 * rows of the foot, the pixel furthest back towards `backDir`. Falls back to null.
 */
export function heelBackFromMask(
  mask: SegMask,
  frameW: number,
  frameH: number,
  heel: Vec,
  toe: Vec,
  backDir: Vec,
): Vec | null {
  const footLen = Math.max(8, dist(heel, toe));
  const cx = (heel.x + toe.x) / 2;
  const cy = Math.max(heel.y, toe.y);
  const x0 = Math.max(0, Math.floor(cx - footLen * 1.2));
  const x1 = Math.min(frameW - 1, Math.ceil(cx + footLen * 1.2));
  const y0 = Math.max(0, Math.floor(cy - footLen * 0.6));
  const y1 = Math.min(frameH - 1, Math.ceil(cy + footLen * 0.5));
  // Lowest foot row in the box.
  let bottom = -1;
  for (let y = y1; y >= y0 && bottom < 0; y--) {
    for (let x = x0; x <= x1; x += 2) {
      if (maskValue(mask, x, y, frameW, frameH) >= 0.5) {
        bottom = y;
        break;
      }
    }
  }
  if (bottom < 0) return null;
  // Within a band just above the ground contact, the point furthest along backDir.
  const band = Math.max(3, footLen * 0.18);
  let best: Vec | null = null;
  let bestScore = -Infinity;
  for (let y = Math.max(y0, Math.round(bottom - band)); y <= bottom; y++) {
    for (let x = x0; x <= x1; x++) {
      if (maskValue(mask, x, y, frameW, frameH) < 0.5) continue;
      const s = x * backDir.x + y * backDir.y;
      if (s > bestScore) {
        bestScore = s;
        best = { x, y: bottom };
      }
    }
  }
  return best;
}

/** Robust summary of repeated readings: median and spread. */
export function summarise(values: number[]): { median: number; spread: number; n: number } | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const median = quantile(sorted, 0.5);
  const spread = quantile(sorted, 0.75) - quantile(sorted, 0.25);
  return { median, spread, n: values.length };
}
