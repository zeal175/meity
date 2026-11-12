"use client";

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { FrameTick } from "./frames";
import { poseCentre } from "./filters";
import { dist } from "./geometry";
import type { MotionBlob, MotionSample } from "./motion";
import type { GreyPatch, Keypoint, Pose, Rect, SegMask } from "./types";
import type { ZoomAsk, ZoomLook } from "./zoom";
import type { PreciseFrame } from "../tests/types";

/**
 * The native pose path, an Android prototype (docs/native-pose.md). The NativePose plugin owns
 * the camera. CameraX draws the preview behind the transparent WebView and feeds MediaPipe
 * tasks-vision 1.2.2, the npm package's release, with the same .task models, on XNNPACK threads
 * or the GPU delegate. This file is the JS end: the switch, start and stop, and the plugin's
 * frame events turned into the ticks and poses the capture screen and the analyzers already read.
 */

/** Where the live pose model runs: MediaPipe WASM in the WebView, or the native plugin. */
export type PoseBackend = "webview" | "native-cpu" | "native-gpu";
export type NativeDelegate = "CPU" | "GPU";

/** Tests the native path is wired up for so far. */
const NATIVE_TESTS: ReadonlySet<string> = new Set(["sit-ups"]);
const BACKEND_KEY = "athletevision.poseBackend.v1";
const LANDMARKS = 33;
const ROOT_CLASS = "av-native-camera";
const STYLE_ID = "av-native-camera-style";
/** How long stopClip may take to hand back the MP4 before the attempt goes on without it. */
const CLIP_STOP_MS = 5000;

/** While the native preview runs, everything above it in the WebView must let it show through. */
const STYLES = `
html.${ROOT_CLASS}, html.${ROOT_CLASS} body { background: transparent !important; }
html.${ROOT_CLASS} body::before { display: none !important; }
html.${ROOT_CLASS} body > *:not(.capture) { visibility: hidden !important; }
.capture.is-native, .capture.is-native .capture-media { background: transparent !important; }
.capture.is-native video { visibility: hidden !important; }
`;

/** A rectangle of the WebView in CSS pixels, with the pixel ratio to place native views. */
export interface NativeRect {
  x: number;
  y: number;
  width: number;
  height: number;
  dpr: number;
}

export interface NativeStartOptions {
  facing?: "environment" | "user";
  model?: "lite" | "full";
  delegate?: NativeDelegate;
  numPoses?: number;
  minDetection?: number;
  minPresence?: number;
  minTracking?: number;
  /** Most frames a second the model runs; 0 means every frame the camera delivers. */
  maxFps?: number;
  rect?: NativeRect;
  /** Load the closer-look models now (tests whose plan prefers a pose: sit-ups). */
  zoom?: boolean;
  /** Bind the camera's video recorder, so startClip can save the attempt. */
  clip?: boolean;
  /** Grey-difference blobs on each frame (sprint, medicine ball). */
  motion?: boolean;
  /** How many low-resolution frames to keep for the evidence still. 0 keeps none. */
  keyFrames?: number;
  keyFrameGapMs?: number;
}

interface RawMotion {
  energy: number;
  gw: number;
  gh: number;
  sx: number;
  sy: number;
  blobs?: MotionBlob[];
}

interface RawZoom {
  follow: boolean;
  x: number;
  y: number;
  s: number;
  inferMs: number;
  poses: number[][];
}

interface RawFrame {
  session: number;
  seq: number;
  /** Capture time in ms on the phone's elapsedRealtime clock. */
  captureRt: number;
  /** When the event left the native main thread, same clock. */
  sentRt: number;
  width: number;
  height: number;
  prepMs: number;
  /** Full frame plus the closer look. */
  inferMs: number;
  fullMs: number;
  /** False on the frames the full-frame model skipped while following. */
  full: boolean;
  camMs: number;
  luma: number;
  delegate: NativeDelegate;
  /** Per pose 33 × [x, y, z, v]: frame pixels, z scaled like x, v = min(visibility, presence). */
  poses: number[][];
  motion?: RawMotion;
  zoom?: RawZoom;
}

interface SnapshotResult {
  data: string;
  width: number;
  height: number;
  captureRt: number;
}

