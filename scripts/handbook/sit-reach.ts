import { allowsManualEntry, getProtocol, parseMeasurement, pickBest } from "../../lib/domain";
import {
  draftFromLive,
  initialReachHold,
  reachCm,
  recordMode,
  stepReachHold,
} from "../../lib/measure";
import { attemptsFor } from "../../lib/select";
import type { Protocol } from "../../lib/types";
import { assert, section } from "./assert";
import { blankAttempt, saveTrial, seededAthlete } from "./helpers";

export function testSitReach() {
  const log = section("sit-reach");
  const protocol = getProtocol("sit-reach") as Protocol;

  assert(protocol.attempts === 3, "Handbook: three sit-and-reach trials");
  assert(protocol.higherIsBetter, "Best (furthest) reach counts");
  assert(protocol.precision === 0 && protocol.unit === "cm", "Whole centimetres on the floor tape");
  assert(recordMode("sit-reach") === "reach", "Live mode reads the tape in frame");
  assert(!allowsManualEntry("sit-reach"), "Typed fallback is disabled; tape must be in frame");

  const heel = { x: 0.3, y: 0.5, cm: 23 };
  const far = { x: 0.8, y: 0.5, cm: 53 };
  assert(
    Math.round(reachCm({ x: 0.3, y: 0.5, visibility: 1 }, heel, far) ?? -1) === 23,
    "23 cm mark is the heel line — do not subtract 23",
  );
  assert(
    Math.round(reachCm({ x: 0.8, y: 0.5, visibility: 1 }, heel, far) ?? -1) === 53,
    "Far mark maps to 53 cm on the tape",
  );

  let hold = initialReachHold();
  hold = stepReachHold(hold, 29, true, 0);
  hold = stepReachHold(hold, 29.2, true, 1000);
  assert(!hold.accepted, "Hold under 2 seconds is not a score");
  hold = stepReachHold(hold, 29.1, true, 2100);
  assert(hold.accepted && Math.round(hold.bestCm ?? 0) === 29, "2 second stable hold is accepted");
  assert(
    stepReachHold(initialReachHold(), 30, false, 2500).kneesBent,
    "Bent knees flag the attempt as illegal form",
  );

  let locked = initialReachHold();
  locked = stepReachHold(locked, 29, true, 0);
  locked = stepReachHold(locked, 29.1, true, 2100);
  assert(locked.accepted && Math.round(locked.bestCm ?? 0) === 29, "Hold locks at 2 seconds");
  locked = stepReachHold(locked, 29.1, false, 2500);
  assert(
    locked.accepted && Math.round(locked.bestCm ?? 0) === 29 && locked.kneesBent,
    "Pose flicker after a locked hold must keep the live score",
  );
  locked = stepReachHold(locked, null, true, 2600);
  assert(
    locked.accepted && Math.round(locked.bestCm ?? 0) === 29,
    "Brief fingertip loss after lock must keep the live score",
  );

  const held = draftFromLive({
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
  assert(held.validity === "valid" && held.value === 31 && held.method === "ai", "Live reach drafts whole cm");

  const shortHold = draftFromLive({
    mode: "reach",
    elapsedMs: 4000,
    reps: 0,
    poseFrames: 40,
    poseSeen: 35,
    modelReady: true,
    windowMs: null,
    reachCm: 31,
    heldMs: 900,
    scaleReady: true,
    kneesStraight: true,
    finishMarked: false,
    movementStarted: false,
    handTimed: false,
  });
  assert(shortHold.validity === "recapture", "Live session rejects a reach without the 2 s hold");

  const best = pickBest(
    [
      blankAttempt({ id: "a", value: 27, validity: "valid" }),
      blankAttempt({ id: "b", value: 31, validity: "valid" }),
      blankAttempt({ id: "c", value: 40, validity: "invalid" }),
    ],
    true,
  );
  assert(best?.value === 31, "Best valid trial wins; fouls are skipped");

  assert(parseMeasurement("28", protocol) === 28, "Integer cm parse");
  let db = seededAthlete("ath_sr");
  for (let i = 1; i <= 3; i += 1) {
    db = saveTrial(db, protocol, { id: `sr${i}`, assessmentId: "asm_sr", value: 20 + i });
  }
  db = saveTrial(db, protocol, { id: "sr4", assessmentId: "asm_sr", value: 99 });
  assert(attemptsFor(db, "asm_sr").length === 3, "Fourth sit-and-reach trial is blocked");

  log.pass("score is cm (not reps): heel line, 2 s hold, best of 3");
}
