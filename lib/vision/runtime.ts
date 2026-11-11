"use client";

import type { Keypoint, Pose, SegMask } from "./types";

/**
 * The one place that loads MediaPipe. Everything comes from /mediapipe inside the app bundle
 * (copied by scripts/sync-mediapipe.mjs), so pose tracking works with no network.
 */
const BASE = "/mediapipe";
const MODELS = {
  lite: `${BASE}/pose_landmarker_lite.task`,
  full: `${BASE}/pose_landmarker_full.task`,
} as const;

export type PoseModel = keyof typeof MODELS;
export type RunningMode = "VIDEO" | "IMAGE";
export type Delegate = "GPU" | "CPU";

export interface PoseEngineOptions {
  model: PoseModel;
  mode: RunningMode;
  numPoses?: number;
  segmentation?: boolean;
  /** Delegate to try first. Default GPU, or CPU with preferCpu. */
  delegate?: Delegate;
  preferCpu?: boolean;
  /** Only `delegate`: fail instead of falling back to the other, so each one can be timed on its own. */
  strict?: boolean;
  minDetection?: number;
  minPresence?: number;
  minTracking?: number;
  /** Separate instance name, for a second VIDEO engine with the same settings (VIDEO graphs keep per-stream state). */
  slot?: string;
}

export interface PoseDetection {
  poses: Pose[];
  /** One mask per pose when segmentation is on. */
  masks: SegMask[];
  inferenceMs: number;
}

export interface PoseEngine {
  readonly model: PoseModel;
  readonly mode: RunningMode;
  readonly delegate: Delegate;
  /** Width/height are the source's pixel size; keypoints come back in those pixels. */
  detect(source: TexImageSource, width: number, height: number, timestampMs?: number): PoseDetection;
  close(): void;
}

type Vision = typeof import("@mediapipe/tasks-vision");
// PoseLandmarker has a private constructor, so take the instance type from the class name.
type Landmarker = import("@mediapipe/tasks-vision").PoseLandmarker;
type Landmark = import("@mediapipe/tasks-vision").NormalizedLandmark;
type Fileset = Awaited<ReturnType<Vision["FilesetResolver"]["forVisionTasks"]>>;

let visionPromise: Promise<Vision> | null = null;
let filesetPromise: Promise<Fileset> | null = null;
// MediaPipe's loader uses globals while it boots, so tasks are created one at a time.
let createQueue: Promise<unknown> = Promise.resolve();
const engines = new Map<string, Promise<PoseEngine>>();
/** Cache key of each engine handed out, so one engine can be released on its own. */
const keys = new Map<PoseEngine, string>();

function firstDelegate(options: PoseEngineOptions): Delegate {
  return options.delegate ?? (options.preferCpu ? "CPU" : "GPU");
}

function loadVision(): Promise<Vision> {
  if (!visionPromise) visionPromise = import("@mediapipe/tasks-vision");
  return visionPromise;
}

async function loadFileset(): Promise<Fileset> {
  if (!filesetPromise) {
    filesetPromise = loadVision().then((vision) => vision.FilesetResolver.forVisionTasks(BASE));
    filesetPromise.catch(() => {
      filesetPromise = null;
    });
  }
  return filesetPromise;
}

function keyOf(options: PoseEngineOptions): string {
  return [
    options.model,
    options.mode,
    options.numPoses ?? 1,
    options.segmentation ? "mask" : "nomask",
    firstDelegate(options),
    options.strict ? "only" : "",
    options.slot ?? "",
  ].join("|");
}

/** Returns a cached engine for these options, creating it on first use. */
export function getPoseEngine(options: PoseEngineOptions): Promise<PoseEngine> {
  const key = keyOf(options);
  let engine = engines.get(key);
  if (!engine) {
    engine = createPoseEngine(options);
    engines.set(key, engine);
    engine.then(
      (made) => keys.set(made, key),
      () => engines.delete(key),
    );
  }
  return engine;
}

/** Closes one engine and drops it from the cache, e.g. the slower delegate once the phone is timed. */
export function releasePoseEngine(engine: PoseEngine): void {
  const key = keys.get(engine);
  if (key != null) {
    keys.delete(engine);
    engines.delete(key);
  }
  engine.close();
}