interface NativePosePlugin {
  isAvailable(): Promise<{ available: boolean; abi: string; cores: number }>;
  start(options: NativeStartOptions): Promise<{ session: number; model: string; delegate: NativeDelegate; cores: number; clip: boolean }>;
  stop(): Promise<void>;
  setRate(options: { fps: number }): Promise<void>;
  layout(options: NativeRect): Promise<void>;
  setZoom(options: { mode: "follow" | "search" | "none"; x?: number; y?: number; s?: number }): Promise<void>;
  snapshot(options?: { quality?: number; viewX?: number; viewY?: number; viewW?: number; viewH?: number; dpr?: number }): Promise<SnapshotResult>;
  precise(options: {
    x: number;
    y: number;
    w: number;
    h: number;
    greyX?: number;
    greyY?: number;
    greyW?: number;
    greyH?: number;
  }): Promise<{
    inferMs: number;
    poses: number[][];
    mask: string;
    maskW: number;
    maskH: number;
    cropX: number;
    cropY: number;
    cropW: number;
    cropH: number;
    grey?: string;
    greyX?: number;
    greyY?: number;
    greyW?: number;
    greyH?: number;
  }>;
  keyFrame(options: { captureRt: number }): Promise<SnapshotResult>;
  startClip(options?: { audio?: boolean }): Promise<{ started: boolean }>;
  stopClip(): Promise<{ path?: string }>;
  detectImage(options: {
    data: string;
    model?: "lite" | "full";
    numPoses?: number;
  }): Promise<{ width: number; height: number; inferMs: number; poses: number[][] }>;
  addListener(event: "frame", listener: (frame: RawFrame) => void): Promise<PluginListenerHandle>;
  addListener(event: "error", listener: (error: { message: string }) => void): Promise<PluginListenerHandle>;
}

const NativePose = registerPlugin<NativePosePlugin>("NativePose");

/** True in an Android shell that was built with the plugin (debug builds with nativePose=true). */
export function nativePoseBuilt(): boolean {
  try {
    return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("NativePose");
  } catch {
    return false;
  }
}

let leftover: Promise<void> | null = null;

/**
 * Stops a native camera an earlier page left running. When the WebView reloads, the old page's
 * cleanup never runs and the plugin keeps the camera, so the next camera (native or the WebView's)
 * fails as "busy in another app". Runs once per page; await it before opening any camera.
 */
export function releaseLeftoverCamera(): Promise<void> {
  if (!leftover) {
    leftover = nativePoseBuilt()
      ? NativePose.stop().then(
          () => undefined,
          () => undefined,
        )
      : Promise.resolve();
  }
  return leftover;
}

/** The native path can run this test: live camera, a test it is wired for, a shell that has it. */
export function nativePoseFor(code: string, source: "camera" | "file"): boolean {
  return source === "camera" && NATIVE_TESTS.has(code) && nativePoseBuilt();
}

export function storedBackend(): PoseBackend {
  try {
    const value = typeof localStorage === "undefined" ? null : localStorage.getItem(BACKEND_KEY);
    return value === "native-cpu" || value === "native-gpu" ? value : "webview";
  } catch {
    return "webview";
  }
}

export function storeBackend(backend: PoseBackend): void {
  try {
    localStorage.setItem(BACKEND_KEY, backend);
  } catch {
    // Storage blocked: the choice lasts until the screen closes.
  }
}

/** The switch steps through WebView → native CPU → native GPU. */
export function nextBackend(backend: PoseBackend): PoseBackend {
  return backend === "webview" ? "native-cpu" : backend === "native-cpu" ? "native-gpu" : "webview";
}

export function backendDelegate(backend: PoseBackend): NativeDelegate {
  return backend === "native-gpu" ? "GPU" : "CPU";
}

/** A stage element's box for the native preview. */
export function rectOf(element: Element): NativeRect {
  const box = element.getBoundingClientRect();
  return { x: box.left, y: box.top, width: box.width, height: box.height, dpr: window.devicePixelRatio || 1 };
}

/** One analysed camera frame, in the shapes the capture screen uses for the WebView path. */
export interface NativeFrame {
  tick: FrameTick;
  /** The full-frame model's poses; empty on the frames it skipped while the zoom follows. */
  poses: Pose[];
  /** Model time for this frame: full frame plus closer look, as the WebView path counts it. */
  inferMs: number;
  /** Frame copy plus models. */
  workMs: number;
  /** Mean brightness of the frame, 0..255. */
  luma: number;
  /** Time from the previous analysed capture: the camera's frame interval while the model keeps up. */
  cameraMs: number;
  delegate: NativeDelegate;
  motion: MotionSample | null;
  /** The crop the plugin ran on this frame (setZoom), for ZoomAssist.apply. */
  zoom: ZoomLook | null;
}

/** A decoded JPEG from the plugin. */
export interface NativeStill {
  image: HTMLImageElement;
  width: number;
  height: number;
}

function toPoses(raw: number[][] | undefined): Pose[] {
  const poses: Pose[] = [];
  for (const flat of raw ?? []) {
    if (flat.length < LANDMARKS * 4) continue;
    const kp: Keypoint[] = new Array(LANDMARKS);
    for (let i = 0; i < LANDMARKS; i++) {
      const j = i * 4;
      kp[i] = { x: flat[j], y: flat[j + 1], z: flat[j + 2], v: flat[j + 3] };
    }
    poses.push({ kp });
  }
  return poses;
}

