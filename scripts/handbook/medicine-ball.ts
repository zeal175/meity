import { getProtocol, parseMeasurement, pickBest, resolveVariant } from "../../lib/domain";
import { draftFromLive, recordMode } from "../../lib/measure";
import { attemptsFor } from "../../lib/select";
import type { Protocol } from "../../lib/types";
import { assert, section } from "./assert";
import { blankAttempt, saveTrial, seededAthlete, TODAY } from "./helpers";

export function testMedicineBall() {
  const log = section("medicine-ball");
  const protocol = getProtocol("medicine-ball") as Protocol;

  assert(protocol.attempts === 3, "Handbook: three throw attempts");
  assert(protocol.unit === "m" && protocol.precision === 2, "Distance to 0.01 m");
  assert(recordMode("medicine-ball") === "tape", "Film then enter first landing");
  assert(resolveVariant("medicine-ball", "2015-04-12", "female", TODAY).label === "1 kg ball", "Girls: 1 kg");
  assert(resolveVariant("medicine-ball", "2015-04-12", "male", TODAY).label === "2 kg ball", "Boys U-12: 2 kg");
  assert(resolveVariant("medicine-ball", "2012-09-03", "male", TODAY).label === "2 kg ball", "Boys 12+: 2 kg");
  assert(resolveVariant("medicine-ball", "2008-01-20", "female", TODAY).label === "1 kg ball", "Women: 1 kg");

  assert(parseMeasurement("5.426", protocol) === 5.43, "Throw distance rounds to 0.01 m");
  assert(
    pickBest(
      [
        blankAttempt({ id: "1", value: 4.2, validity: "valid", unit: "m" }),
        blankAttempt({ id: "2", value: 5.1, validity: "valid", unit: "m" }),
        blankAttempt({ id: "3", value: 6.0, validity: "invalid", unit: "m" }),
      ],
      true,
    )?.value === 5.1,
    "Best valid throw counts",
  );

  const filmed = draftFromLive({
    mode: "tape",
    elapsedMs: 5000,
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
  assert(filmed.value === null, "No trajectory-invented throw distance");

  let db = seededAthlete("ath_mb");
  for (let i = 1; i <= 3; i += 1) {
    db = saveTrial(db, protocol, { id: `mb${i}`, assessmentId: "asm_mb", value: 4 + i * 0.1 });
  }
  db = saveTrial(db, protocol, { id: "mb4", assessmentId: "asm_mb", value: 9 });
  assert(attemptsFor(db, "asm_mb").length === 3, "Fourth medicine-ball throw blocked");

  log.pass("score is metres (not reps): sex-based ball, best of 3");
}
