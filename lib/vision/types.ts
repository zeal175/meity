/** Shared vision types. Keypoints are in video pixels so every angle and distance is aspect-correct. */

export interface Vec {
  x: number;
  y: number;
}

export interface Keypoint extends Vec {
  /** Relative depth from the model, roughly in the same units as x. */
  z: number;
  /** min(visibility, presence), 0..1. Occluded joints are still returned with a low score. */
  v: number;
}

export interface Pose {
  kp: Keypoint[];
}

export interface PoseFrame {
  /** Milliseconds on a monotonic clock: capture time for the camera, media time for a file. */
  t: number;
  width: number;
  height: number;
  poses: Pose[];
}

/** A rectangle of the frame in video pixels. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SegMask {
  width: number;
  height: number;
  /** Person probability per pixel, row-major, 0..1. */
  data: Float32Array;
  /** The part of the frame the mask covers, in video pixels. Absent: the whole frame. */
  rect?: Rect;
}

/** Greyscale pixels of one rectangle of the frame, at full resolution. */
export interface GreyPatch {
  /** Top-left corner of the patch in video pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/** BlazePose landmark indices (33 points). 19/20 are the index-finger knuckles, not the tips. */
export const LM = {
  nose: 0,
  leftEye: 2,
  rightEye: 5,
  leftEar: 7,
  rightEar: 8,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftPinky: 17,
  rightPinky: 18,
  leftIndex: 19,
  rightIndex: 20,
  leftThumb: 21,
  rightThumb: 22,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftFoot: 31,
  rightFoot: 32,
} as const;

export type SideName = "left" | "right";

export interface SideIndex {
  ear: number;
  shoulder: number;
  elbow: number;
  wrist: number;
  index: number;
  hip: number;
  knee: number;
  ankle: number;
  heel: number;
  foot: number;
}

export const SIDES: Record<SideName, SideIndex> = {
  left: {
    ear: LM.leftEar,
    shoulder: LM.leftShoulder,
    elbow: LM.leftElbow,
    wrist: LM.leftWrist,
    index: LM.leftIndex,
    hip: LM.leftHip,
    knee: LM.leftKnee,
    ankle: LM.leftAnkle,
    heel: LM.leftHeel,
    foot: LM.leftFoot,
  },
  right: {
    ear: LM.rightEar,
    shoulder: LM.rightShoulder,
    elbow: LM.rightElbow,
    wrist: LM.rightWrist,
    index: LM.rightIndex,
    hip: LM.rightHip,
    knee: LM.rightKnee,
    ankle: LM.rightAnkle,
    heel: LM.rightHeel,
    foot: LM.rightFoot,
  },
};

/** Skeleton edges drawn on the overlay. */
export const BONES: Array<[number, number]> = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [27, 29], [29, 31], [27, 31],
  [24, 26], [26, 28], [28, 30], [30, 32], [28, 32],
  [15, 19], [16, 20], [0, 7], [0, 8],
];
