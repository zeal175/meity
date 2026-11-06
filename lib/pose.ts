import type { Point } from "./measure";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

export interface PoseTracker {
  detect(video: HTMLVideoElement, timestamp: number): Point[] | null;
  close(): void;
}

export async function createPoseTracker(preferCpu = false): Promise<PoseTracker> {
  const vision = await import("@mediapipe/tasks-vision");
  const fileset = await vision.FilesetResolver.forVisionTasks(WASM);
  const options = (delegate: "GPU" | "CPU") => ({
    baseOptions: { modelAssetPath: MODEL, delegate },
    runningMode: "VIDEO" as const,
    numPoses: 1,
  });

  type Landmarker = Awaited<ReturnType<typeof vision.PoseLandmarker.createFromOptions>>;
  let landmarker: Landmarker;
  if (preferCpu) {
    try {
      landmarker = await vision.PoseLandmarker.createFromOptions(fileset, options("CPU"));
    } catch {
      landmarker = await vision.PoseLandmarker.createFromOptions(fileset, options("GPU"));
    }
  } else {
    try {
      landmarker = await vision.PoseLandmarker.createFromOptions(fileset, options("GPU"));
    } catch {
      landmarker = await vision.PoseLandmarker.createFromOptions(fileset, options("CPU"));
    }
  }

  return {
    detect(video, timestamp) {
      const result = landmarker.detectForVideo(video, timestamp);
      const landmarks = result.landmarks[0];
      if (!landmarks) return null;
      return landmarks.map((point: { x: number; y: number; visibility?: number }) => ({
        x: point.x,
        y: point.y,
        visibility: point.visibility ?? 0,
      }));
    },
    close() {
      landmarker.close();
    },
  };
}
