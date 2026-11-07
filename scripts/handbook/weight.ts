import { bodyMassIndex, getProtocol, parseMeasurement } from "../../lib/domain";
import { recordMode } from "../../lib/measure";
import { attemptsFor } from "../../lib/select";
import type { Protocol } from "../../lib/types";
import { assert, section } from "./assert";
import { saveTrial, seededAthlete } from "./helpers";

export function testWeight() {
  const log = section("weight");
  const protocol = getProtocol("weight") as Protocol;

  assert(protocol.attempts === 1, "Handbook: weight is a single scale reading");
  assert(protocol.unit === "kg" && protocol.precision === 0, "Handbook: nearest kilogram");
  assert(recordMode("weight") === "none", "No camera measurement for mass");
  assert(parseMeasurement("54.6", protocol) === 55, "54.6 kg stores as 55");
  assert(parseMeasurement("-1", protocol) === null, "Negative mass is refused");
  assert(bodyMassIndex(170, 68) === 23.5, "BMI uses saved height and weight when both exist");

  let db = seededAthlete("ath_w");
  db = saveTrial(db, protocol, { id: "w1", assessmentId: "asm_w", value: 55 });
  db = saveTrial(db, protocol, { id: "w2", assessmentId: "asm_w", value: 56 });
  assert(attemptsFor(db, "asm_w").length === 1, "Extra weight trials are blocked");

  log.pass("scale entry + single trial");
}
