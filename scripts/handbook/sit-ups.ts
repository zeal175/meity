import { DEFAULT_SIT_UP_CONFIG, SitUpAssessmentProcessor } from "../../lib/assessment-ai";
import { getProtocol, parseMeasurement, resolveVariant } from "../../lib/domain";
import {
  draftFromLive,
  initialRepState,
  recordMode,
  recordWindowMs,
  stepSitUp,
  type SitUpFrame,
} from "../../lib/measure";
import { attemptsFor } from "../../lib/select";
import { SIT_UP_DURATION_MS } from "../../lib/situps";
import type { Protocol } from "../../lib/types";
import { assert, section } from "./assert";
import { saveTrial, seededAthlete, sitUpContactPose, sitUpDownPose, TODAY } from "./helpers";

function frame(angle: number, opts: Partial<SitUpFrame> = {}): SitUpFrame {
  return {
    angle,
    wristsClasped: opts.wristsClasped ?? true,
    elbowsAtKnees: opts.elbowsAtKnees ?? false,
    elbowsOnMat: opts.elbowsOnMat ?? angle > 150,
    pushedOff: opts.pushedOff ?? false,
  };
}

/** Drive one legal rep through the live rule engine used by the camera path. */
function countLegalRep() {
  let state = initialRepState();
  state = stepSitUp(state, frame(170, { elbowsOnMat: true }), 0).state;
  state = stepSitUp(state, frame(90, { elbowsAtKnees: true, wristsClasped: true }), 500).state;
  return stepSitUp(state, frame(165, { elbowsOnMat: true, wristsClasped: true }), 1000);
}

