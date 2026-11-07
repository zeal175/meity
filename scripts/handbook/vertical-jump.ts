import { getProtocol, parseMeasurement, pickBest } from "../../lib/domain";
import { draftFromLive, recordMode } from "../../lib/measure";
import { attemptsFor } from "../../lib/select";
import type { Protocol } from "../../lib/types";
import { assert, section } from "./assert";
import { blankAttempt, saveTrial, seededAthlete } from "./helpers";

export function testVerticalJump() {
  const log = section("vertical-jump");
  const protocol = getProtocol("vertical-jump") as Protocol;

  assert(protocol.attempts === 3, "Handbook: three vertical jump attempts");
  assert(protocol.higherIsBetter && protocol.unit === "cm", "Best jump-reach difference in cm");
  assert(recordMode("vertical-jump") === "tape", "Camera films; score is the wall-scale difference");
  assert(parseMeasurement("42", protocol) === 42, "Difference is entered after the film");
  assert(parseMeasurement("-1", protocol) === null, "Negative jump height is refused");

  const filmed = draftFromLive({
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
  assert(filmed.method === "manual" && filmed.value === null, "Live film does not invent a jump height");

  assert(
    pickBest(
      [
        blankAttempt({ id: "1", value: 38, validity: "valid" }),
        blankAttempt({ id: "2", value: 41, validity: "valid" }),
        blankAttempt({ id: "3", value: 50, validity: "invalid" }),
      ],
      true,
    )?.value === 41,
    "Best valid vertical jump counts",
  );

  let db = seededAthlete("ath_vj");
  for (let i = 1; i <= 3; i += 1) {
    db = saveTrial(db, protocol, { id: `vj${i}`, assessmentId: "asm_vj", value: 30 + i });
  }
  db = saveTrial(db, protocol, { id: "vj4", assessmentId: "asm_vj", value: 99 });
  assert(attemptsFor(db, "asm_vj").length === 3, "Fourth vertical jump is blocked");

  log.pass("score is cm difference (not reps): best of 3, tape after film");
}