function toMotion(raw: RawMotion | undefined): MotionSample | null {
  if (!raw) return null;
  return { energy: raw.energy, blobs: raw.blobs ?? [], gw: raw.gw, gh: raw.gh, sx: raw.sx, sy: raw.sy };
}

function toZoom(raw: RawZoom | undefined): ZoomLook | null {
  if (!raw) return null;
  return { follow: raw.follow, square: { x: raw.x, y: raw.y, s: raw.s }, poses: toPoses(raw.poses) };
}

function decodeBytes(base64: string): Uint8Array {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

async function jpegImage(data: string, width: number, height: number): Promise<NativeStill> {
  const image = new Image();
  image.src = `data:image/jpeg;base64,${data}`;
  await image.decode();
  return { image, width, height };
}

function addStyles(): void {
  if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = STYLES;
  document.head.appendChild(style);
}

/**
 * One native camera session. Frame times are mapped onto performance.now(), the clock the
 * countdown's GO time uses. The offset is the smallest (receipt − send) gap seen so far, so a busy
 * main thread delays a frame's arrival but not its time.
 */
export class NativeCamera {
  delegate: NativeDelegate = "CPU";
  /** True when the camera bound its video recorder (start with clip), so startClip can record. */
  clip = false;
  private session = -1;
  private stopped = false;
  private offset = Infinity;
  private lastT = -Infinity;
  /** The zoom last sent, so an unchanged follow square is not sent again on every frame. */
  private zoomKey = "none";
  private readonly handles: PluginListenerHandle[] = [];
  private frameListener: ((frame: NativeFrame) => void) | null = null;
  private errorListener: ((message: string) => void) | null = null;

  async start(options: NativeStartOptions): Promise<void> {
    addStyles();
    document.documentElement.classList.add(ROOT_CLASS);
    try {
      await releaseLeftoverCamera();
      await this.listen(NativePose.addListener("frame", (raw) => this.receive(raw)));
      await this.listen(NativePose.addListener("error", (error) => this.errorListener?.(error.message)));
      if (this.stopped) return;
      const started = await NativePose.start(options);
      this.session = started.session;
      this.delegate = started.delegate;
      this.clip = !!started.clip;
      // Stopped while the camera was opening: the plugin already dropped this session's frames.
      if (this.stopped) void NativePose.stop().catch(() => undefined);
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  /** Calls `listener` for every analysed frame. Returns a function that stops the calls. */
  onFrame(listener: (frame: NativeFrame) => void): () => void {
    this.frameListener = listener;
    return () => {
      if (this.frameListener === listener) this.frameListener = null;
    };
  }

  onError(listener: (message: string) => void): () => void {
    this.errorListener = listener;
    return () => {
      if (this.errorListener === listener) this.errorListener = null;
    };
  }

  /** At most `fps` model runs a second; 0 for every camera frame. */
  setRate(fps: number): void {
    if (!this.stopped) void NativePose.setRate({ fps }).catch(() => undefined);
  }

  /** Keeps the native preview on the stage after a resize or a turn of the phone. */
  layout(rect: NativeRect): void {
    if (!this.stopped) void NativePose.layout(rect).catch(() => undefined);
  }

  /**
   * The crop ZoomAssist planned for the next frame. A search runs once; a follow square stays
   * until changed, so it is only sent when it moves.
   */
  setZoom(ask: ZoomAsk | null): void {
    if (this.stopped) return;
    const key = ask ? `${ask.follow ? "follow" : "search"} ${ask.square.x} ${ask.square.y} ${ask.square.s}` : "none";
    if (key === this.zoomKey && (!ask || ask.follow)) return;
    this.zoomKey = key;
    const call = ask
      ? NativePose.setZoom({ mode: ask.follow ? "follow" : "search", x: ask.square.x, y: ask.square.y, s: ask.square.s })
      : NativePose.setZoom({ mode: "none" });
    void call.catch(() => undefined);
  }

  /** Full model, person mask and grey patch for one crop of the latest frame. */
  async precise(crop: Rect, grey: Rect | null, athlete: Pose | null): Promise<{ frame: PreciseFrame | null; inferMs: number }> {
    const result = await NativePose.precise({
      x: Math.round(crop.x),
      y: Math.round(crop.y),
      w: Math.round(crop.w),
      h: Math.round(crop.h),
      greyX: grey ? Math.round(grey.x) : 0,
      greyY: grey ? Math.round(grey.y) : 0,
      greyW: grey ? Math.round(grey.w) : 0,
      greyH: grey ? Math.round(grey.h) : 0,
    });
    const poses = toPoses(result.poses);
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
    const maskBytes = result.mask ? decodeBytes(result.mask) : null;
    const mask: SegMask | null = maskBytes
      ? {
          width: result.maskW,
          height: result.maskH,
          data: Float32Array.from(maskBytes, (v) => v / 255),
          rect: { x: result.cropX, y: result.cropY, w: result.cropW, h: result.cropH },
        }
      : null;
    let greyPatch: GreyPatch | null = null;
    if (result.grey && result.greyW && result.greyH) {
      greyPatch = {
        x: result.greyX ?? 0,
        y: result.greyY ?? 0,
        width: result.greyW,
        height: result.greyH,
        data: new Uint8ClampedArray(decodeBytes(result.grey)),
      };
    }
    return { frame: { pose: poses[index] ?? null, mask, grey: greyPatch }, inferMs: result.inferMs };
  }

  /** The ring frame nearest this performance.now() time. */
  async keyFrame(t: number): Promise<NativeStill | null> {
    if (!Number.isFinite(this.offset)) return null;
    try {
      const shot = await NativePose.keyFrame({ captureRt: t - this.offset });
      return await jpegImage(shot.data, shot.width, shot.height);
    } catch {
      return null;
    }
  }

  /** A square of the on-screen preview, in CSS pixels of the stage, for the calibration loupe. */
  async previewPatch(viewX: number, viewY: number, viewW: number, viewH: number): Promise<HTMLImageElement | null> {
    try {
      const shot = await NativePose.snapshot({ viewX, viewY, viewW, viewH, dpr: window.devicePixelRatio || 1, quality: 80 });
      return (await jpegImage(shot.data, shot.width, shot.height)).image;
    } catch {
      return null;
    }
  }

  /** Starts the attempt's MP4. False when this session has no recorder. */
  async startClip(audio: boolean): Promise<boolean> {
    if (this.stopped || !this.clip) return false;
    try {
      const result = await NativePose.startClip({ audio });
      return !!result.started;
    } catch {
      return false;
    }
  }

  /** The recorded MP4, or null when this attempt saved no clip. */
  async stopClip(): Promise<Blob | null> {
    try {
      const stopped = NativePose.stopClip();
      const timeout = new Promise<{ path?: string }>((resolve) => window.setTimeout(() => resolve({}), CLIP_STOP_MS));
      const result = await Promise.race([stopped, timeout]);
      if (!result.path) return null;
      const response = await fetch(Capacitor.convertFileSrc(result.path));
      if (!response.ok) return null;
      const blob = await response.blob();
      return blob.size ? new Blob([blob], { type: "video/mp4" }) : null;
    } catch {
      return null;
    }
  }

  /** The newest analysed frame as a decoded image, for the evidence still. */
  async snapshot(): Promise<NativeStill | null> {
    if (this.stopped) return null;
    try {
      const shot = await NativePose.snapshot({ quality: 85 });
      return await jpegImage(shot.data, shot.width, shot.height);
    } catch {
      return null;
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.frameListener = null;
    this.errorListener = null;
    document.documentElement.classList.remove(ROOT_CLASS);
    const handles = this.handles.splice(0);
    await NativePose.stop().catch(() => undefined);
    for (const handle of handles) await handle.remove().catch(() => undefined);
  }

  /** Keeps a listener for stop() to remove, or removes it now if stop() already ran. */
  private async listen(pending: Promise<PluginListenerHandle>): Promise<void> {
    const handle = await pending;
    if (this.stopped) await handle.remove().catch(() => undefined);
    else this.handles.push(handle);
  }

  private receive(raw: RawFrame): void {
    if (this.stopped || raw.session !== this.session) return;
    const now = performance.now();
    this.offset = Math.min(this.offset, now - raw.sentRt);
    // Strictly increasing, like the WebView's frame callback times.
    const t = Math.max(raw.captureRt + this.offset, this.lastT + 0.01);
    this.lastT = t;
    this.delegate = raw.delegate;
    this.frameListener?.({
      tick: { t, mediaTime: t / 1000, width: raw.width, height: raw.height, dropped: 0 },
      poses: toPoses(raw.poses),
      inferMs: raw.inferMs,
      workMs: raw.prepMs + raw.inferMs,
      luma: raw.luma,
      cameraMs: raw.camMs,
      delegate: raw.delegate,
      motion: toMotion(raw.motion),
      zoom: toZoom(raw.zoom),
    });
  }
}

/**
 * Runs one picture through the native model (IMAGE mode, CPU), for checking that both paths give
 * the same landmarks on the same frames. `data` is a JPEG or PNG data URL.
 */
export async function nativeDetectImage(data: string, model: "lite" | "full" = "lite", numPoses = 1): Promise<{ poses: Pose[]; inferMs: number; width: number; height: number }> {
  const result = await NativePose.detectImage({ data, model, numPoses });
  return { poses: toPoses(result.poses), inferMs: result.inferMs, width: result.width, height: result.height };
}
