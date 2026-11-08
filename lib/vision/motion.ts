"use client";

/**
 * Cheap motion sensing by frame differencing on a small grey copy of the frame. Used where a
 * runner or ball is too small for pose: first movement at the start line, the runner's torso
 * at the finish, the ball after release.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MotionBlob {
  /** Bounding box in video pixels. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Centroid in video pixels. */
  cx: number;
  cy: number;
  /** Moving pixels in the sample grid. */
  area: number;
  /** Centroid of the upper 55% of the blob: the torso of a runner. */
  torsoX: number;
}

export interface MotionSample {
  /** Fraction of sample pixels that changed, inside the region (0..1). */
  energy: number;
  blobs: MotionBlob[];
  /** Sample grid width/height and the factor back to video pixels. */
  gw: number;
  gh: number;
  sx: number;
  sy: number;
}

export class MotionSensor {
  private canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  private ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
  private prev: Uint8Array | null = null;
  private grey: Uint8Array | null = null;
  private mask: Uint8Array | null = null;
  private labels: Int32Array | null = null;
  private gw = 0;
  private gh = 0;
  private region: Rect | null = null;

  /** width of the sample grid; height follows the region's aspect. */
  constructor(private sampleWidth = 192, private threshold = 22) {}

  reset(): void {
    this.prev = null;
  }

  /**
   * Samples `region` (video pixels) of the source. A region change resets the history.
   */
  sample(source: CanvasImageSource, region: Rect, minBlobArea = 6): MotionSample | null {
    const gw = Math.max(16, Math.round(Math.min(this.sampleWidth, region.w)));
    const gh = Math.max(12, Math.round((region.h / region.w) * gw));
    if (!this.canvas || gw !== this.gw || gh !== this.gh || !sameRect(region, this.region)) {
      this.gw = gw;
      this.gh = gh;
      this.region = { ...region };
      if (typeof OffscreenCanvas !== "undefined") this.canvas = new OffscreenCanvas(gw, gh);
      else {
        const c = document.createElement("canvas");
        c.width = gw;
        c.height = gh;
        this.canvas = c;
      }
      this.canvas.width = gw;
      this.canvas.height = gh;
      this.ctx = this.canvas.getContext("2d", { willReadFrequently: true }) as
        | CanvasRenderingContext2D
        | OffscreenCanvasRenderingContext2D
        | null;
      this.prev = null;
      this.grey = new Uint8Array(gw * gh);
      this.mask = new Uint8Array(gw * gh);
      this.labels = new Int32Array(gw * gh);
    }
    const ctx = this.ctx;
    if (!ctx || !this.grey || !this.mask || !this.labels) return null;
    ctx.drawImage(source, region.x, region.y, region.w, region.h, 0, 0, gw, gh);
    const rgba = ctx.getImageData(0, 0, gw, gh).data;
    const grey = this.grey;
    for (let i = 0, j = 0; i < grey.length; i++, j += 4) {
      grey[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    }
    const prev = this.prev;
    this.prev = Uint8Array.from(grey);
    if (!prev) return { energy: 0, blobs: [], gw, gh, sx: region.w / gw, sy: region.h / gh };

    // Threshold the difference, then a 3×3 majority pass to drop sensor noise.
    const raw = this.mask;
    let changed = 0;
    for (let i = 0; i < grey.length; i++) {
      const d = grey[i] - prev[i];
      raw[i] = d > this.threshold || d < -this.threshold ? 1 : 0;
    }
    const clean = new Uint8Array(grey.length);
    for (let y = 1; y < gh - 1; y++) {
      for (let x = 1; x < gw - 1; x++) {
        const i = y * gw + x;
        const n =
          raw[i - gw - 1] + raw[i - gw] + raw[i - gw + 1] +
          raw[i - 1] + raw[i] + raw[i + 1] +
          raw[i + gw - 1] + raw[i + gw] + raw[i + gw + 1];
        if (n >= 4) {
          clean[i] = 1;
          changed++;
        }
      }
    }
    const sx = region.w / gw;
    const sy = region.h / gh;
    const blobs = labelBlobs(clean, this.labels, gw, gh, minBlobArea).map((b) => ({
      x0: region.x + b.x0 * sx,
      y0: region.y + b.y0 * sy,
      x1: region.x + (b.x1 + 1) * sx,
      y1: region.y + (b.y1 + 1) * sy,
      cx: region.x + (b.cx + 0.5) * sx,
      cy: region.y + (b.cy + 0.5) * sy,
      area: b.area,
      torsoX: region.x + (b.torsoX + 0.5) * sx,
    }));
    return { energy: changed / (gw * gh), blobs, gw, gh, sx, sy };
  }
}

function sameRect(a: Rect, b: Rect | null): boolean {
  return !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
}

interface GridBlob {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  area: number;
  torsoX: number;
}

/** 4-connected components with a stack (no recursion). Largest first. */
function labelBlobs(mask: Uint8Array, labels: Int32Array, w: number, h: number, minArea: number): GridBlob[] {
  labels.fill(0);
  const blobs: GridBlob[] = [];
  const stack: number[] = [];
  let next = 1;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue;
    const id = next++;
    labels[start] = id;
    stack.push(start);
    let x0 = w, y0 = h, x1 = 0, y1 = 0, sx = 0, sy = 0, area = 0;
    const members: number[] = [];
    while (stack.length) {
      const i = stack.pop()!;
      members.push(i);
      const x = i % w;
      const y = (i - x) / w;
      area++;
      sx += x;
      sy += y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (x > 0 && mask[i - 1] && !labels[i - 1]) { labels[i - 1] = id; stack.push(i - 1); }
      if (x < w - 1 && mask[i + 1] && !labels[i + 1]) { labels[i + 1] = id; stack.push(i + 1); }
      if (y > 0 && mask[i - w] && !labels[i - w]) { labels[i - w] = id; stack.push(i - w); }
      if (y < h - 1 && mask[i + w] && !labels[i + w]) { labels[i + w] = id; stack.push(i + w); }
    }
    if (area < minArea) continue;
    const cut = y0 + (y1 - y0) * 0.55;
    let tx = 0;
    let tn = 0;
    for (const i of members) {
      const y = Math.floor(i / w);
      if (y <= cut) {
        tx += i % w;
        tn++;
      }
    }
    blobs.push({ x0, y0, x1, y1, cx: sx / area, cy: sy / area, area, torsoX: tn ? tx / tn : sx / area });
  }
  return blobs.sort((a, b) => b.area - a.area);
}

