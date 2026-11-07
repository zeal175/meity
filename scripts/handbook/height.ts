import { convertCalibratedPixelHeight } from "../../lib/heightEstimation";
import {
  getProtocol,
  isValidHeightCalibration,
  parseMeasurement,
  resolveVariant,
} from "../../lib/domain";
import { recordMode } from "../../lib/measure";
import { attemptsFor } from "../../lib/select";
import type { HeightCalibration, Protocol } from "../../lib/types";
import { assert, section } from "./assert";
import { saveTrial, seededAthlete, TODAY } from "./helpers";

export function testHeight() {
  const log = section("height");
  const protocol = getProtocol("height") as Protocol;

  assert(protocol.attempts === 1, "Handbook: height is a single reading");
  assert(protocol.unit === "cm", "Handbook: height is centimetres");
  assert(recordMode("height") === "none", "Live capture does not replace the stadiometer by default");
  assert(resolveVariant("height", "2015-01-01", "female", TODAY).label === "Under 12", "Age group labels height");

  assert(parseMeasurement("167.35", protocol) === 167.35, "Manual height keeps entered precision");
  assert(parseMeasurement("29", protocol) === null, "Rejects stature below the sanity floor");
  assert(parseMeasurement("301", protocol) === null, "Rejects stature above the sanity ceiling");

  const calibration: HeightCalibration = {
    referenceHeightCm: 170,
    referencePixelHeight: 312,
    referenceImageWidth: 640,
    referenceImageHeight: 480,
    feetLineFrac: 0.92,
    calibratedAt: "2026-04-04T10:00:00.000Z",
  };
  assert(isValidHeightCalibration(calibration), "Measured reference calibration is accepted for AI height");
  assert(
    !isValidHeightCalibration({ ...calibration, calibratedAt: "prototype-default" }),
    "Placeholder calibration cannot be used live",
  );
  assert(
    convertCalibratedPixelHeight(350, 480, calibration) === 190.7,
    "AI height scales pixel stature from the saved reference",
  );

  let db = seededAthlete();
  db = saveTrial(db, protocol, {
    id: "h1",
    assessmentId: "asm_h",
    value: 167.35,
    method: "ai",
    confidence: null,
  });
  db = saveTrial(db, protocol, { id: "h2", assessmentId: "asm_h", value: 168 });
  assert(attemptsFor(db, "asm_h").length === 1, "Only one height trial is stored");
  assert(db.attempts[0]?.confidence === null, "AI height does not fabricate confidence");

  log.pass("stadiometer + calibrated AI rules");
}
