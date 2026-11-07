import type { Point } from "./measure";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
const FULL_MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";

export interface PoseTracker {
  detect(video: HTMLVideoElement, timestamp: number): Point[] | null;
  close(): void;
}

export async function createPoseTracker(preferCpu = false): Promise<PoseTracker> {
  const vision = await import("@mediapipe/tasks-vision");
  const fileset = await vision.FilesetResolver.forVisionTasks(WASM);
  const options = (delegate: "GPU" | "CPU", modelAssetPath: string) => ({
    baseOptions: { modelAssetPath, delegate },
    runningMode: "VIDEO" as const,
    numPoses: 1,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });

  type Landmarker = Awaited<ReturnType<typeof vision.PoseLandmarker.createFromOptions>>;
  let landmarker: Landmarker | null = null;
  const delegates: Array<"GPU" | "CPU"> = preferCpu ? ["CPU", "GPU"] : ["GPU", "CPU"];
  let lastError: unknown = null;
  for (const modelAssetPath of [FULL_MODEL, MODEL]) {
    for (const delegate of delegates) {
      try {
        landmarker = await vision.PoseLandmarker.createFromOptions(fileset, options(delegate, modelAssetPath));
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!lastError) break;
  }
  if (lastError || !landmarker!) throw lastError ?? new Error("Pose model could not be loaded.");

  return {
    detect(video, timestamp) {
      const result = landmarker!.detectForVideo(video, timestamp);
      const landmarks = result.landmarks[0];
      if (!landmarks) return null;
      return landmarks.map((point: { x: number; y: number; visibility?: number; presence?: number }) => ({
        x: point.x,
        y: point.y,
        visibility: point.visibility ?? 0,
        presence: point.presence ?? 0,
      }));
    },
    close() {
      landmarker!.close();
    },
  };
}
