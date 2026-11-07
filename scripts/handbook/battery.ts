import { PROTOCOLS, allowsManualEntry, getProtocol, scoringLabel } from "../../lib/domain";
import { recordMode, recordWindowMs } from "../../lib/measure";
import { assert, section } from "./assert";
import { ALL_CODES } from "./helpers";

/** Cross-cutting handbook battery: every test is registered and wired to a capture mode. */
export function testBattery() {
  const log = section("battery");

  assert(PROTOCOLS.length === 10, "Battery has the ten SAI / KHOJ tests");
  for (const code of ALL_CODES) {
    const protocol = getProtocol(code);
    assert(protocol, `Protocol registered for ${code}`);
    assert(protocol!.procedure.length > 0, `${code} has handbook procedure steps`);
    assert(protocol!.valid.length > 0 || code === "height" || code === "weight", `${code} lists validity rules`);
    assert(recordMode(code) != null, `${code} maps to a live record mode`);
  }

  assert(recordWindowMs("sit-ups") === 45_000, "Only sit-ups use a fixed timed window");
  for (const code of ALL_CODES.filter((item) => item !== "sit-ups")) {
    assert(recordWindowMs(code) === null, `${code} has no sit-up-style countdown window`);
  }

  assert(!allowsManualEntry("sit-reach"), "Sit and reach: no typed fallback");
  assert(!allowsManualEntry("shuttle"), "Shuttle: no typed fallback");
  assert(allowsManualEntry("sit-ups"), "Sit-ups: assessor may enter a manual count");
  assert(allowsManualEntry("height"), "Height: manual stadiometer always available");

  assert(scoringLabel(getProtocol("sit-ups")!) === "1 trial", "Sit-ups scoring label");
  assert(scoringLabel(getProtocol("sprint-30")!) === "2 trials, fastest counts", "Sprint scoring label");
  assert(scoringLabel(getProtocol("broad-jump")!) === "3 trials, best counts", "Broad jump scoring label");

  assert(recordMode("height") === "none" && recordMode("weight") === "none", "Instruments stay off-camera");
  assert(recordMode("sit-ups") === "reps", "Sit-ups counted live");
  assert(
    recordMode("sprint-30") === "clock" && recordMode("shuttle") === "clock" && recordMode("endurance") === "clock",
    "Timed tests use the live clock",
  );
  assert(recordMode("sit-reach") === "reach", "Sit and reach uses in-frame tape");
  assert(
    recordMode("vertical-jump") === "tape" &&
      recordMode("broad-jump") === "tape" &&
      recordMode("medicine-ball") === "tape",
    "Distance tests film then take a tape reading",
  );

  log.pass("ten tests mapped to handbook capture modes");
}
