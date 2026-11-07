import { createAthlete, saveAttempt } from "../../lib/actions";
import type { Attempt, DB, Protocol, TestCode, Validity } from "../../lib/types";
import { emptyDb } from "../../lib/types";
import type { PoseLandmark } from "../../lib/situps";

export function blankAttempt(overrides: Partial<Attempt> & Pick<Attempt, "id" | "value" | "validity">): Attempt {
  return {
    assessmentId: "asm",
    index: 1,
    unit: "reps",
    confidence: null,
    method: "manual",
    invalidReason: null,
    feedback: null,
    modelVersion: null,
    durationMs: null,
    createdAt: "2026-11-07T00:00:00.000Z",
    ...overrides,
  };
}

export function seededAthlete(id = "ath_handbook"): DB {
  return createAthlete(emptyDb(), {
    id,
    name: "Handbook Athlete",
    dob: "2014-06-01",
    sex: "male",
    organisation: "School",
    guardianName: "Parent",
    actor: "Coach",
  });
}

export function saveTrial(
  db: DB,
  protocol: Protocol,
  opts: {
    id: string;
    assessmentId: string;
    value: number | null;
    validity?: Validity;
    method?: Attempt["method"];
    durationMs?: number | null;
    confidence?: number | null;
  },
): DB {
  return saveAttempt(db, {
    id: opts.id,
    assessmentId: db.assessments.some((item) => item.id === opts.assessmentId) ? opts.assessmentId : null,
    newAssessmentId: opts.assessmentId,
    athleteId: db.athletes[0]!.id,
    assessorName: "Coach",
    testCode: protocol.code,
    variantLabel: "test",
    deviceInfo: "handbook-test",
    value: opts.value,
    confidence: opts.confidence ?? null,
    validity: opts.validity ?? "valid",
    method: opts.method ?? "manual",
    invalidReason: null,
    feedback: null,
    durationMs: opts.durationMs ?? null,
    modelVersion: null,
    mediaId: null,
  });
}

/** Build a 33-point pose with all landmarks visible. Override selected indices. */
export function landmarksWith(marks: Array<[number, Partial<PoseLandmark>]>): PoseLandmark[] {
  const points: PoseLandmark[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 1,
  }));
  for (const [index, patch] of marks) {
    points[index] = { ...points[index]!, ...patch, visibility: patch.visibility ?? 1 };
  }
  return points;
}

/** Left-side lying pose: hips open, hands near ears, knees bent under 90°. */
export function sitUpDownPose(): PoseLandmark[] {
  return landmarksWith([
    [7, { x: 0.42, y: 0.22 }], // left ear
    [8, { x: 0.48, y: 0.22 }], // right ear
    [11, { x: 0.4, y: 0.32 }], // L shoulder
    [12, { x: 0.55, y: 0.32 }],
    [13, { x: 0.32, y: 0.34 }], // L elbow on mat
    [14, { x: 0.6, y: 0.34 }],
    [15, { x: 0.4, y: 0.24 }], // L wrist near ear
    [16, { x: 0.5, y: 0.24 }],
    [23, { x: 0.4, y: 0.55 }], // L hip
    [24, { x: 0.55, y: 0.55 }],
    [25, { x: 0.58, y: 0.72 }], // L knee bent
    [26, { x: 0.7, y: 0.72 }],
    [27, { x: 0.5, y: 0.9 }], // L ankle
    [28, { x: 0.65, y: 0.9 }],
  ]);
}

/** Left-side contact pose: torso up, elbow near knee. */
export function sitUpContactPose(): PoseLandmark[] {
  return landmarksWith([
    [7, { x: 0.5, y: 0.28 }],
    [8, { x: 0.56, y: 0.28 }],
    [11, { x: 0.52, y: 0.42 }],
    [12, { x: 0.62, y: 0.4 }],
    [13, { x: 0.58, y: 0.68 }], // elbow near knee
    [14, { x: 0.68, y: 0.55 }],
    [15, { x: 0.5, y: 0.3 }],
    [16, { x: 0.58, y: 0.3 }],
    [23, { x: 0.4, y: 0.55 }],
    [24, { x: 0.55, y: 0.55 }],
    [25, { x: 0.58, y: 0.72 }],
    [26, { x: 0.7, y: 0.72 }],
    [27, { x: 0.5, y: 0.9 }],
    [28, { x: 0.65, y: 0.9 }],
  ]);
}

export const TODAY = new Date(2026, 10, 7);

export const ALL_CODES: TestCode[] = [
  "height",
  "weight",
  "sit-reach",
  "vertical-jump",
  "broad-jump",
  "medicine-ball",
  "sprint-30",
  "shuttle",
  "sit-ups",
  "endurance",
];
