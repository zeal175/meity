"use client";

import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { FrameTick } from "./frames";
import type { Keypoint, Pose } from "./types";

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
  inferMs: number;
  camMs: number;
  luma: number;
  delegate: NativeDelegate;
  /** Per pose 33 × [x, y, z, v]: frame pixels, z scaled like x, v = min(visibility, presence). */
  poses: number[][];
}

interface NativePosePlugin {
  isAvailable(): Promise<{ available: boolean; abi: string; cores: number }>;
  start(options: NativeStartOptions): Promise<{ session: number; model: string; delegate: NativeDelegate; cores: number }>;
  stop(): Promise<void>;
  setRate(options: { fps: number }): Promise<void>;
  layout(options: NativeRect): Promise<void>;
  snapshot(options?: { quality?: number }): Promise<{ data: string; width: number; height: number; captureRt: number }>;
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
  poses: Pose[];
  /** Model time for this frame. */
  inferMs: number;
  /** Frame copy plus model. */
  workMs: number;
  /** Mean brightness of the frame, 0..255. */
  luma: number;
  /** Time from the previous analysed capture: the camera's frame interval while the model keeps up. */
  cameraMs: number;
  delegate: NativeDelegate;
}

function toPoses(raw: number[][]): Pose[] {
  const poses: Pose[] = [];
  for (const flat of raw) {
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
  private session = -1;
  private stopped = false;
  private offset = Infinity;
  private lastT = -Infinity;
  private readonly handles: PluginListenerHandle[] = [];
  private frameListener: ((frame: NativeFrame) => void) | null = null;
  private errorListener: ((message: string) => void) | null = null;

  async start(options: NativeStartOptions): Promise<void> {
    addStyles();
    document.documentElement.classList.add(ROOT_CLASS);
    try {
      this.handles.push(await NativePose.addListener("frame", (raw) => this.receive(raw)));
      this.handles.push(await NativePose.addListener("error", (error) => this.errorListener?.(error.message)));
      if (this.stopped) return;
      const started = await NativePose.start(options);
      this.session = started.session;
      this.delegate = started.delegate;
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

  /** The newest analysed frame as a decoded image, for the evidence still. */
  async snapshot(): Promise<{ image: HTMLImageElement; width: number; height: number } | null> {
    if (this.stopped) return null;
    try {
      const shot = await NativePose.snapshot({ quality: 85 });
      const image = new Image();
      image.src = `data:image/jpeg;base64,${shot.data}`;
      await image.decode();
      return { image, width: shot.width, height: shot.height };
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