/**
 * Merges blobs whose boxes are close: a running body often splits into arm/leg pieces.
 * `gap` is in video pixels.
 */
export function mergeBlobs(blobs: MotionBlob[], gap: number): MotionBlob[] {
  const out: MotionBlob[] = [];
  const used = new Array(blobs.length).fill(false);
  for (let i = 0; i < blobs.length; i++) {
    if (used[i]) continue;
    let cur = { ...blobs[i] };
    let wx = cur.torsoX * cur.area;
    let changed = true;
    used[i] = true;
    while (changed) {
      changed = false;
      for (let j = 0; j < blobs.length; j++) {
        if (used[j]) continue;
        const b = blobs[j];
        const near =
          b.x0 <= cur.x1 + gap && b.x1 >= cur.x0 - gap && b.y0 <= cur.y1 + gap && b.y1 >= cur.y0 - gap;
        if (!near) continue;
        used[j] = true;
        changed = true;
        const area = cur.area + b.area;
        wx += b.torsoX * b.area;
        cur = {
          x0: Math.min(cur.x0, b.x0),
          y0: Math.min(cur.y0, b.y0),
          x1: Math.max(cur.x1, b.x1),
          y1: Math.max(cur.y1, b.y1),
          cx: (cur.cx * cur.area + b.cx * b.area) / area,
          cy: (cur.cy * cur.area + b.cy * b.area) / area,
          area,
          torsoX: wx / area,
        };
      }
    }
    out.push(cur);
  }
  return out.sort((a, b) => b.area - a.area);
}
