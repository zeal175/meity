import { createAthlete, grantConsent, revokeConsent, saveAttempt } from "../lib/actions";
import {
  ageGroup,
  ageYears,
  bodyMassIndex,
  formatMeasurement,
  getProtocol,
  isValidHeightCalibration,
  isMinor,
  parseMeasurement,
  pickBest,
  resolveVariant,
} from "../lib/domain";
import { loadSample } from "../lib/sample";
import { attemptsFor, canCapture, consentFor } from "../lib/select";
import {
  draftFromLive,
  hipAngle,
  initialReachHold,
  initialRepState,
  initialSprintState,
  reachCm,
  recordMode,
  recordWindowMs,
  sitUpFrame,
  stepReachHold,
  stepSitUp,
  stepSprint,
  type Point,
  type SitUpFrame,
} from "../lib/measure";
import {
  cameraConstraints,
  classifyDevice,
  motionThreshold,
  poseBudget,
  summarizePosePerf,
} from "../lib/device";
import { simulateAttempt } from "../lib/simulate";
import { convertCalibratedPixelHeight } from "../lib/heightEstimation";
import { emptyDb, type HeightCalibration, type Protocol } from "../lib/types";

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

assert(resolveVariant("sit-ups", "2015-04-12", "female", today).label === "45 second window", "U-12 sit-ups are 45s");
assert(resolveVariant("sit-ups", "2012-09-03", "male", today).label === "45 second window", "12+ sit-ups are 45s");
assert(resolveVariant("endurance", "2015-04-12", "female", today).label === "800 m", "U-12 endurance is 800 m");
assert(resolveVariant("endurance", "2012-09-03", "male", today).label === "800 m", "12+ endurance is 800 m");
assert(resolveVariant("medicine-ball", "2015-04-12", "female", today).label === "1 kg ball", "girl ball");
assert(resolveVariant("medicine-ball", "2015-04-12", "male", today).label === "2 kg ball", "boy under 12 throws 2 kg");
assert(resolveVariant("medicine-ball", "2012-09-03", "male", today).label === "2 kg ball", "boy 12+ ball");
assert(resolveVariant("medicine-ball", "2008-01-20", "female", today).label === "1 kg ball", "woman ball");

assert(getProtocol("shuttle")?.attempts === 1, "Shuttle allows one attempt");
assert(getProtocol("medicine-ball")?.attempts === 3, "Medicine ball allows three attempts");
assert(getProtocol("sprint-30")?.precision === 2, "Sprint stores hundredths");
assert(getProtocol("weight")?.precision === 0, "Weight is whole kilograms");
assert(parseMeasurement("54.6", getProtocol("weight") as Protocol) === 55, "Weight 54.6 stores as 55");
assert(parseMeasurement("5.426", getProtocol("sprint-30") as Protocol) === 5.43, "Sprint 5.426 stores as 5.43");
assert(parseMeasurement("167.35", getProtocol("height") as Protocol) === 167.35, "Height keeps decimal values");
assert(parseMeasurement("12.5", getProtocol("sit-ups") as Protocol) === null, "Sit-up counts reject fractional reps");
assert(formatMeasurement(167.35, getProtocol("height") as Protocol) === "167.35", "Height display retains precision");
const heightCalibration: HeightCalibration = {
  referenceHeightCm: 170,
  referencePixelHeight: 312,
  referenceImageWidth: 640,
  referenceImageHeight: 480,
  feetLineFrac: 0.92,
  calibratedAt: "2026-04-04T10:00:00.000Z",
};
assert(isValidHeightCalibration(heightCalibration), "A measured height calibration is accepted");
assert(
  !isValidHeightCalibration({ ...heightCalibration, calibratedAt: "prototype-default" }),
  "Placeholder height calibration is rejected",
);
assert(
  convertCalibratedPixelHeight(350, 480, heightCalibration) === 190.7,
  "Height conversion scales the reference to image resolution",
);
assert(
  convertCalibratedPixelHeight(350, 0, heightCalibration) === null,
  "Height conversion rejects invalid image dimensions",
);
assert(bodyMassIndex(170, 68) === 23.5, "BMI uses height and weight");
assert(recordWindowMs("sit-ups", "U-12") === 45000 && recordWindowMs("sit-ups", "12+") === 45000, "Sit-up window is 45s");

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
assert(sample.assessments.every((item) => item.syncStatus === "queued"), "Results stay queued");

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
  variantLabel: "45 second window",
  deviceInfo: "test",
  value: 20,
  confidence: 80,
  validity: "valid",
  method: "ai",
  invalidReason: null,
  feedback: null,
  durationMs: 45000,
  modelVersion: "pose-situp-1",
  mediaId: "med_cap",
});
capped = saveAttempt(capped, {
  id: "two",
  assessmentId: "asm_cap",
  newAssessmentId: "asm_cap",
  athleteId: "ath_cap",
  assessorName: "Coach",
  testCode: "sit-ups",
  variantLabel: "45 second window",
  deviceInfo: "test",
  value: 22,
  confidence: 80,
  validity: "valid",
  method: "ai",
  invalidReason: null,
  feedback: null,
  durationMs: 45000,
  modelVersion: "pose-situp-1",
  mediaId: "med_cap_2",
});
assert(attemptsFor(capped, "asm_cap").length === 1, "Sit-ups keep a single trial");
assert(capped.media.length === 1, "Extra sit-up did not store media");
assert(capped.media[0]?.cloudPath === null, "Cap media stays local");
assert(
  capped.media[0]?.localRef.includes("athletevision.media") ||
    capped.media[0]?.localRef.startsWith("idb://") ||
    capped.media[0]?.localRef.startsWith("local://"),
  "Media keeps an on-device local reference",
);

