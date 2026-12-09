import type { ClipRecorder } from "@/lib/media";
import type { Analyzer, Painter } from "@/lib/tests/types";
import type { FrameTick } from "@/lib/vision/frames";
import type { NativeCamera } from "@/lib/vision/nativePose";
import type { Pose } from "@/lib/vision/types";
import { canvasPainter, drawSkeleton } from "./overlay";

export interface RingFrame {
  t: number;
  canvas: HTMLCanvasElement;
}

/** The newest camera frame, sized in the pixels the poses use. */
export interface LiveImage {
  image: CanvasImageSource;
  width: number;
  height: number;
}

/** Long side of the kept frames; 640 px keeps a 40-frame ring under ~40 MB in portrait. */
export const RING_LONG_SIDE = 640;
/** At 60 fps every other frame is enough for an evidence still, and the ring covers twice as long. */
export const RING_MIN_GAP_MS = 30;

/** The native camera's recording, behind the same interface as the WebView's MediaRecorder clip. */
export function nativeClip(cam: NativeCamera): ClipRecorder {
  return { type: "video/mp4", stop: () => cam.stopClip() };
}

let lumaCanvas: HTMLCanvasElement | null = null;

/** Mean brightness 0..255 from a 32×18 copy of the frame. */
export function meanLuma(video: HTMLVideoElement): number | null {
  if (!video.videoWidth) return null;
  if (!lumaCanvas) {
    lumaCanvas = document.createElement("canvas");
  }
  lumaCanvas.width = 32;
  lumaCanvas.height = 18;
  const g = lumaCanvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  try {
    g.drawImage(video, 0, 0, 32, 18);
    const data = g.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    return sum / (data.length / 4);
  } catch {
    return null;
  }
}

/** Keeps the last few frames at low resolution so the decisive one can be shown afterwards. */
export function keepRingFrame(
  ring: RingFrame[],
  index: { current: number },
  size: number,
  gapMs: number,
  video: HTMLVideoElement,
  tick: FrameTick,
) {
  const newest = index.current > 0 ? ring[(index.current - 1) % size] : null;
  if (newest && tick.t - newest.t < Math.max(RING_MIN_GAP_MS, gapMs) && tick.t >= newest.t) return;
  const scale = Math.min(1, RING_LONG_SIDE / Math.max(1, tick.width, tick.height));
  const w = Math.round(tick.width * scale);
  const h = Math.round(tick.height * scale);
  let slot = ring[index.current % size];
  if (!slot) {
    slot = { t: 0, canvas: document.createElement("canvas") };
    ring[index.current % size] = slot;
  }
  if (slot.canvas.width !== w) slot.canvas.width = w;
  if (slot.canvas.height !== h) slot.canvas.height = h;
  slot.canvas.getContext("2d")?.drawImage(video, 0, 0, w, h);
  slot.t = tick.t;
  index.current += 1;
}

/** The marking loupe: a circle with the picture `picture` draws in it, and a crosshair. */
export function paintLoupe(canvas: HTMLCanvasElement, picture: (g: CanvasRenderingContext2D, size: number) => void) {
  const g = canvas.getContext("2d");
  if (!g) return;
  const size = canvas.width;
  g.clearRect(0, 0, size, size);
  g.save();
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = "#000";
  g.fillRect(0, 0, size, size);
  picture(g, size);
  g.strokeStyle = "#fbbf24";
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(size / 2, size / 2 - 18);
  g.lineTo(size / 2, size / 2 - 5);
  g.moveTo(size / 2, size / 2 + 5);
  g.lineTo(size / 2, size / 2 + 18);
  g.moveTo(size / 2 - 18, size / 2);
  g.lineTo(size / 2 - 5, size / 2);
  g.moveTo(size / 2 + 5, size / 2);
  g.lineTo(size / 2 + 18, size / 2);
  g.stroke();
  g.restore();
}

/** Evidence still: the decisive frame (or the last one) with the analyzer's marks drawn on it. */
export function renderKeyFrame(
  live: LiveImage | null,
  ring: ReadonlyArray<{ t: number; canvas: CanvasImageSource }>,
  at: number | null,
  analyzer: Analyzer | null,
  athlete: Pose | null,
): string | null {
  if (!live || !live.width || !live.height) return null;
  const srcW = live.width;
  const srcH = live.height;
  let source: CanvasImageSource = live.image;
  let frameT: number | null = null;
  let fromRing = false;
  if (at != null && ring.length) {
    let best: { t: number; canvas: CanvasImageSource } | null = null;
    for (const frame of ring) if (!best || Math.abs(frame.t - at) < Math.abs(best.t - at)) best = frame;
    if (best && Math.abs(best.t - at) < 400) {
      source = best.canvas;
      frameT = best.t;
      fromRing = true;
    }
  }
  const scale = Math.min(1, 960 / Math.max(srcW, srcH));
  const w = Math.round(srcW * scale);
  const h = Math.round(srcH * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (!g) return null;
  try {
    g.drawImage(source, 0, 0, w, h);
  } catch {
    return null;
  }
  const painter: Painter = canvasPainter(g, { scale, ox: 0, oy: 0, w, h }, 1);
  if (athlete && !fromRing) drawSkeleton(painter, athlete, "good");
  try {
    analyzer?.draw?.(painter, frameT ?? Number.MAX_SAFE_INTEGER);
  } catch {
    // Annotations are optional.
  }
  try {
    return canvas.toDataURL("image/jpeg", 0.82);
  } catch {
    return null;
  }
}
