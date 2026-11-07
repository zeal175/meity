import { createAthlete, grantConsent, revokeConsent, saveAttempt } from "../lib/actions";
import {
  ageGroup,
  ageYears,
  formatMeasurement,
  isValidHeightCalibration,
  isMinor,
  parseMeasurement,
  pickBest,
  resolveVariant,
} from "../lib/domain";
import { loadSample } from "../lib/sample";
import { attemptsFor, canCapture, consentFor } from "../lib/select";
import { simulateAttempt } from "../lib/simulate";
import { SitUpAssessmentProcessor, type AIEvent } from "../lib/assessment-ai";
import {
  SIT_UP_DURATION_MS,
  SitUpCounter,
  type PoseLandmark,
} from "../lib/situps";
import { emptyDb, type HeightCalibration, type Protocol } from "../lib/types";
import { getProtocol } from "../lib/domain";
import { convertCalibratedPixelHeight } from "../lib/heightEstimation";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const today = new Date(2026, 10, 2);

assert(ageYears("2015-04-12", today) === 11, "Ananya should be 11");
assert(ageGroup("2015-04-12", today) === "U-12", "Ananya is under 12");
assert(isMinor("2015-04-12", today), "Ananya is a minor");
assert(ageYears("2012-09-03", today) === 14, "Rohan should be 14");
assert(ageGroup("2012-09-03", today) === "12+", "Rohan is 12 and over");
assert(isMinor("2012-09-03", today), "Rohan is a minor");
assert(ageYears("2008-01-20", today) === 18, "Kavya should be 18");
assert(!isMinor("2008-01-20", today), "Kavya is an adult");

