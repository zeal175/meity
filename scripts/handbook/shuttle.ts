import { allowsManualEntry, getProtocol, parseMeasurement, pickBest } from "../../lib/domain";
import { draftFromLive, recordMode } from "../../lib/measure";
import { attemptsFor } from "../../lib/select";
import type { Protocol } from "../../lib/types";
import { assert, section } from "./assert";
import { blankAttempt, saveTrial, seededAthlete } from "./helpers";

export function testShuttle() {
  const log = section("shuttle");
  const protocol = getProtocol("shuttle") as Protocol;

  assert(protocol.attempts === 1, "Handbook: one 4×10 m shuttle trial");
  assert(!protocol.higherIsBetter, "Faster shuttle time wins");
  assert(protocol.precision === 2 && protocol.unit === "s", "Shuttle times to 0.01 s");
  assert(recordMode("shuttle") === "clock", "Score is the live clock");
  assert(!allowsManualEntry("shuttle"), "Typed shuttle times are not allowed");
  assert(protocol.procedure.some((step) => step.toLowerCase().includes("hand")), "Hand touch on each line");
  assert(protocol.procedure.some((step) => step.includes("four") || step.includes("4")), "Four 10 m legs");

  assert(parseMeasurement("12.345", protocol) === 12.35, "Shuttle parse rounds to hundredths");
  assert(
    pickBest([blankAttempt({ id: "only", value: 11.2, validity: "valid", unit: "s" })], false)?.value === 11.2,
    "Single valid shuttle is the score",
  );

  const timed = draftFromLive({
    mode: "clock",
    elapsedMs: 11240,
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
  assert(timed.value === 11.24 && timed.method === "ai", "Live shuttle draft is AI clock, not typed");
  assert(timed.feedback?.toLowerCase().includes("hand timed"), "Hand-timed shuttle is labelled");

  let db = seededAthlete("ath_sh");
  db = saveTrial(db, protocol, { id: "sh1", assessmentId: "asm_sh", value: 11.2, method: "ai" });
  db = saveTrial(db, protocol, { id: "sh2", assessmentId: "asm_sh", value: 10.9, method: "ai" });
  assert(attemptsFor(db, "asm_sh").length === 1, "Second shuttle trial is blocked");

  log.pass("one trial, clock only, no typed fallback");
}
