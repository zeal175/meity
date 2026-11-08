/** Landmark shape used by CameraView's MediaPipe overlay (height AI capture). */
export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}
