import { getProtocol, parseMeasurement, pickBest } from "../../lib/domain";
import { draftFromLive, recordMode } from "../../lib/measure";
import { attemptsFor } from "../../lib/select";
import type { Protocol } from "../../lib/types";
import { assert, section } from "./assert";
import { blankAttempt, saveTrial, seededAthlete } from "./helpers";

export function testBroadJump() {
  const log = section("broad-jump");
  const protocol = getProtocol("broad-jump") as Protocol;

  assert(protocol.attempts === 3, "Handbook: three standing broad jumps");
  assert(protocol.higherIsBetter && protocol.unit === "cm", "Best line-to-heel distance in cm");
  assert(recordMode("broad-jump") === "tape", "Pose alone is not a calibrated ground distance");
  assert(protocol.objective.includes("nearer heel"), "Score is take-off line to nearer heel");

  const filmed = draftFromLive({
    mode: "tape",
    elapsedMs: 3500,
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
  assert(filmed.value === null && filmed.method === "manual", "After film, assessor enters the tape");

  assert(parseMeasurement("191", protocol) === 191, "Whole centimetres for broad jump");
  assert(
    pickBest(
      [
        blankAttempt({ id: "1", value: 180, validity: "valid" }),
        blankAttempt({ id: "2", value: 191, validity: "valid" }),
        blankAttempt({ id: "3", value: 200, validity: "invalid" }),
      ],
      true,
    )?.value === 191,
    "Best valid broad jump counts; fouls skipped",
  );

  let db = seededAthlete("ath_bj");
  for (let i = 1; i <= 3; i += 1) {
    db = saveTrial(db, protocol, { id: `bj${i}`, assessmentId: "asm_bj", value: 170 + i });
  }
  assert(attemptsFor(db, "asm_bj").length === 3, "Three broad-jump trials stored");
  db = saveTrial(db, protocol, { id: "bj4", assessmentId: "asm_bj", value: 250 });
  assert(attemptsFor(db, "asm_bj").length === 3, "Fourth broad jump blocked");

  log.pass("score is cm to nearer heel (not reps): best of 3");
}