assert(resolveVariant("sit-ups", "2015-04-12", "female", today).label === "45 second window", "U-12 sit-ups");
assert(resolveVariant("sit-ups", "2012-09-03", "male", today).label === "45 second window", "12+ sit-ups");
assert(getProtocol("shuttle")?.attempts === 1, "Shuttle uses a single attempt");
assert(getProtocol("shuttle")?.capture === "ai", "Shuttle does not allow manual fallback");
assert(getProtocol("medicine-ball")?.attempts === 3, "Medicine ball uses three attempts");
assert(getProtocol("sit-reach")?.capture === "manual", "Sit and reach uses a tape reading");
assert(getProtocol("sit-ups")?.capture === "ai", "Sit-ups use the pose assessment workflow");
assert(
  getProtocol("sit-ups")?.framing.includes("45-second attempt"),
  "Sit-up workflow requires the 45-second pose capture",
);
assert(getProtocol("sit-reach")?.min === 0, "Sit-and-reach tape readings are non-negative");
const heightProtocol = getProtocol("height") as Protocol;
const heightCalibration: HeightCalibration = {
  referenceHeightCm: 170,
  referencePixelHeight: 312,
  referenceImageWidth: 640,
  referenceImageHeight: 480,
  feetLineFrac: 0.92,
  calibratedAt: "2026-04-04T10:00:00.000Z",
};
assert(isValidHeightCalibration(heightCalibration), "Measured height calibration is accepted");
assert(
  !isValidHeightCalibration({ ...heightCalibration, calibratedAt: "prototype-default" }),
  "Placeholder height calibration cannot be used",
);
assert(
  !isValidHeightCalibration({ ...heightCalibration, referencePixelHeight: 0 }),
  "Height calibration rejects an invalid pixel scale",
);
assert(
  convertCalibratedPixelHeight(350, 480, {
    ...heightCalibration,
    referenceHeightCm: 180,
    referencePixelHeight: 388,
  }) === 162.4,
  "Height conversion scales the reference to the captured image resolution",
);
assert(
  convertCalibratedPixelHeight(350, 0, heightCalibration) === null,
  "Height conversion rejects invalid image dimensions",
);
assert(parseMeasurement("167.35", heightProtocol) === 167.35, "Height retains entered decimal precision");
assert(parseMeasurement("29.9", heightProtocol) === null, "Height rejects values below its sanity range");
assert(parseMeasurement("300.1", heightProtocol) === null, "Height rejects values above its sanity range");
assert(formatMeasurement(167.35, heightProtocol) === "167.35", "Height display preserves entered precision");
assert(parseMeasurement("12", getProtocol("sit-ups") as Protocol) === 12, "Sit-up counts accept integers");
assert(parseMeasurement("12.5", getProtocol("sit-ups") as Protocol) === null, "Sit-up counts reject fractional reps");
const heightAthleteDb = createAthlete(emptyDb(), {
  id: "ath_height",
  name: "Height Test",
  dob: "2015-04-12",
  sex: "female",
  organisation: "School",
  guardianName: "Parent",
  actor: "Coach",
});
const savedHeightDb = saveAttempt(heightAthleteDb, {
  id: "attempt_height",
  assessmentId: null,
  newAssessmentId: "assessment_height",
  athleteId: "ath_height",
  assessorName: "Coach",
  testCode: "height",
  variantLabel: "Under 12",
  deviceInfo: "Test device",
  value: 167.35,
  confidence: null,
  validity: "valid",
  method: "manual",
  invalidReason: null,
  feedback: null,
  durationMs: null,
  modelVersion: null,
  mediaId: null,
});
assert(
  savedHeightDb.attempts[0]?.value === 167.35 &&
    savedHeightDb.attempts[0]?.method === "manual" &&
    savedHeightDb.attempts[0]?.confidence === null,
  "Height result preserves its value and manual provenance",
);
assert(
  savedHeightDb.assessments[0]?.athleteId === "ath_height" &&
    Boolean(savedHeightDb.attempts[0]?.createdAt && savedHeightDb.assessments[0]?.capturedAt),
  "Height result is linked to its athlete and timestamps",
);
const savedAiHeightDb = saveAttempt(heightAthleteDb, {
  id: "attempt_ai_height",
  assessmentId: null,
  newAssessmentId: "assessment_ai_height",
  athleteId: "ath_height",
  assessorName: "Coach",
  testCode: "height",
  variantLabel: "Under 12",
  deviceInfo: "Test device",
  value: 167.4,
  confidence: null,
  validity: "valid",
  method: "ai",
  invalidReason: null,
  feedback: "Calibrated camera estimate.",
  durationMs: null,
  modelVersion: "mediapipe-height-silhouette-calibration-1",
  mediaId: null,
});
assert(
  savedAiHeightDb.attempts[0]?.value === 167.4 &&
    savedAiHeightDb.attempts[0]?.method === "ai" &&
    savedAiHeightDb.attempts[0]?.confidence === null &&
    savedAiHeightDb.attempts[0]?.createdAt != null &&
    savedAiHeightDb.assessments[0]?.athleteId === "ath_height",
  "AI height result saves the estimate and provenance without fabricated confidence",
);
const savedAiSitUpDb = saveAttempt(heightAthleteDb, {
  id: "attempt_ai_situps",
  assessmentId: null,
  newAssessmentId: "assessment_ai_situps",
  athleteId: "ath_height",
  assessorName: "Coach",
  testCode: "sit-ups",
  variantLabel: "45 second window",
  deviceInfo: "Test device",
  value: 1,
  confidence: null,
  validity: "valid",
  method: "ai",
  invalidReason: null,
  feedback: "Experimental pose count.",
  durationMs: SIT_UP_DURATION_MS,
  modelVersion: "mediapipe-situp-heuristic-1",
  mediaId: null,
});
assert(
  savedAiSitUpDb.attempts[0]?.value === 1 &&
    savedAiSitUpDb.attempts[0]?.method === "ai" &&
    savedAiSitUpDb.attempts[0]?.confidence === null &&
    savedAiSitUpDb.media.length === 0,
  "AI sit-up result preserves provenance without fabricated confidence or video media",
);
assert(resolveVariant("endurance", "2015-04-12", "female", today).label === "800 m", "U-12 endurance");
assert(resolveVariant("endurance", "2012-09-03", "male", today).label === "1.6 km", "12+ endurance");
assert(resolveVariant("medicine-ball", "2015-04-12", "female", today).label === "1 kg ball", "girl ball");
assert(resolveVariant("medicine-ball", "2012-09-03", "male", today).label === "2 kg ball", "boy 12+ ball");
assert(resolveVariant("medicine-ball", "2008-01-20", "female", today).label === "1 kg ball", "woman ball");

