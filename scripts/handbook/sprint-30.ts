import { getProtocol, parseMeasurement, pickBest } from "../../lib/domain";
import {
  draftFromLive,
  initialSprintState,
  recordMode,
  stepSprint,
} from "../../lib/measure";
import { attemptsFor } from "../../lib/select";
import type { Protocol } from "../../lib/types";
import { assert, section } from "./assert";
import { blankAttempt, saveTrial, seededAthlete } from "./helpers";

export function testSprint30() {
  const log = section("sprint-30");
  const protocol = getProtocol("sprint-30") as Protocol;

  assert(protocol.attempts === 2, "Handbook: two 30 m trials");
  assert(!protocol.higherIsBetter, "Faster time wins");
  assert(protocol.precision === 2 && protocol.unit === "s", "Times to 0.01 s");
  assert(recordMode("sprint-30") === "clock", "Live timing uses the recording clock");
  assert(protocol.objective.includes("first movement"), "Clock starts on first movement");
  assert(protocol.objective.toLowerCase().includes("torso"), "Clock stops when torso reaches finish");

  assert(parseMeasurement("5.426", protocol) === 5.43, "Sprint parse rounds to hundredths");
  assert(
    pickBest(
      [
        blankAttempt({ id: "a", value: 5.4, validity: "valid", unit: "s" }),
        blankAttempt({ id: "b", value: 5.1, validity: "valid", unit: "s" }),
        blankAttempt({ id: "c", value: 4.8, validity: "invalid", unit: "s" }),
      ],
      false,
    )?.value === 5.1,
    "Fastest valid sprint counts; fouls ignored",
  );

  let gate = initialSprintState();
  for (let i = 0; i < 8; i += 1) gate = stepSprint(gate, 0.2, 0.8, i * 40);
  gate = stepSprint(gate, 0.26, 0.8, 400);
  assert(gate.phase === "running" && gate.startedAt === 400, "Stillness then movement starts the live clock");
  gate = stepSprint(gate, 0.81, 0.8, 1200);
  assert(gate.phase === "finished" && gate.finishedAt === 1200, "Finish-line cross stops the live clock");
  assert(gate.finishedAt! - gate.startedAt! === 800, "Live duration is finish minus first movement");

  let hand = initialSprintState();
  for (let i = 0; i < 8; i += 1) hand = stepSprint(hand, 0.2, null, i * 40);
  hand = stepSprint(hand, 0.26, null, 400);
  assert(hand.phase === "running", "Without a finish mark the sprint still starts");
  hand = stepSprint(hand, 0.9, null, 900);
  assert(hand.phase === "running", "Without a finish mark the sprint does not auto-finish");

  const timed = draftFromLive({
    mode: "clock",
    elapsedMs: 5426,
    reps: 0,
    poseFrames: 10,
    poseSeen: 10,
    modelReady: true,
    windowMs: null,
    reachCm: null,
    heldMs: 0,
    scaleReady: false,
    kneesStraight: true,
    finishMarked: true,
    movementStarted: true,
    handTimed: false,
  });
  assert(timed.value === 5.43 && timed.modelVersion === "clock-1", "Live clock drafts to 0.01 s");
  assert(timed.feedback?.includes("first body movement"), "Draft feedback names first-movement start");

  let db = seededAthlete("ath_sp");
  db = saveTrial(db, protocol, { id: "sp1", assessmentId: "asm_sp", value: 5.4 });
  db = saveTrial(db, protocol, { id: "sp2", assessmentId: "asm_sp", value: 5.2 });
  db = saveTrial(db, protocol, { id: "sp3", assessmentId: "asm_sp", value: 5.0 });
  assert(attemptsFor(db, "asm_sp").length === 2, "Third sprint trial is blocked");

  log.pass("score is seconds (not reps): first movement → finish, faster of 2");
}