const heightAthlete = createAthlete(emptyDb(), {
  id: "ath_height",
  name: "Height Test",
  dob: "2015-04-12",
  sex: "female",
  organisation: "School",
  guardianName: "Parent",
  actor: "Coach",
});
const savedHeight = saveAttempt(heightAthlete, {
  id: "attempt_height",
  assessmentId: null,
  newAssessmentId: "assessment_height",
  athleteId: "ath_height",
  assessorName: "Coach",
  testCode: "height",
  variantLabel: "U-12",
  deviceInfo: "Test device",
  value: 167.35,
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
  savedHeight.attempts[0]?.value === 167.35 &&
    savedHeight.attempts[0]?.method === "ai" &&
    savedHeight.attempts[0]?.confidence === null &&
    savedHeight.assessments[0]?.athleteId === "ath_height" &&
    Boolean(savedHeight.attempts[0]?.createdAt && savedHeight.assessments[0]?.capturedAt),
  "AI height value, method, and timestamps pass through existing result storage",
);

const sprint = getProtocol("sprint-30") as Protocol;
const times = pickBest(
  [
    { ...sit[0], id: "a", value: 5.4, validity: "valid" as const },
    { ...sit[0], id: "b", value: 5.1, validity: "valid" as const },
    { ...sit[0], id: "c", value: 4.8, validity: "invalid" as const },
  ],
  sprint.higherIsBetter,
);
assert(times?.value === 5.1, "Sprint keeps the fastest valid time");

const measured = simulateAttempt({
  protocol: sitUps,
  seed: "demo",
  elapsedMs: 4000,
  variantLabel: "45 second window",
});
assert(
  measured.validity === "valid" && measured.value != null && measured.confidence === null && measured.method === "demo",
  "Long demo clip remains explicitly simulated without fabricated confidence",
);
assert(measured.modelVersion === "prototype-rules-0", "Demo model version is recorded");

const short = simulateAttempt({
  protocol: sitUps,
  seed: "demo",
  elapsedMs: 400,
  variantLabel: "45 second window",
});
assert(short.validity === "recapture" && short.value === null, "Short clip asks for a retake");

assert(recordMode("sit-ups") === "reps", "Sit-ups are counted");
assert(recordMode("sprint-30") === "clock" && recordMode("shuttle") === "clock" && recordMode("endurance") === "clock", "Timed tests use the clock");
assert(recordMode("sit-reach") === "reach", "Sit and reach is read from the tape");
assert(recordMode("broad-jump") === "tape", "Distance tests keep the tape");
assert(recordMode("height") === "none" && recordMode("weight") === "none", "Instruments stay off camera");

const straight = pointsWith([
  [11, 0, 0],
  [23, 0, 1],
  [25, 0, 2],
]);
assert(hipAngle(straight) === 180, "A straight hip is 180 degrees");
const right = pointsWith([
  [11, 0, 0],
  [23, 0, 1],
  [25, 1, 1],
]);
assert(Math.round(hipAngle(right) ?? 0) === 90, "A right angle at the hip is 90 degrees");

function frame(angle: number, opts: Partial<SitUpFrame> = {}): SitUpFrame {
  return {
    angle,
    wristsClasped: opts.wristsClasped ?? true,
    elbowsAtKnees: opts.elbowsAtKnees ?? false,
    elbowsOnMat: opts.elbowsOnMat ?? angle > 150,
    pushedOff: opts.pushedOff ?? false,
  };
}

let reps = initialRepState();
reps = stepSitUp(reps, frame(170, { elbowsOnMat: true }), 0).state;
const satUp = stepSitUp(reps, frame(90, { elbowsAtKnees: true, wristsClasped: true }), 500);
assert(!satUp.counted && satUp.state.phase === "up", "Sitting up does not count yet");
const back = stepSitUp(satUp.state, frame(165, { elbowsOnMat: true, wristsClasped: true }), 1000);
assert(back.counted && back.state.count === 1, "A legal return to the floor counts one rep");

let openHands = initialRepState();
openHands = stepSitUp(openHands, frame(170, { elbowsOnMat: true }), 0).state;
openHands = stepSitUp(openHands, frame(90, { elbowsAtKnees: true, wristsClasped: false }), 500).state;
const openBack = stepSitUp(openHands, frame(165, { elbowsOnMat: true, wristsClasped: false }), 1000);
assert(!openBack.counted && openBack.state.count === 0, "Wrists apart adds no rep");

let push = initialRepState();
push = stepSitUp(push, frame(170, { elbowsOnMat: true }), 0).state;
push = stepSitUp(push, frame(130, { pushedOff: true, elbowsOnMat: true }), 500).state;
push = stepSitUp(push, frame(90, { elbowsAtKnees: true, wristsClasped: true, pushedOff: true }), 900).state;
const pushBack = stepSitUp(push, frame(165, { elbowsOnMat: true }), 1400);
assert(!pushBack.counted && pushBack.state.count === 0, "A push-off adds no rep");

let two = initialRepState();
two = stepSitUp(two, frame(170, { elbowsOnMat: true }), 0).state;
two = stepSitUp(two, frame(90, { elbowsAtKnees: true, wristsClasped: true }), 500).state;
two = stepSitUp(two, frame(165, { elbowsOnMat: true }), 1000).state;
const flicker = stepSitUp(two, frame(80, { elbowsAtKnees: true, wristsClasped: true }), 1100);
assert(!flicker.counted && flicker.state.phase === "down", "A flicker inside 350ms does not start the next rep");
const secondUp = stepSitUp(flicker.state, frame(80, { elbowsAtKnees: true, wristsClasped: true }), 1600);
assert(secondUp.state.phase === "up", "The next sit-up starts after the pause");
const second = stepSitUp(secondUp.state, frame(165, { elbowsOnMat: true }), 2100);
assert(second.counted && second.state.count === 2, "The second legal return counts");

const poseDown = pointsWith([
  [11, 0.4, 0.35],
  [12, 0.6, 0.35],
  [13, 0.35, 0.55],
  [14, 0.65, 0.55],
  [15, 0.45, 0.32],
  [16, 0.55, 0.32],
  [23, 0.42, 0.55],
  [24, 0.58, 0.55],
  [25, 0.4, 0.8],
  [26, 0.6, 0.8],
]);
const downFrame = sitUpFrame(poseDown);
assert(downFrame.angle != null && downFrame.angle > 140, "A lying pose reads as down");
assert(downFrame.elbowsOnMat, "Elbows on the mat when lying");
assert(downFrame.wristsClasped, "Wrists near the neck count as clasped");

const heel = { x: 0.3, y: 0.5, cm: 23 };
const far = { x: 0.8, y: 0.5, cm: 53 };
assert(Math.round(reachCm({ x: 0.3, y: 0.5, visibility: 1 }, heel, far) ?? -1) === 23, "Fingertip on the heel mark is 23 cm");
assert(Math.round(reachCm({ x: 0.8, y: 0.5, visibility: 1 }, heel, far) ?? -1) === 53, "Fingertip on the far mark is 53 cm");

let hold = initialReachHold();
hold = stepReachHold(hold, 29, true, 0);
hold = stepReachHold(hold, 29.2, true, 1000);
assert(!hold.accepted, "A 1 second hold is not enough");
hold = stepReachHold(hold, 29.1, true, 2100);
assert(hold.accepted && Math.round(hold.bestCm ?? 0) === 29, "A 2 second stable hold is accepted");
const bent = stepReachHold(initialReachHold(), 30, false, 500);
assert(bent.kneesBent && !bent.accepted, "Bent knees produce no accepted reach");

let sprintGate = initialSprintState();
for (let i = 0; i < 8; i += 1) sprintGate = stepSprint(sprintGate, 0.2, 0.8, i * 40);
sprintGate = stepSprint(sprintGate, 0.26, 0.8, 400);
assert(sprintGate.phase === "running" && sprintGate.startedAt === 400, "Stillness then a shoulder move starts the clock");
sprintGate = stepSprint(sprintGate, 0.81, 0.8, 1200);
assert(sprintGate.phase === "finished" && sprintGate.finishedAt === 1200, "Crossing the marked line stops the clock");

let hand = initialSprintState();
for (let i = 0; i < 8; i += 1) hand = stepSprint(hand, 0.2, null, i * 40);
hand = stepSprint(hand, 0.26, null, 400);
assert(hand.phase === "running", "Without a finish mark the sprint still starts");
hand = stepSprint(hand, 0.9, null, 900);
assert(hand.phase === "running", "Without a finish mark the sprint does not auto-finish");

const counted = draftFromLive({
  mode: "reps",
  elapsedMs: 45000,
  reps: 18,
  poseFrames: 100,
  poseSeen: 90,
  modelReady: true,
  windowMs: 45000,
  reachCm: null,
  heldMs: 0,
  scaleReady: false,
  kneesStraight: true,
  finishMarked: false,
  movementStarted: false,
  handTimed: true,
});
assert(counted.validity === "valid" && counted.value === 18 && counted.modelVersion === "pose-situp-1", "A full window keeps the pose count");

const early = draftFromLive({
  mode: "reps",
  elapsedMs: 12000,
  reps: 7,
  poseFrames: 40,
  poseSeen: 30,
  modelReady: true,
  windowMs: 45000,
  reachCm: null,
  heldMs: 0,
  scaleReady: false,
  kneesStraight: true,
  finishMarked: false,
  movementStarted: false,
  handTimed: true,
});
assert(early.validity === "valid" && early.value === 7 && early.feedback?.includes("12.0s"), "An early stop still keeps the reps so far");

const hidden = draftFromLive({
  mode: "reps",
  elapsedMs: 8000,
  reps: 3,
  poseFrames: 20,
  poseSeen: 2,
  modelReady: true,
  windowMs: 45000,
  reachCm: null,
  heldMs: 0,
  scaleReady: false,
  kneesStraight: true,
  finishMarked: false,
  movementStarted: false,
  handTimed: true,
});
assert(hidden.validity === "recapture" && hidden.value === null, "A hidden athlete asks for a retake");

const timed = draftFromLive({
  mode: "clock",
  elapsedMs: 5426,
  reps: 0,
  poseFrames: 0,
  poseSeen: 0,
  modelReady: false,
  windowMs: null,
  reachCm: null,
  heldMs: 0,
  scaleReady: false,
  kneesStraight: true,
  finishMarked: false,
  movementStarted: false,
  handTimed: true,
});
assert(timed.value === 5.43 && timed.modelVersion === "clock-1", "The clock rounds to a hundredth");
assert(timed.method === "ai", "Shuttle and sprint drafts stay AI");

const reached = draftFromLive({
  mode: "reach",
  elapsedMs: 4000,
  reps: 0,
  poseFrames: 40,
  poseSeen: 35,
  modelReady: true,
  windowMs: null,
  reachCm: 31.4,
  heldMs: 2000,
  scaleReady: true,
  kneesStraight: true,
  finishMarked: false,
  movementStarted: false,
  handTimed: false,
});
assert(reached.method === "ai" && reached.value === 31 && reached.modelVersion === "pose-reach-1", "Sit and reach drafts are AI centimetres");

const noScale = draftFromLive({
  mode: "reach",
  elapsedMs: 4000,
  reps: 0,
  poseFrames: 10,
  poseSeen: 8,
  modelReady: true,
  windowMs: null,
  reachCm: null,
  heldMs: 0,
  scaleReady: false,
  kneesStraight: true,
  finishMarked: false,
  movementStarted: false,
  handTimed: false,
});
assert(noScale.validity === "recapture" && noScale.method === "ai", "An unmarked tape asks for a retake");

const taped = draftFromLive({
  mode: "tape",
  elapsedMs: 4000,
  reps: 0,
  poseFrames: 0,
  poseSeen: 0,
  modelReady: false,
  windowMs: null,
  reachCm: null,
  heldMs: 0,
  scaleReady: false,
  kneesStraight: true,
  finishMarked: false,
  movementStarted: false,
  handTimed: false,
});
assert(taped.method === "manual" && taped.value === null, "A filmed distance test waits for the tape");

const lowPhone = classifyDevice({ cores: 4, memoryGb: 2, ua: "iPhone OS 14_0" });
assert(lowPhone.tier === "low" && lowPhone.camera.width === 640 && lowPhone.preferCpu, "Baseline phones use low-power mode");
assert(poseBudget(lowPhone).intervalMs === Math.round(1000 / 12), "Low tier targets about 12 pose samples per second");
const midPhone = classifyDevice({ cores: 6, memoryGb: 4, ua: "Android 10" });
assert(midPhone.tier === "mid", "Mid phones stay balanced");
const highPhone = classifyDevice({ cores: 8, memoryGb: 8, ua: "Android 14" });
assert(highPhone.tier === "high" && highPhone.camera.width === 1280, "Strong phones keep 720p");
const constraints = cameraConstraints(lowPhone);
assert(
  typeof constraints.video === "object" &&
    constraints.video !== null &&
    "width" in constraints.video &&
    (constraints.video.width as { max?: number }).max === 640,
  "Low-power camera maxes at 640px wide",
);
assert(motionThreshold(50) === 0.03, "Fast cadence keeps the tight motion gate");
assert(motionThreshold(120) > 0.03, "Slow cadence widens the sudden-change gate");

const healthy = summarizePosePerf(
  Array.from({ length: 12 }, (_, index) => ({ at: 2000 + index * 80, durationMs: 40, processed: true })),
  3000,
  8,
);
assert(!healthy.tooSlow && healthy.fps >= 8, "A steady 12-ish pose rate is accepted");
const struggling = summarizePosePerf(
  Array.from({ length: 12 }, (_, index) => ({ at: 2000 + index * 250, durationMs: 220, processed: true })),
  5000,
  8,
);
assert(struggling.tooSlow, "A phone under the floor after warm-up is rejected");

console.log("domain checks passed");

function pointsWith(marks: Array<[number, number, number]>): Point[] {
  const points: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }));
  for (const [index, x, y] of marks) points[index] = { x, y, visibility: 1 };
  return points;
}
