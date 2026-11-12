"use client";

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { GreyFrame } from "./anchor";
import type { FrameTick } from "./frames";
import { poseCentre } from "./filters";
import { clamp } from "./geometry";
import type { MotionBlob, MotionSample } from "./motion";
import { NativeDelegateChooser, type DelegateSwitch } from "./nativeDelegate";
import type { GreyPatch, Keypoint, Pose, Rect, SegMask } from "./types";
import type { ZoomAsk, ZoomLook } from "./zoom";
import type { PreciseFrame } from "../tests/types";

/**
 * The native pose path on Android (docs/native-pose.md). The NativePose plugin owns the camera.
 * CameraX draws the preview behind the transparent WebView and feeds MediaPipe tasks-vision 1.2.2,
 * the npm package's release, with the same .task models, on XNNPACK threads or the GPU delegate.
 * This file is the JS end: start and stop, the plugin's frame events turned into the ticks, poses
 * and readings the capture screen and the analyzers already read, and the asks that go with them
 * (precise looks, grey pictures for the marks, evidence frames).
 */

/**
 * Where the live pose model runs: MediaPipe WASM in the WebView, or the native plugin on the
 * delegate timed fastest on this phone ("native", lib/vision/nativeDelegate.ts) or on a fixed one
 * (the debug builds' engine switch).
 */
export type PoseBackend = "webview" | "native" | "native-cpu" | "native-gpu";
export type NativeDelegate = "CPU" | "GPU";

const BACKEND_KEY = "athletevision.poseBackend.v1";
const LANDMARKS = 33;
const ROOT_CLASS = "av-native-camera";
const STYLE_ID = "av-native-camera-style";
/** How long stopClip may take to hand back the MP4 before the attempt goes on without it. */
const CLIP_STOP_MS = 5000;
/** A grey picture asked for and not sent within this long is asked for again. */
const GREY_RETRY_MS = 1000;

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
  /** "none": no pose model at all (sprint reads motion only). */
  model?: "lite" | "full" | "none";
  /** "auto": the delegate timed fastest on this phone, timed between attempts if not yet. */
  delegate?: NativeDelegate | "auto";
  /** With "auto": true while an attempt is on, when nothing is timed and the model is not moved. */
  busy?: () => boolean;
  numPoses?: number;
  minDetection?: number;
  minPresence?: number;
  minTracking?: number;
  /** Most frames a second the model runs; 0 means every frame the camera delivers. */
  maxFps?: number;
  rect?: NativeRect;
  /** Long side of the analysis frame: 1280 for height (the plan's cameraLongSide), else 640. */
  analysisLong?: number;
  /** Load the closer-look models now (tests whose plan prefers a pose: sit-ups). */
  zoom?: boolean;
  /** Load the full model for precise looks now (height, sit and reach, broad jump). */
  precise?: boolean;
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

interface RawGrey {
  width: number;
  height: number;
  scale: number;
  /** 8-bit grey, row-major, base64. */
  data: string;
}

interface RawPrecise {
  failed?: boolean;
  inferMs?: number;
  /** The person nearest the tracked athlete: 33 × [x, y, z, v] in frame pixels. */
  pose?: number[];
  /** That person's mask over the crop (x, y, w, h in frame pixels), 8-bit, base64. */
  mask?: { data: string; width: number; height: number; x: number; y: number; w: number; h: number };
  grey?: { x: number; y: number; width: number; height: number; data: string };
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
  /** Everything the frame cost on the plugin's worker: copy, models, precise look, grey copy. */
  workMs?: number;
  /** False on the frames the full-frame model skipped while following. */
  full: boolean;
  camMs: number;
  luma: number;
  delegate: NativeDelegate;
  /** Per pose 33 × [x, y, z, v]: frame pixels, z scaled like x, v = min(visibility, presence). */
  poses: number[][];
  motion?: RawMotion;
  zoom?: RawZoom;
  grey?: RawGrey;
  precise?: RawPrecise;
}

interface SnapshotResult {
  data: string;
  width: number;
  height: number;
  captureRt: number;
  /** Where a frame patch starts, in frame pixels. */
  x?: number;
  y?: number;
}

