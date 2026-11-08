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
  preferCpu?: boolean;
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
    options.preferCpu ? "cpu" : "gpu",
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
    engine.catch(() => engines.delete(key));
  }
  return engine;
}

/** Frees every cached engine (GPU memory). Safe to call when leaving the capture flow. */
export async function releasePoseEngines(): Promise<void> {
  const all = [...engines.values()];
  engines.clear();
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
  const delegates: Delegate[] = options.preferCpu ? ["CPU", "GPU"] : ["GPU", "CPU"];
  let lastError: unknown = null;

  for (const delegate of delegates) {
    let landmarker: Landmarker | null = null;
    try {
      landmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODELS[options.model], delegate },
        runningMode: options.mode,
        numPoses: options.numPoses ?? 1,
        minPoseDetectionConfidence: options.minDetection ?? 0.45,
        minPosePresenceConfidence: options.minPresence ?? 0.45,
        minTrackingConfidence: options.minTracking ?? 0.45,
        outputSegmentationMasks: options.segmentation ?? false,
      });
      const engine = wrap(landmarker, options, delegate);
      warmUp(engine);
      return engine;
    } catch (error) {
      lastError = error;
      try {
        landmarker?.close();
      } catch {
        // ignore
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error("The pose model could not be loaded on this phone.");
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

function wrap(landmarker: Landmarker, options: PoseEngineOptions, delegate: Delegate): PoseEngine {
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
      landmarker.close();
    },
  };
}