export function testSitUps() {
  const log = section("sit-ups");
  const protocol = getProtocol("sit-ups") as Protocol;

  assert(protocol.attempts === 1, "Handbook: one sit-up trial");
  assert(protocol.higherIsBetter && protocol.unit === "reps", "Higher legal rep count wins");
  assert(protocol.precision === 0, "Reps are whole numbers");
  assert(recordMode("sit-ups") === "reps", "Live mode counts repetitions");
  assert(recordWindowMs("sit-ups", "U-12") === 45_000, "U-12 window is 45 s");
  assert(recordWindowMs("sit-ups", "12+") === 45_000, "12+ window is 45 s");
  assert(SIT_UP_DURATION_MS === 45_000, "Assessment processor uses the same 45 s window");
  assert(DEFAULT_SIT_UP_CONFIG.durationMs === 45_000, "Default AI config is 45 s");
  assert(resolveVariant("sit-ups", "2015-04-12", "female", TODAY).label === "45 second window", "Variant label");
  assert(
    resolveVariant("sit-ups", "2012-09-03", "male", TODAY).detail.includes("foul"),
    "Foul drops that repetition only",
  );

  assert(parseMeasurement("18", protocol) === 18, "Integer reps accepted");
  assert(parseMeasurement("12.5", protocol) === null, "Fractional reps rejected");

  const legal = countLegalRep();
  assert(legal.counted && legal.state.count === 1, "Elbows to knees then return to mat counts one live rep");

  let open = initialRepState();
  open = stepSitUp(open, frame(170, { elbowsOnMat: true }), 0).state;
  open = stepSitUp(open, frame(90, { elbowsAtKnees: true, wristsClasped: false }), 500).state;
  const openBack = stepSitUp(open, frame(165, { elbowsOnMat: true, wristsClasped: false }), 1000);
  assert(!openBack.counted && openBack.state.count === 0, "Unclasped hands: foul, no rep");

  let push = initialRepState();
  push = stepSitUp(push, frame(170, { elbowsOnMat: true }), 0).state;
  push = stepSitUp(push, frame(130, { pushedOff: true, elbowsOnMat: true }), 500).state;
  push = stepSitUp(push, frame(90, { elbowsAtKnees: true, wristsClasped: true, pushedOff: true }), 900).state;
  const pushBack = stepSitUp(push, frame(165, { elbowsOnMat: true }), 1400);
  assert(!pushBack.counted && pushBack.state.count === 0, "Elbow push-off: foul, no rep");

  let two = initialRepState();
  two = stepSitUp(two, frame(170, { elbowsOnMat: true }), 0).state;
  two = stepSitUp(two, frame(90, { elbowsAtKnees: true }), 500).state;
  two = stepSitUp(two, frame(165, { elbowsOnMat: true }), 1000).state;
  const flicker = stepSitUp(two, frame(80, { elbowsAtKnees: true }), 1100);
  assert(!flicker.counted && flicker.state.phase === "down", "Sub-350 ms flicker does not start the next rep");
  const secondUp = stepSitUp(flicker.state, frame(80, { elbowsAtKnees: true }), 1600);
  const second = stepSitUp(secondUp.state, frame(165, { elbowsOnMat: true }), 2100);
  assert(second.counted && second.state.count === 2, "Second legal return counts in realtime");

  const fullWindow = draftFromLive({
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
  assert(
    fullWindow.validity === "valid" && fullWindow.value === 18 && fullWindow.modelVersion === "pose-situp-1",
    "Full 45 s live window keeps the pose count",
  );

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
  assert(hidden.validity === "recapture" && hidden.value === null, "Poor live tracking coverage forces retake");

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
  assert(early.value === 7 && early.feedback?.includes("12.0s"), "Early stop still reports live reps so far");

  // Realtime landmark processor: coverage + duration gates for an official AI result.
  const processor = new SitUpAssessmentProcessor();
  let t = 0;
  // Establish floor with sustained down pose (>300 ms).
  for (let i = 0; i < 12; i += 1) {
    t += 50;
    processor.processFrame(sitUpDownPose(), t);
  }
  // Cycle toward contact and back enough times to accumulate tracked frames.
  for (let cycle = 0; cycle < 4; cycle += 1) {
    for (let i = 0; i < 8; i += 1) {
      t += 50;
      processor.processFrame(sitUpContactPose(), t);
    }
    for (let i = 0; i < 10; i += 1) {
      t += 50;
      processor.processFrame(sitUpDownPose(), t);
    }
  }
  const lost = processor.processFrame(null, t + 50);
  assert(
    lost.events.some((event) => event.type === "DETECTION_LOST"),
    "Live processor emits DETECTION_LOST when pose disappears",
  );

  const shortComplete = new SitUpAssessmentProcessor();
  for (let i = 0; i < 20; i += 1) shortComplete.processFrame(sitUpDownPose(), i * 40);
  const earlyDone = shortComplete.complete(12_000, 12_000);
  assert(
    earlyDone.events[0]?.type === "TEST_COMPLETED" && earlyDone.events[0]?.reason?.includes("45-second"),
    "Completing before 45 s is not a reliable AI result",
  );

  const covered = new SitUpAssessmentProcessor();
  for (let i = 0; i < 40; i += 1) covered.processFrame(sitUpDownPose(), i * 50);
  const done = covered.complete(45_000, 45_000);
  assert(done.events[0]?.type === "TEST_COMPLETED", "45 s completion event fires");
  assert(
    done.events[0]?.value === covered.snapshot().validReps || done.events[0]?.reason != null,
    "Result is either the live validReps or an explicit coverage failure — never silent",
  );

  let db = seededAthlete("ath_su");
  db = saveTrial(db, protocol, {
    id: "su1",
    assessmentId: "asm_su",
    value: 20,
    method: "ai",
    durationMs: 45000,
  });
  db = saveTrial(db, protocol, {
    id: "su2",
    assessmentId: "asm_su",
    value: 22,
    method: "ai",
    durationMs: 45000,
  });
  assert(attemptsFor(db, "asm_su").length === 1, "Second sit-up trial is blocked");

  log.pass("ONLY this test uses rep count — 45 s, legal form, live coverage");
}
