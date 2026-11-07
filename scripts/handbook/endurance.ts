import { formatMeasurement, getProtocol, parseMeasurement, resolveVariant } from "../../lib/domain";
import { recordMode, recordWindowMs } from "../../lib/measure";
import { attemptsFor } from "../../lib/select";
import type { Protocol } from "../../lib/types";
import { assert, section } from "./assert";
import { saveTrial, seededAthlete, TODAY } from "./helpers";

export function testEndurance() {
  const log = section("endurance");
  const protocol = getProtocol("endurance") as Protocol;

  assert(protocol.attempts === 1, "Handbook: one endurance attempt");
  assert(!protocol.higherIsBetter, "Lower finish time is better");
  assert(protocol.unit === "s" && protocol.precision === 1, "Finish time to 0.1 s");
  assert(resolveVariant("endurance", "2015-04-12", "female", TODAY).label === "800 m", "U-12 runs 800 m");
  assert(resolveVariant("endurance", "2012-09-03", "male", TODAY).label === "800 m", "12+ also runs 800 m");
  assert(recordWindowMs("endurance") === null, "No fixed 45 s style window — full race distance");
  assert(recordMode("endurance") === "clock", "Assessor times the finish on the recording clock");
  assert(protocol.objective.includes("800"), "Course distance is 800 m");
  assert(protocol.objective.toLowerCase().includes("no device"), "Athlete wears no timing device");

  assert(parseMeasurement("185.26", protocol) === 185.3, "Endurance rounds to 0.1 s");
  assert(formatMeasurement(185.3, protocol) === "3:05.3", "Display uses m:ss.s");

  let db = seededAthlete("ath_en");
  db = saveTrial(db, protocol, { id: "en1", assessmentId: "asm_en", value: 185.3 });
  db = saveTrial(db, protocol, { id: "en2", assessmentId: "asm_en", value: 180 });
  assert(attemptsFor(db, "asm_en").length === 1, "Second endurance trial blocked");

  log.pass("score is finish time (not reps): 800 m, one attempt");
}
