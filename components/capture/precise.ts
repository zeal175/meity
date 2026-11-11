"use client";

import type { PreciseFrame } from "@/lib/tests/types";
import { ANCHOR, type GreyFrame } from "@/lib/vision/anchor";
import type { FrameTick } from "@/lib/vision/frames";
import { poseBox, poseCentre } from "@/lib/vision/filters";
import { clamp, dist } from "@/lib/vision/geometry";
import type { PoseEngine } from "@/lib/vision/runtime";
import type { GreyPatch, Pose, Rect } from "@/lib/vision/types";

/**
 * Frame helpers for the capture screen's model calls: what the live model reads, and the
 * precise look (full model + person mask) on a crop around the athlete.
 */

/**
 * Long side of the picture the full model gets in a precise look. The model reads a 256 px crop
 * of the person, so a bigger picture only costs time and a bigger mask to copy back.
 */
export const PRECISE_SIDE = 512;
/** The CPU model copies every pixel it is given: above this, live frames are shrunk first. */
const LIVE_CPU_SIDE = 720;

/** The athlete with room above the head and around the hands and feet, or the whole frame. */
export function preciseCrop(athlete: Pose | null, w: number, h: number): Rect {
  const whole = { x: 0, y: 0, w, h };
  if (!athlete) return whole;
  const b = poseBox(athlete, 0.3);
  const size = Math.max(b.x1 - b.x0, b.y1 - b.y0);
  if (!Number.isFinite(size) || size < 24) return whole;
  const x0 = Math.max(0, Math.floor(b.x0 - size * 0.25));
  const x1 = Math.min(w, Math.ceil(b.x1 + size * 0.25));
  const y0 = Math.max(0, Math.floor(b.y0 - size * 0.3));
  const y1 = Math.min(h, Math.ceil(b.y1 + size * 0.2));
  if (x1 - x0 < 48 || y1 - y0 < 48) return whole;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function sized(canvas: HTMLCanvasElement | null, w: number, h: number): HTMLCanvasElement {
  const c = canvas ?? document.createElement("canvas");
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return c;
}

let modelCanvas: HTMLCanvasElement | null = null;
let greyCanvas: HTMLCanvasElement | null = null;
let liveCanvas: HTMLCanvasElement | null = null;

/**
 * Full model + mask on one frame, matched to the tracked athlete. The model sees the crop around
 * the athlete at PRECISE_SIDE px (keypoints and mask come back in frame pixels). Grey pixels come
 * at full resolution, and only for the rectangle the analyzer asked for (height: the head), not
 * for the whole frame.
 */
export function preciseLook(
  engine: PoseEngine,
  video: HTMLVideoElement,
  tick: FrameTick,
  athlete: Pose | null,
  greyRect: Rect | null,
  wholeFrame: boolean,
): PreciseFrame | null {
  const crop = wholeFrame ? { x: 0, y: 0, w: tick.width, h: tick.height } : preciseCrop(athlete, tick.width, tick.height);
  const k = Math.min(1, PRECISE_SIDE / Math.max(crop.w, crop.h));
  modelCanvas = sized(modelCanvas, Math.max(1, Math.round(crop.w * k)), Math.max(1, Math.round(crop.h * k)));
  const g = modelCanvas.getContext("2d");
  if (!g) return null;
  let result;
  try {
    g.drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, modelCanvas.width, modelCanvas.height);
    result = engine.detect(modelCanvas, crop.w, crop.h);
  } catch {
    return null;
  }
  const poses: Pose[] = result.poses.map((pose) => ({ kp: pose.kp.map((p) => ({ ...p, x: p.x + crop.x, y: p.y + crop.y })) }));
  let index = 0;
  if (athlete && poses.length > 1) {
    const c = poseCentre(athlete);
    let best = Infinity;
    poses.forEach((pose, i) => {
      const d = dist(poseCentre(pose), c);
      if (d < best) {
        best = d;
        index = i;
      }
    });
  }
  const mask = result.masks[index] ?? null;
  return {
    pose: poses[index] ?? null,
    mask: mask ? { ...mask, rect: crop } : null,
    grey: greyRect ? greyPatch(video, greyRect, tick.width, tick.height) : null,
  };
}

/** Full-resolution grey pixels of one rectangle of the frame. */
export function greyPatch(video: HTMLVideoElement, rect: Rect, frameW: number, frameH: number): GreyPatch | null {
  const x = clamp(Math.floor(rect.x), 0, frameW - 1);
  const y = clamp(Math.floor(rect.y), 0, frameH - 1);
  const w = clamp(Math.ceil(rect.x + rect.w), x + 1, frameW) - x;
  const h = clamp(Math.ceil(rect.y + rect.h), y + 1, frameH) - y;
  greyCanvas = sized(greyCanvas, w, h);
  const g = greyCanvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  try {
    g.drawImage(video, x, y, w, h, 0, 0, w, h);
    const rgba = g.getImageData(0, 0, w, h).data;
    const data = new Uint8ClampedArray(w * h);
    for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    return { x, y, width: w, height: h, data };
  } catch {
    return null;
  }
}

let anchorCanvas: HTMLCanvasElement | null = null;

/** The whole frame in grey at work size (lib/vision/anchor.ts), for finding the marks again. */
export function greyFrame(video: HTMLVideoElement, frameW: number, frameH: number): GreyFrame | null {
  const k = Math.min(1, ANCHOR.workLongSide / Math.max(frameW, frameH));
  const w = Math.round(frameW * k);
  const h = Math.round(frameH * k);
  if (!w || !h) return null;
  anchorCanvas = sized(anchorCanvas, w, h);
  const g = anchorCanvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  try {
    g.drawImage(video, 0, 0, w, h);
    const rgba = g.getImageData(0, 0, w, h).data;
    const data = new Uint8ClampedArray(w * h);
    for (let i = 0, j = 0; i < data.length; i++, j += 4) data[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    return { width: w, height: h, data, scale: w / frameW };
  } catch {
    return null;
  }
}

/** What the live model reads: the video itself, or a smaller copy for the CPU model on big frames. */
export function liveSource(video: HTMLVideoElement, w: number, h: number, delegate: PoseEngine["delegate"]): TexImageSource {
  const long = Math.max(w, h);
  if (delegate !== "CPU" || long <= LIVE_CPU_SIDE) return video;
  const k = 640 / long;
  liveCanvas = sized(liveCanvas, Math.round(w * k), Math.round(h * k));
  const g = liveCanvas.getContext("2d");
  if (!g) return video;
  g.drawImage(video, 0, 0, liveCanvas.width, liveCanvas.height);
  return liveCanvas;
}
