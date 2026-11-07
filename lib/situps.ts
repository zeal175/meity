export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
}

export type SitUpPhase =
  | "ready"
  | "down"
  | "moving-up"
  | "contact"
  | "moving-down"
  | "no-pose";

export interface SitUpSnapshot {
  phase: SitUpPhase;
  validReps: number;
  invalidReps: number;
  trackedFrames: number;
  observedFrames: number;
  coverage: number;
}

const LANDMARK = {
  leftEar: 7,
  rightEar: 8,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
} as const;

const REQUIRED_VISIBILITY = 0.5;
const SMOOTHING = 0.35;
const MAX_CONTACT_DISTANCE_RATIO = 0.35;
const MAX_HAND_HEAD_DISTANCE_RATIO = 0.35;
export const SIT_UP_DURATION_MS = 45_000;

function distance(a: PoseLandmark, b: PoseLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function angle(a: PoseLandmark, vertex: PoseLandmark, c: PoseLandmark): number {
  const ax = a.x - vertex.x;
  const ay = a.y - vertex.y;
  const cx = c.x - vertex.x;
  const cy = c.y - vertex.y;
  const denominator = Math.hypot(ax, ay) * Math.hypot(cx, cy);
  if (!denominator) return 0;
  const cosine = Math.max(-1, Math.min(1, (ax * cx + ay * cy) / denominator));
  return (Math.acos(cosine) * 180) / Math.PI;
}

function visible(landmarks: PoseLandmark[], indices: number[]): boolean {
  return indices.every((index) => {
    const landmark = landmarks[index];
    return (
      landmark !== undefined &&
      Number.isFinite(landmark.x) &&
      Number.isFinite(landmark.y) &&
      Number.isFinite(landmark.z) &&
      (landmark.visibility ?? 0) >= REQUIRED_VISIBILITY
    );
  });
}

function smooth(previous: PoseLandmark[] | null, current: PoseLandmark[]): PoseLandmark[] {
  if (!previous) return current.map((landmark) => ({ ...landmark }));
  return current.map((landmark, index) => {
    const old = previous[index];
    if (!old) return { ...landmark };
    return {
      x: old.x + SMOOTHING * (landmark.x - old.x),
      y: old.y + SMOOTHING * (landmark.y - old.y),
      z: old.z + SMOOTHING * (landmark.z - old.z),
      visibility: old.visibility === undefined || landmark.visibility === undefined
        ? landmark.visibility ?? old.visibility
        : old.visibility + SMOOTHING * (landmark.visibility - old.visibility),
    };
  });
}

export class SitUpCounter {
  private phase: SitUpPhase = "ready";
  private validReps = 0;
  private invalidReps = 0;
  private trackedFrames = 0;
  private observedFrames = 0;
  private lastTimestamp = -1;
  private downSince: number | null = null;
  private cycleStartedAt: number | null = null;
  private floorShoulderY: number | null = null;
  private floorElbowY: number | null = null;
  private smoothedLandmarks: PoseLandmark[] | null = null;
  private side: "left" | "right" | null = null;

  reset(): SitUpSnapshot {
    this.phase = "ready";
    this.validReps = 0;
    this.invalidReps = 0;
    this.trackedFrames = 0;
    this.observedFrames = 0;
    this.lastTimestamp = -1;
    this.downSince = null;
    this.cycleStartedAt = null;
    this.floorShoulderY = null;
    this.floorElbowY = null;
    this.smoothedLandmarks = null;
    this.side = null;
    return this.snapshot();
  }

  snapshot(): SitUpSnapshot {
    return {
      phase: this.phase,
      validReps: this.validReps,
      invalidReps: this.invalidReps,
      trackedFrames: this.trackedFrames,
      observedFrames: this.observedFrames,
      coverage: this.observedFrames
        ? Math.round((this.trackedFrames / this.observedFrames) * 100)
        : 0,
    };
  }

  process(landmarks: PoseLandmark[] | null, timestampMs: number): SitUpSnapshot {
    if (!Number.isFinite(timestampMs) || timestampMs <= this.lastTimestamp) return this.snapshot();
    this.lastTimestamp = timestampMs;
    this.observedFrames += 1;

    if (!landmarks || landmarks.length < 33) {
      this.losePose();
      return this.snapshot();
    }

    const candidateSide = this.side ?? this.chooseSide(landmarks);
    if (!candidateSide) {
      this.losePose();
      return this.snapshot();
    }
    this.side = candidateSide;

    const indices = this.sideIndices(candidateSide);
    if (!visible(landmarks, indices)) {
      this.losePose();
      return this.snapshot();
    }

    this.trackedFrames += 1;
    this.smoothedLandmarks = smooth(this.smoothedLandmarks, landmarks);
    const points = this.points(this.smoothedLandmarks, candidateSide);
    const torsoLength = distance(points.shoulder, points.hip);
    if (torsoLength < 0.05) {
      this.losePose();
      return this.snapshot();
    }

    const hipAngle = angle(points.shoulder, points.hip, points.knee);
    const kneeAngle = angle(points.hip, points.knee, points.ankle);
    const elbowKneeDistance = distance(points.elbow, points.knee) / torsoLength;
    const handsNearNeck = this.handsNearNeck(this.smoothedLandmarks, torsoLength);
    const kneePositionValid = kneeAngle >= 55 && kneeAngle <= 100;
    const formReady = handsNearNeck && kneePositionValid;
    const onFloor =
      this.floorShoulderY !== null &&
      this.floorElbowY !== null &&
      Math.abs(points.shoulder.y - this.floorShoulderY) / torsoLength <= 0.2 &&
      Math.abs(points.elbow.y - this.floorElbowY) / torsoLength <= 0.25;

    if (
      (this.phase === "moving-up" || this.phase === "contact" || this.phase === "moving-down") &&
      !formReady
    ) {
      this.rejectFormCycle();
      this.phase = "ready";
      return this.snapshot();
    }

    switch (this.phase) {
      case "ready":
      case "no-pose":
        if (hipAngle >= 150 && formReady) {
          this.downSince ??= timestampMs;
          if (timestampMs - this.downSince >= 300) {
            this.floorShoulderY = points.shoulder.y;
            this.floorElbowY = points.elbow.y;
            this.phase = "down";
            this.downSince = null;
          }
        } else {
          this.downSince = null;
        }
        break;
      case "down":
        if (hipAngle <= 135) {
          this.phase = "moving-up";
          this.cycleStartedAt = timestampMs;
        }
        break;
      case "moving-up":
        if (
          hipAngle <= 125 &&
          elbowKneeDistance <= MAX_CONTACT_DISTANCE_RATIO &&
          formReady
        ) {
          this.phase = "contact";
        } else if (hipAngle >= 150) {
          this.rejectCycle(timestampMs);
          this.phase = "down";
        }
        break;
      case "contact":
        if (hipAngle >= 135) this.phase = "moving-down";
        break;
      case "moving-down":
        if (hipAngle >= 150 && onFloor) {
          if (this.cycleStartedAt !== null && timestampMs - this.cycleStartedAt >= 400) {
            this.validReps += 1;
          } else {
            this.invalidReps += 1;
          }
          this.phase = "down";
          this.cycleStartedAt = null;
        } else if (hipAngle <= 125 && !formReady) {
          this.rejectCycle(timestampMs);
          this.phase = "ready";
        }
        break;
    }
    return this.snapshot();
  }

  private losePose() {
    if (this.phase === "moving-up" || this.phase === "contact" || this.phase === "moving-down") {
      if (this.cycleStartedAt !== null && this.lastTimestamp - this.cycleStartedAt >= 250) {
        this.invalidReps += 1;
      }
    }
    this.phase = "no-pose";
    this.downSince = null;
    this.cycleStartedAt = null;
    this.smoothedLandmarks = null;
    this.side = null;
  }

  private rejectCycle(timestampMs: number) {
    if (this.cycleStartedAt !== null && timestampMs - this.cycleStartedAt >= 250) {
      this.invalidReps += 1;
    }
    this.cycleStartedAt = null;
  }

  private rejectFormCycle() {
    if (this.cycleStartedAt !== null) this.invalidReps += 1;
    this.cycleStartedAt = null;
  }

  private chooseSide(landmarks: PoseLandmark[]): "left" | "right" | null {
    const left = this.sideIndices("left");
    const right = this.sideIndices("right");
    const leftScore = left.reduce((score, index) => score + (landmarks[index]?.visibility ?? 0), 0);
    const rightScore = right.reduce((score, index) => score + (landmarks[index]?.visibility ?? 0), 0);
    const selected = leftScore >= rightScore ? "left" : "right";
    return visible(landmarks, this.sideIndices(selected)) ? selected : null;
  }

  private sideIndices(side: "left" | "right"): number[] {
    return side === "left"
      ? [
          LANDMARK.leftEar,
          LANDMARK.rightEar,
          LANDMARK.leftShoulder,
          LANDMARK.leftElbow,
          LANDMARK.leftWrist,
          LANDMARK.rightWrist,
          LANDMARK.leftHip,
          LANDMARK.leftKnee,
          LANDMARK.leftAnkle,
        ]
      : [
          LANDMARK.leftEar,
          LANDMARK.rightEar,
          LANDMARK.rightShoulder,
          LANDMARK.rightElbow,
          LANDMARK.leftWrist,
          LANDMARK.rightWrist,
          LANDMARK.rightHip,
          LANDMARK.rightKnee,
          LANDMARK.rightAnkle,
        ];
  }

  private points(landmarks: PoseLandmark[], side: "left" | "right") {
    return side === "left"
      ? {
          shoulder: landmarks[LANDMARK.leftShoulder],
          elbow: landmarks[LANDMARK.leftElbow],
          hip: landmarks[LANDMARK.leftHip],
          knee: landmarks[LANDMARK.leftKnee],
          ankle: landmarks[LANDMARK.leftAnkle],
        }
      : {
          shoulder: landmarks[LANDMARK.rightShoulder],
          elbow: landmarks[LANDMARK.rightElbow],
          hip: landmarks[LANDMARK.rightHip],
          knee: landmarks[LANDMARK.rightKnee],
          ankle: landmarks[LANDMARK.rightAnkle],
        };
  }

  private handsNearNeck(landmarks: PoseLandmark[], torsoLength: number): boolean {
    const ears = [landmarks[LANDMARK.leftEar], landmarks[LANDMARK.rightEar]];
    const wrists = [landmarks[LANDMARK.leftWrist], landmarks[LANDMARK.rightWrist]];
    return wrists.every((wrist) =>
      ears.some((ear) => distance(wrist, ear) / torsoLength <= MAX_HAND_HEAD_DISTANCE_RATIO),
    );
  }
}