/** Frees every cached engine (GPU memory). Safe to call when leaving the capture flow. */
export async function releasePoseEngines(): Promise<void> {
  const all = [...engines.values()];
  engines.clear();
  keys.clear();
  for (const pending of all) {
    try {
      (await pending).close();
    } catch {
      // Already failed or closed.
    }
  }
}

export function createPoseEngine(options: PoseEngineOptions): Promise<PoseEngine> {
  const run = createQueue.then(() => build(options));
  createQueue = run.catch(() => undefined);
  return run;
}

async function build(options: PoseEngineOptions): Promise<PoseEngine> {
  const vision = await loadVision();
  const fileset = await loadFileset();
  const first = firstDelegate(options);
  const delegates: Delegate[] = options.strict ? [first] : [first, first === "GPU" ? "CPU" : "GPU"];
  let lastError: unknown = null;

  for (const delegate of delegates) {
    let landmarker: Landmarker | null = null;
    const canvas = glCanvas();
    try {
      landmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODELS[options.model], delegate },
        canvas,
        runningMode: options.mode,
        numPoses: options.numPoses ?? 1,
        minPoseDetectionConfidence: options.minDetection ?? 0.45,
        minPosePresenceConfidence: options.minPresence ?? 0.45,
        minTrackingConfidence: options.minTracking ?? 0.45,
        outputSegmentationMasks: options.segmentation ?? false,
      });
      const engine = wrap(landmarker, options, delegate, canvas);
      warmUp(engine);
      return engine;
    } catch (error) {
      lastError = error;
      try {
        landmarker?.close();
      } catch {
        // ignore
      }
      loseContext(canvas);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("The pose model could not be loaded on this phone.");
}

/**
 * The canvas MediaPipe would make for itself (same rule as its own: OffscreenCanvas, except on
 * Safari before 17), made here so that closing an engine can free its WebGL context at once.
 * Phones allow only a few live WebGL contexts, and a lost one stops its engine.
 */
function glCanvas(): HTMLCanvasElement | OffscreenCanvas | undefined {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const safari = ua.includes("Safari") && !ua.includes("Chrome");
  const version = /Version\/(\d+).*Safari/.exec(ua);
  if (typeof OffscreenCanvas !== "undefined" && (!safari || (version != null && Number(version[1]) >= 17))) {
    return new OffscreenCanvas(1, 1);
  }
  return typeof document === "undefined" ? undefined : document.createElement("canvas");
}

function loseContext(canvas: HTMLCanvasElement | OffscreenCanvas | undefined): void {
  if (!canvas) return;
  try {
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    // No context was made, or it is already gone.
  }
}

/** First inference compiles GPU shaders; doing it now keeps that cost out of a live attempt. */
function warmUp(engine: PoseEngine): void {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#777";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  engine.detect(canvas, canvas.width, canvas.height);
}

function wrap(
  landmarker: Landmarker,
  options: PoseEngineOptions,
  delegate: Delegate,
  canvas: HTMLCanvasElement | OffscreenCanvas | undefined,
): PoseEngine {
  let lastTs = 0;
  let offset = 0;
  let closed = false;

  return {
    model: options.model,
    mode: options.mode,
    delegate,
    detect(source, width, height, timestampMs) {
      if (closed) return { poses: [], masks: [], inferenceMs: 0 };
      const started = performance.now();
      let result: ReturnType<Landmarker["detect"]>;
      if (options.mode === "VIDEO") {
        // The video graph needs strictly increasing timestamps, even across attempts or files.
        const raw = Math.round(timestampMs ?? started);
        if (raw + offset <= lastTs) offset = lastTs + 1 - raw;
        lastTs = raw + offset;
        result = landmarker.detectForVideo(source, lastTs);
      } else {
        result = landmarker.detect(source);
      }
      const poses: Pose[] = (result.landmarks ?? []).map((points: Landmark[]) => ({
        kp: points.map(
          (point: Landmark): Keypoint => ({
            x: point.x * width,
            y: point.y * height,
            z: (point.z ?? 0) * width,
            v: Math.min(point.visibility ?? 0, point.presence ?? 1),
          }),
        ),
      }));
      const masks: SegMask[] = [];
      for (const mask of result.segmentationMasks ?? []) {
        try {
          masks.push({ width: mask.width, height: mask.height, data: mask.getAsFloat32Array().slice() });
        } finally {
          mask.close();
        }
      }
      return { poses, masks, inferenceMs: performance.now() - started };
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        landmarker.close();
      } finally {
        loseContext(canvas);
      }
    },
  };
}