const sample = loadSample(emptyDb(), "Coach");
const sit = attemptsFor(sample, "asm_ananya_sit");
const bestSit = pickBest(sit, true);
assert(bestSit?.value === 29, "Best sit and reach is 29, skipping the foul");
assert(sit.length === 3, "Three sit and reach attempts stored");
const jump = attemptsFor(sample, "asm_kavya_jump");
assert(pickBest(jump, true)?.value === 191, "Best broad jump is 191");
assert(canCapture(consentFor(sample, "ath_ananya")), "Ananya consent allows capture");
assert(!canCapture(consentFor(sample, "ath_rohan")), "Rohan has no consent");
assert(sample.media.every((item) => item.cloudPath === null && item.uploadedAt === null), "No media uploaded");
assert(sample.media.length === 0, "Demo sample attempts do not create fake media records");
assert(
  sample.attempts.every((item) => item.method === "demo" && item.confidence === null),
  "Sample results are labelled as demo data without fake confidence",
);
assert(sample.assessments.every((item) => item.syncStatus === "queued"), "Results stay queued");
const legacySample = loadSample(
  {
    ...sample,
    attempts: sample.attempts.map((item) => ({
      ...item,
      method: "ai" as const,
      confidence: 90,
      modelVersion: "prototype-rules-0",
    })),
  },
  "Coach",
);
assert(
  legacySample.attempts.every((item) => item.method === "demo" && item.confidence === null),
  "Previously saved demo attempts are relabelled on hydration",
);
const legacyUnseeded = loadSample(
  {
    ...sample,
    attempts: [
      ...sample.attempts,
      {
        ...sample.attempts[0],
        id: "legacy_simulated_attempt",
        method: "ai",
        confidence: 90,
        modelVersion: "prototype-rules-0",
      },
    ],
  },
  "Coach",
);
assert(
  legacyUnseeded.attempts.find((item) => item.id === "legacy_simulated_attempt")?.method === "demo",
  "Legacy simulated attempts are labelled demo even when they are not seeded sample IDs",
);

const revoked = revokeConsent(sample, "ath_ananya", "Coach");
assert(!canCapture(consentFor(revoked, "ath_ananya")), "Revoke blocks capture");

const blocked = grantConsent(emptyDb(), {
  id: "c1",
  athleteId: "missing",
  grantedBy: "Guardian",
  scopes: { capture: true, storage: false, analysis: true, sharing: false },
  actor: "Coach",
});
assert(blocked.consents.length === 0, "Partial consent is refused");

const sitUps = getProtocol("sit-ups") as Protocol;
let capped = createAthlete(emptyDb(), {
  id: "ath_cap",
  name: "Cap Test",
  dob: "2014-01-01",
  sex: "male",
  organisation: "School",
  guardianName: "Parent",
  actor: "Coach",
});
capped = saveAttempt(capped, {
  id: "one",
  assessmentId: null,
  newAssessmentId: "asm_cap",
  athleteId: "ath_cap",
  assessorName: "Coach",
  testCode: "sit-ups",
  variantLabel: "30 second window",
  deviceInfo: "test",
  value: 20,
  confidence: 80,
  validity: "valid",
  method: "ai",
  invalidReason: null,
  feedback: null,
  durationMs: 30000,
  modelVersion: "demo-only",
  mediaId: "med_cap",
});
capped = saveAttempt(capped, {
  id: "two",
  assessmentId: "asm_cap",
  newAssessmentId: "asm_cap",
  athleteId: "ath_cap",
  assessorName: "Coach",
  testCode: "sit-ups",
  variantLabel: "30 second window",
  deviceInfo: "test",
  value: 22,
  confidence: 80,
  validity: "valid",
  method: "ai",
  invalidReason: null,
  feedback: null,
  durationMs: 30000,
  modelVersion: "demo-only",
  mediaId: "med_cap_2",
});
assert(attemptsFor(capped, "asm_cap").length === 1, "Sit-ups keep a single trial");
assert(capped.media.length === 1, "Extra sit-up did not store media");
assert(capped.media[0]?.cloudPath === null, "Cap media stays local");

const sprint = getProtocol("sprint-30") as Protocol;
assert(sprint.precision === 2, "Sprint result precision is 0.01 seconds");
assert(parseMeasurement("5.127", sprint) === 5.13, "Sprint time is rounded to hundredths");
const times = pickBest(
  [
    { ...sit[0], id: "a", value: 5.4, validity: "valid" as const },
    { ...sit[0], id: "b", value: 5.1, validity: "valid" as const },
    { ...sit[0], id: "c", value: 4.8, validity: "invalid" as const },
  ],
  sprint.higherIsBetter,
);
assert(times?.value === 5.1, "Sprint keeps the fastest valid time");