/** NativePose.isAvailable: the shell, and the system build and app version the timed delegate is kept for. */
export interface NativeShellInfo {
  available: boolean;
  abi: string;
  cores: number;
  debug?: boolean;
  build?: string;
  version?: string;
}

/** What the plugin's start takes: the options without the JS-only ones, a delegate picked. */
type PluginStartOptions = Omit<NativeStartOptions, "delegate" | "busy"> & {
  delegate: NativeDelegate;
  /** Keep frames with somebody in view for a GPU check (setDelegate). */
  checkFrames?: boolean;
};

interface NativePosePlugin {
  isAvailable(): Promise<NativeShellInfo>;
  start(options: PluginStartOptions): Promise<{ session: number; model: string; delegate: NativeDelegate; cores: number; clip: boolean }>;
  stop(): Promise<void>;
  /** Moves the live model to the other delegate without touching the camera (lib/vision/nativeDelegate.ts). */
  setDelegate(options: { delegate: NativeDelegate; checkFrames: boolean }): Promise<DelegateSwitch>;
  setRate(options: { fps: number }): Promise<void>;
  layout(options: NativeRect): Promise<void>;
  setZoom(options: { mode: "follow" | "search" | "none"; x?: number; y?: number; s?: number }): Promise<void>;
  askGrey(): Promise<void>;
  setRing(options: { on: boolean }): Promise<void>;
  snapshot(options?: { quality?: number; frameX?: number; frameY?: number; frameW?: number; frameH?: number }): Promise<SnapshotResult>;
  precise(options: {
    x: number;
    y: number;
    w: number;
    h: number;
    greyX: number;
    greyY: number;
    greyW: number;
    greyH: number;
    cx?: number;
    cy?: number;
  }): Promise<void>;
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

/** True in an Android shell that was built with the plugin (nativePose=true, debug and release). */
export function nativePoseBuilt(): boolean {
  try {
    return Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("NativePose");
  } catch {
    return false;
  }
}

/** Set once the native path failed on this phone: the rest of this run uses the WebView. */
let nativeBroken = false;

/** The model would not load, or the camera sent no frames: later screens skip the native path. */
export function markNativeBroken(): void {
  nativeBroken = true;
}

let shellInfo: Promise<NativeShellInfo | null> | null = null;

/** The plugin's isAvailable, asked once; null without the plugin. */
export function nativeShellInfo(): Promise<NativeShellInfo | null> {
  if (!shellInfo) {
    shellInfo = nativePoseBuilt()
      ? NativePose.isAvailable().then(
          (result) => result,
          () => null,
        )
      : Promise.resolve(null);
  }
  return shellInfo;
}

/** True in a debug build of the Android shell, where the capture screen shows the engine switch. */
export function nativeDebugShell(): Promise<boolean> {
  return nativeShellInfo().then((info) => !!info?.debug);
}

/** What the timed delegate is remembered against: this system build (and its GPU driver) and app version. */
function phoneBuild(info: NativeShellInfo | null): string {
  const build = info?.build || (typeof navigator === "undefined" ? "" : navigator.userAgent);
  return `${build}|${info?.version ?? ""}`;
}

let leftover: Promise<void> | null = null;
/** The latest NativeCamera.stop(), so the next camera (native or the WebView's) opens after it. */
let stopping: Promise<void> = Promise.resolve();

/**
 * Stops a native camera an earlier page left running, and waits for one this page is stopping.
 * When the WebView reloads, the old page's cleanup never runs and the plugin keeps the camera, so
 * the next camera (native or the WebView's) fails as "busy in another app". Await it before
 * opening any camera.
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
  return Promise.all([leftover, stopping]).then(() => undefined);
}

/** The native path can run this screen: the live camera, in a shell that has it, on a phone where it works. */
export function nativePoseFor(source: "camera" | "file"): boolean {
  return source === "camera" && !nativeBroken && nativePoseBuilt();
}

/** The engine switch's last choice in a debug build; otherwise the delegate timed on this phone. */
export function storedBackend(): PoseBackend {
  try {
    const value = typeof localStorage === "undefined" ? null : localStorage.getItem(BACKEND_KEY);
    return value === "webview" || value === "native-cpu" || value === "native-gpu" ? value : "native";
  } catch {
    return "native";
  }
}

export function storeBackend(backend: PoseBackend): void {
  try {
    localStorage.setItem(BACKEND_KEY, backend);
  } catch {
    // Storage blocked: the choice lasts until the screen closes.
  }
}

/** The switch steps through native (timed) → native CPU → native GPU → WebView. */
export function nextBackend(backend: PoseBackend): PoseBackend {
  if (backend === "native") return "native-cpu";
  if (backend === "native-cpu") return "native-gpu";
  if (backend === "native-gpu") return "webview";
  return "native";
}

/** The delegate a backend opens the camera with: "auto" for the one timed on this phone. */
export function backendDelegate(backend: PoseBackend): NativeDelegate | "auto" {
  return backend === "native" ? "auto" : backend === "native-gpu" ? "GPU" : "CPU";
}

/** A stage element's box for the native preview. */
export function rectOf(element: Element): NativeRect {
  const box = element.getBoundingClientRect();
  return { x: box.left, y: box.top, width: box.width, height: box.height, dpr: window.devicePixelRatio || 1 };
}

/** A precise look the plugin ran on a frame, sent with that frame. */
export interface NativePrecise {
  /** Null when the look failed: nothing to look at, or the model threw (it is made again). */
  frame: PreciseFrame | null;
  inferMs: number;
}

/** One analysed camera frame, in the shapes the capture screen uses for the WebView path. */
export interface NativeFrame {
  tick: FrameTick;
  /** The full-frame model's poses; empty on the frames it skipped while the zoom follows. */
  poses: Pose[];
  /** Model time for this frame: full frame plus closer look, as the WebView path counts it. */
  inferMs: number;
  /** Everything the frame cost on the plugin's worker. */
  workMs: number;
  /** Mean brightness of the frame, 0..255. */
  luma: number;
  /** Time from the previous analysed capture: the camera's frame interval while the model keeps up. */
  cameraMs: number;
  delegate: NativeDelegate;
  motion: MotionSample | null;
  /** The crop the plugin ran on this frame (setZoom), for ZoomAssist.apply. */
  zoom: ZoomLook | null;
  /** This frame in grey at the marks' work size, on the frame after askGrey. */
  grey: GreyFrame | null;
  /** The precise look on this frame, on the frame after askPrecise. */
  precise: NativePrecise | null;
}

/** A decoded JPEG from the plugin. */
export interface NativeStill {
  image: HTMLImageElement;
  width: number;
  height: number;
}

function toPose(flat: number[] | undefined): Pose | null {
  if (!flat || flat.length < LANDMARKS * 4) return null;
  const kp: Keypoint[] = new Array(LANDMARKS);
  for (let i = 0; i < LANDMARKS; i++) {
    const j = i * 4;
    kp[i] = { x: flat[j], y: flat[j + 1], z: flat[j + 2], v: flat[j + 3] };
  }
  return { kp };
}

function toPoses(raw: number[][] | undefined): Pose[] {
  const poses: Pose[] = [];
  for (const flat of raw ?? []) {
    const pose = toPose(flat);
    if (pose) poses.push(pose);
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

function toGrey(raw: RawGrey | undefined): GreyFrame | null {
  if (!raw?.data || !raw.width || !raw.height) return null;
  const data = new Uint8ClampedArray(decodeBytes(raw.data));
  if (data.length !== raw.width * raw.height) return null;
  return { width: raw.width, height: raw.height, data, scale: raw.scale };
}

/** The same shapes components/capture/precise.ts preciseLook returns on the WebView path. */
function toPrecise(raw: RawPrecise | undefined): NativePrecise | null {
  if (!raw) return null;
  const inferMs = raw.inferMs ?? 0;
  if (raw.failed) return { frame: null, inferMs };
  let mask: SegMask | null = null;
  if (raw.mask?.data && raw.mask.width && raw.mask.height) {
    const bytes = decodeBytes(raw.mask.data);
    if (bytes.length === raw.mask.width * raw.mask.height) {
      mask = {
        width: raw.mask.width,
        height: raw.mask.height,
        data: Float32Array.from(bytes, (v) => v / 255),
        rect: { x: raw.mask.x, y: raw.mask.y, w: raw.mask.w, h: raw.mask.h },
      };
    }
  }
  let grey: GreyPatch | null = null;
  if (raw.grey?.data && raw.grey.width && raw.grey.height) {
    const data = new Uint8ClampedArray(decodeBytes(raw.grey.data));
    if (data.length === raw.grey.width * raw.grey.height) {
      grey = { x: raw.grey.x, y: raw.grey.y, width: raw.grey.width, height: raw.grey.height, data };
    }
  }
  return { frame: { pose: toPose(raw.pose), mask, grey }, inferMs };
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
  /** When the grey picture now on its way was asked for; -Infinity when none is. */
  private greyAskedAt = -Infinity;
  private readonly handles: PluginListenerHandle[] = [];
  private frameListener: ((frame: NativeFrame) => void) | null = null;
  private errorListener: ((message: string) => void) | null = null;
  /** With delegate "auto": times this phone's delegates and moves the model (lib/vision/nativeDelegate.ts). */
  private chooser: NativeDelegateChooser | null = null;
  private busy: () => boolean = () => false;
  private delegateListener: ((delegate: NativeDelegate, why: string) => void) | null = null;

  async start(options: NativeStartOptions): Promise<void> {
    addStyles();
    document.documentElement.classList.add(ROOT_CLASS);
    const { delegate: asked, busy, ...rest } = options;
    if (busy) this.busy = busy;
    try {
      await releaseLeftoverCamera();
      await this.listen(NativePose.addListener("frame", (raw) => this.receive(raw)));
      await this.listen(NativePose.addListener("error", (error) => this.errorListener?.(error.message)));
      let delegate: NativeDelegate = asked === "GPU" ? "GPU" : "CPU";
      if (asked === "auto" && rest.model !== "none") {
        const chooser = new NativeDelegateChooser(
          { setDelegate: (to, checkFrames) => this.switchDelegate(to, checkFrames) },
          phoneBuild(await nativeShellInfo()),
          { onDecided: (to, why) => this.delegateListener?.(to, why) },
        );
        this.chooser = chooser;
        delegate = chooser.first;
      }
      if (this.stopped) {
        this.chooser?.close();
        this.chooser = null;
        return;
      }
      let started: Awaited<ReturnType<NativePosePlugin["start"]>>;
      try {
        started = await NativePose.start({ ...rest, delegate, checkFrames: !!this.chooser?.timing });
      } catch (error) {
        // The GPU this phone was timed on no longer loads: the CPU, remembered from now on.
        const chooser = this.chooser;
        if (!chooser || delegate !== "GPU" || (error as { code?: unknown } | null)?.code !== "MODEL" || this.stopped) throw error;
        chooser.loadFailed(error instanceof Error ? error.message : String(error));
        started = await NativePose.start({ ...rest, delegate: "CPU", checkFrames: false });
      }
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

  /** Calls `listener` when this phone's delegate is decided (delegate "auto"), with the reason. */
  onDelegate(listener: (delegate: NativeDelegate, why: string) => void): () => void {
    this.delegateListener = listener;
    return () => {
      if (this.delegateListener === listener) this.delegateListener = null;
    };
  }

  private switchDelegate(delegate: NativeDelegate, checkFrames: boolean): Promise<DelegateSwitch> {
    if (this.stopped) return Promise.resolve({ delegate: this.delegate, ok: false, reason: "STOPPED" });
    return NativePose.setDelegate({ delegate, checkFrames });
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

  /** The next analysed frame carries the picture in grey (NativeFrame.grey), for the marks. */
  askGrey(): void {
    if (this.stopped) return;
    const now = performance.now();
    if (now - this.greyAskedAt < GREY_RETRY_MS) return;
    this.greyAskedAt = now;
    void NativePose.askGrey().catch(() => {
      this.greyAskedAt = -Infinity;
    });
  }

  /**
   * A precise look on the next analysed frame, sent with it as NativeFrame.precise: the full model
   * and the person mask on `crop`, and full-resolution grey pixels of `grey`, all in frame pixels.
   * The athlete picks the person when the model finds two. A newer ask replaces one not yet run.
   */
  askPrecise(crop: Rect, grey: Rect | null, athlete: Pose | null, frameW: number, frameH: number): void {
    if (this.stopped) return;
    let gx = 0;
    let gy = 0;
    let gw = 0;
    let gh = 0;
    if (grey && frameW > 0 && frameH > 0) {
      // The same rounding as components/capture/precise.ts greyPatch.
      gx = clamp(Math.floor(grey.x), 0, frameW - 1);
      gy = clamp(Math.floor(grey.y), 0, frameH - 1);
      gw = clamp(Math.ceil(grey.x + grey.w), gx + 1, frameW) - gx;
      gh = clamp(Math.ceil(grey.y + grey.h), gy + 1, frameH) - gy;
    }
    const centre = athlete ? poseCentre(athlete) : null;
    const known = centre && Number.isFinite(centre.x) && Number.isFinite(centre.y) ? centre : null;
    void NativePose.precise({
      x: Math.round(crop.x),
      y: Math.round(crop.y),
      w: Math.round(crop.w),
      h: Math.round(crop.h),
      greyX: gx,
      greyY: gy,
      greyW: gw,
      greyH: gh,
      ...(known ? { cx: known.x, cy: known.y } : {}),
    }).catch(() => undefined);
  }

  /** Keeps evidence frames from now on, starting empty (an attempt began), or stops keeping them. */
  setRing(on: boolean): Promise<void> {
    if (this.stopped) return Promise.resolve();
    return NativePose.setRing({ on }).catch(() => undefined);
  }

  /** The kept frame nearest this performance.now() time, with its own time. */
  async keyFrame(t: number): Promise<(NativeStill & { t: number }) | null> {
    if (this.stopped || !Number.isFinite(this.offset)) return null;
    try {
      const shot = await NativePose.keyFrame({ captureRt: t - this.offset });
      const still = await jpegImage(shot.data, shot.width, shot.height);
      return { ...still, t: shot.captureRt + this.offset };
    } catch {
      return null;
    }
  }

  /** Part of the newest analysed frame, in frame pixels, for the marking loupe. */
  async framePatch(x: number, y: number, w: number, h: number): Promise<(NativeStill & { x: number; y: number }) | null> {
    if (this.stopped) return null;
    try {
      const shot = await NativePose.snapshot({ frameX: x, frameY: y, frameW: w, frameH: h, quality: 80 });
      const still = await jpegImage(shot.data, shot.width, shot.height);
      return { ...still, x: shot.x ?? 0, y: shot.y ?? 0 };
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

  stop(): Promise<void> {
    if (this.stopped) return stopping;
    this.stopped = true;
    this.frameListener = null;
    this.errorListener = null;
    this.delegateListener = null;
    this.chooser?.close();
    this.chooser = null;
    document.documentElement.classList.remove(ROOT_CLASS);
    const handles = this.handles.splice(0);
    const done = (async () => {
      await NativePose.stop().catch(() => undefined);
      for (const handle of handles) await handle.remove().catch(() => undefined);
    })();
    stopping = done;
    return done;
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
    const poses = raw.poses ?? [];
    // Times the delegates between attempts on the full-frame model's own time, and moves the model.
    this.chooser?.report(raw.delegate, raw.full ? raw.fullMs : null, poses.length, this.busy());
    const grey = toGrey(raw.grey);
    if (raw.grey) this.greyAskedAt = -Infinity;
    this.frameListener?.({
      tick: { t, mediaTime: t / 1000, width: raw.width, height: raw.height, dropped: 0 },
      poses: toPoses(raw.poses),
      inferMs: raw.inferMs,
      workMs: raw.workMs ?? raw.prepMs + raw.inferMs,
      luma: raw.luma,
      cameraMs: raw.camMs,
      delegate: raw.delegate,
      motion: toMotion(raw.motion),
      zoom: toZoom(raw.zoom),
      grey,
      precise: toPrecise(raw.precise),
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
