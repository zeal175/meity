import {
  SIT_UP_DURATION_MS,
  SitUpCounter,
  type PoseLandmark,
  type SitUpPhase,
  type SitUpSnapshot,
} from "./situps";

export type AIEventType =
  | "READY"
  | "MOVEMENT_DETECTED"
  | "VALID_REPETITION"
  | "INVALID_REPETITION"
  | "MEASUREMENT_UPDATED"
  | "TEST_COMPLETED"
  | "DETECTION_LOST";

export interface AIEvent {
  type: AIEventType;
  timestampMs: number;
  phase: SitUpPhase;
  snapshot: SitUpSnapshot;
  value?: number;
  reason?: string;
}

export interface SitUpAssessmentConfig {
  durationMs: number;
  minimumTrackedFrames: number;
  minimumCoveragePercent: number;
}

export const DEFAULT_SIT_UP_CONFIG: SitUpAssessmentConfig = {
  durationMs: SIT_UP_DURATION_MS,
  minimumTrackedFrames: 15,
  minimumCoveragePercent: 70,
};

export interface AIFrameResult {
  snapshot: SitUpSnapshot;
  events: AIEvent[];
}

export class SitUpAssessmentProcessor {
  private readonly counter = new SitUpCounter();
  private completed = false;

  constructor(private readonly config: SitUpAssessmentConfig = DEFAULT_SIT_UP_CONFIG) {}

  reset(): SitUpSnapshot {
    this.completed = false;
    return this.counter.reset();
  }

  snapshot(): SitUpSnapshot {
    return this.counter.snapshot();
  }

  processFrame(landmarks: PoseLandmark[] | null, timestampMs: number): AIFrameResult {
    const previous = this.counter.snapshot();
    const snapshot = this.counter.process(landmarks, timestampMs);
    const events: AIEvent[] = [];

    if (
      snapshot.phase === "no-pose" &&
      previous.phase !== "no-pose" &&
      snapshot.observedFrames > previous.observedFrames
    ) {
      events.push({ type: "DETECTION_LOST", timestampMs, phase: snapshot.phase, snapshot });
    }

    if (
      (snapshot.phase === "down" && previous.phase !== "down") ||
      (snapshot.phase === "ready" && previous.phase === "no-pose")
    ) {
      events.push({ type: "READY", timestampMs, phase: snapshot.phase, snapshot });
    }

    if (snapshot.phase === "moving-up" && previous.phase !== "moving-up") {
      events.push({ type: "MOVEMENT_DETECTED", timestampMs, phase: snapshot.phase, snapshot });
    }

    if (snapshot.validReps > previous.validReps) {
      events.push(
        { type: "VALID_REPETITION", timestampMs, phase: snapshot.phase, snapshot, value: snapshot.validReps },
        { type: "MEASUREMENT_UPDATED", timestampMs, phase: snapshot.phase, snapshot, value: snapshot.validReps },
      );
    }

    if (snapshot.invalidReps > previous.invalidReps) {
      events.push({ type: "INVALID_REPETITION", timestampMs, phase: snapshot.phase, snapshot });
    }

    return { snapshot, events };
  }

  complete(durationMs: number, timestampMs: number): AIFrameResult {
    if (this.completed) return { snapshot: this.snapshot(), events: [] };
    this.completed = true;
    const snapshot = this.snapshot();
    const reliable =
      durationMs >= this.config.durationMs &&
      snapshot.trackedFrames >= this.config.minimumTrackedFrames &&
      snapshot.coverage >= this.config.minimumCoveragePercent;
    const reason = reliable
      ? undefined
      : durationMs < this.config.durationMs
        ? "The full 45-second sit-up interval was not completed."
        : "Pose tracking did not meet the minimum coverage for a result.";

    return {
      snapshot,
      events: [
        {
          type: "TEST_COMPLETED",
          timestampMs,
          phase: snapshot.phase,
          snapshot,
          ...(reliable ? { value: snapshot.validReps } : { reason }),
        },
      ],
    };
  }
}