function syntheticPose(raised: number, handsAtNeck = true): PoseLandmark[] {
  const landmarks = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 1,
  }));
  const shoulderX = 0.25 + raised * 0.25;
  const shoulderY = 0.5 - raised * 0.3;
  const ear = { x: shoulderX - 0.01, y: shoulderY - 0.12 };
  const wrist = handsAtNeck ? ear : { x: 0.95, y: 0.05 };
  for (const side of [
    { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27 },
    { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28 },
  ]) {
    landmarks[side.shoulder] = { x: shoulderX, y: shoulderY, z: 0, visibility: 1 };
    landmarks[side.elbow] = {
      x: 0.32 + raised * 0.38,
      y: 0.55 - raised * 0.05,
      z: 0,
      visibility: 1,
    };
    landmarks[side.wrist] = { ...wrist, z: 0, visibility: 1 };
    landmarks[side.hip] = { x: 0.5, y: 0.5, z: 0, visibility: 1 };
    landmarks[side.knee] = { x: 0.7, y: 0.5, z: 0, visibility: 1 };
    landmarks[side.ankle] = { x: 0.72, y: 0.72, z: 0, visibility: 1 };
  }
  landmarks[7] = { ...ear, z: 0, visibility: 1 };
  landmarks[8] = { ...ear, z: 0, visibility: 1 };
  return landmarks;
}

function holdDown(counter: SitUpCounter, startMs: number): number {
  for (let offset = 0; offset <= 500; offset += 100) {
    counter.process(syntheticPose(0), startMs + offset);
  }
  return startMs + 500;
}

function move(
  counter: SitUpCounter,
  startMs: number,
  from: number,
  to: number,
  durationMs: number,
  handsAtNeck = true,
): number {
  for (let offset = 0; offset <= durationMs; offset += 33) {
    const progress = offset / durationMs;
    const raised = from + (to - from) * progress;
    counter.process(syntheticPose(raised, handsAtNeck), startMs + offset);
  }
  return startMs + durationMs;
}

function moveProcessor(
  processor: SitUpAssessmentProcessor,
  startMs: number,
  from: number,
  to: number,
  durationMs: number,
  events: AIEvent[],
): number {
  for (let offset = 0; offset <= durationMs; offset += 33) {
    const progress = offset / durationMs;
    const raised = from + (to - from) * progress;
    events.push(...processor.processFrame(syntheticPose(raised), startMs + offset).events);
  }
  return startMs + durationMs;
}

const oneRep = new SitUpCounter();
let timestamp = holdDown(oneRep, 0);
timestamp = move(oneRep, timestamp + 100, 0, 1, 900);
for (let offset = 0; offset <= 200; offset += 33) {
  oneRep.process(syntheticPose(1), timestamp + offset);
}
timestamp += 200;
timestamp = move(oneRep, timestamp + 33, 1, 0, 900);
assert(oneRep.snapshot().validReps === 1, "Complete sit-up is counted once");

const repeatedFrames = oneRep.snapshot().validReps;
for (let index = 0; index < 30; index += 1) {
  oneRep.process(syntheticPose(0), timestamp + 1000 + index * 33);
}
assert(oneRep.snapshot().validReps === repeatedFrames, "Repeated down frames do not add reps");
timestamp = move(oneRep, timestamp + 2100, 0, 1, 900);
for (let offset = 0; offset <= 200; offset += 33) {
  oneRep.process(syntheticPose(1), timestamp + offset);
}
timestamp += 200;
move(oneRep, timestamp + 33, 1, 0, 900);
assert(oneRep.snapshot().validReps === 2, "Multiple complete sit-ups are counted independently");

const partialRep = new SitUpCounter();
timestamp = holdDown(partialRep, 0);
timestamp = move(partialRep, timestamp + 100, 0, 0.6, 700);
move(partialRep, timestamp + 33, 0.6, 0, 700);
assert(partialRep.snapshot().validReps === 0, "Partial sit-up is not counted");
assert(partialRep.snapshot().invalidReps === 1, "Returned partial movement is recorded as invalid");

const invalidFormRep = new SitUpCounter();
timestamp = holdDown(invalidFormRep, 0);
timestamp = move(invalidFormRep, timestamp + 100, 0, 1, 900, false);
for (let offset = 0; offset <= 200; offset += 33) {
  invalidFormRep.process(syntheticPose(1, false), timestamp + offset);
}
timestamp += 200;
move(invalidFormRep, timestamp + 33, 1, 0, 900, false);
assert(invalidFormRep.snapshot().validReps === 0, "Unverified hand position prevents a valid rep");
assert(invalidFormRep.snapshot().invalidReps > 0, "Invalid form movement is not counted as valid");

const interruptedRep = new SitUpCounter();
timestamp = holdDown(interruptedRep, 0);
timestamp = move(interruptedRep, timestamp + 100, 0, 0.8, 700);
interruptedRep.process(null, timestamp + 300);
assert(interruptedRep.snapshot().phase === "no-pose", "Missing landmarks recover to no-pose state");
assert(interruptedRep.snapshot().validReps === 0, "Missing landmarks cannot add a rep");

const noisyRep = new SitUpCounter();
timestamp = holdDown(noisyRep, 0);
timestamp = move(noisyRep, timestamp + 100, 0, 1, 900);
const lowVisibilityPose = syntheticPose(1);
lowVisibilityPose[11].visibility = 0.1;
noisyRep.process(lowVisibilityPose, timestamp + 300);
assert(noisyRep.snapshot().phase === "no-pose", "Low-visibility landmarks are rejected");
assert(noisyRep.snapshot().validReps === 0, "Noisy landmarks cannot add a rep");

const reset = oneRep.reset();
assert(reset.validReps === 0 && reset.invalidReps === 0, "Counter reset clears attempt totals");
assert(SIT_UP_DURATION_MS === 45_000, "Sit-up attempt window is exactly 45 seconds");

const assessmentProcessor = new SitUpAssessmentProcessor();
const processorEvents: AIEvent[] = [];
for (let offset = 0; offset <= 500; offset += 100) {
  processorEvents.push(...assessmentProcessor.processFrame(syntheticPose(0), offset).events);
}
assert(processorEvents.some((event) => event.type === "READY"), "Pose processor detects the starting position");
assert(
  assessmentProcessor.processFrame(null, 600).events.some((event) => event.type === "DETECTION_LOST"),
  "Pose processor reports lost landmark detection",
);
const lowConfidencePose = syntheticPose(0);
lowConfidencePose[27] = { ...lowConfidencePose[27]!, visibility: 0.1 };
assert(
  assessmentProcessor.processFrame(lowConfidencePose, 700).snapshot.phase === "no-pose",
  "Low-confidence required landmarks cannot maintain a sit-up pose",
);
assert(
  assessmentProcessor.complete(SIT_UP_DURATION_MS, 45_000).events[0]?.reason !== undefined,
  "Incomplete coverage cannot produce a completed sit-up score",
);

const completeProcessor = new SitUpAssessmentProcessor();
const completedMovementEvents: AIEvent[] = [];
for (let offset = 0; offset <= 500; offset += 100) {
  completedMovementEvents.push(
    ...completeProcessor.processFrame(syntheticPose(0), offset).events,
  );
}
let processorTimestamp = 500;
processorTimestamp = moveProcessor(
  completeProcessor,
  processorTimestamp + 100,
  0,
  1,
  900,
  completedMovementEvents,
);
for (let offset = 0; offset <= 200; offset += 33) {
  completedMovementEvents.push(
    ...completeProcessor
      .processFrame(syntheticPose(1), processorTimestamp + offset)
      .events,
  );
}
processorTimestamp += 200;
moveProcessor(
  completeProcessor,
  processorTimestamp + 33,
  1,
  0,
  900,
  completedMovementEvents,
);
const completedProcessor = completeProcessor.complete(SIT_UP_DURATION_MS, 45_000);
assert(
  completedMovementEvents.some((event) => event.type === "VALID_REPETITION"),
  "Pose processor emits a valid-repetition event from landmark movement",
);
assert(
  completedMovementEvents.some((event) => event.type === "MOVEMENT_DETECTED") &&
    completedMovementEvents.some((event) => event.type === "MEASUREMENT_UPDATED"),
  "Pose processor emits movement and updated-measurement events",
);
assert(
  completedProcessor.events.some(
    (event) => event.type === "TEST_COMPLETED" && event.value === 1,
  ),
  "Reliable completed pose assessment returns the counted repetition",
);
const invalidProcessor = new SitUpAssessmentProcessor();
const invalidProcessorEvents: AIEvent[] = [];
for (let offset = 0; offset <= 500; offset += 100) {
  invalidProcessorEvents.push(...invalidProcessor.processFrame(syntheticPose(0), offset).events);
}
let invalidProcessorTimestamp = moveProcessor(
  invalidProcessor,
  600,
  0,
  0.6,
  700,
  invalidProcessorEvents,
);
moveProcessor(
  invalidProcessor,
  invalidProcessorTimestamp + 33,
  0.6,
  0,
  700,
  invalidProcessorEvents,
);
assert(
  invalidProcessorEvents.some((event) => event.type === "INVALID_REPETITION"),
  "Pose processor rejects and reports an incomplete repetition",
);

const demoAttempt = simulateAttempt({
  protocol: sitUps,
  seed: "demo",
  elapsedMs: 4000,
  variantLabel: "45 second window",
});
assert(demoAttempt.method === "demo", "Simulator output is not labelled as AI");
assert(demoAttempt.confidence === null, "Simulator does not produce fake confidence");

console.log("domain checks passed");
