import { createAthlete, grantConsent, revokeConsent, saveAttempt } from "../lib/actions";
import {
  ageGroup,
  ageYears,
  isMinor,
  pickBest,
  resolveVariant,
} from "../lib/domain";
import { loadSample } from "../lib/sample";
import { attemptsFor, canCapture, consentFor } from "../lib/select";
import { simulateAttempt } from "../lib/simulate";
import { emptyDb, type Protocol } from "../lib/types";
import { getProtocol } from "../lib/domain";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const today = new Date(2026, 10, 2);

assert(ageYears("2015-04-12", today) === 11, "Ananya should be 11");
assert(ageGroup("2015-04-12", today) === "U-12", "Ananya is under 12");
assert(isMinor("2015-04-12", today), "Ananya is a minor");
assert(ageYears("2012-09-03", today) === 14, "Rohan should be 14");
assert(ageGroup("2012-09-03", today) === "12+", "Rohan is 12 and over");
assert(isMinor("2012-09-03", today), "Rohan is a minor");
assert(ageYears("2008-01-20", today) === 18, "Kavya should be 18");
assert(!isMinor("2008-01-20", today), "Kavya is an adult");

assert(resolveVariant("sit-ups", "2015-04-12", "female", today).label === "30 second window", "U-12 sit-ups");
assert(resolveVariant("sit-ups", "2012-09-03", "male", today).label === "45 second window", "12+ sit-ups");
assert(resolveVariant("endurance", "2015-04-12", "female", today).label === "800 m", "U-12 endurance");
assert(resolveVariant("endurance", "2012-09-03", "male", today).label === "1.6 km", "12+ endurance");
assert(resolveVariant("medicine-ball", "2015-04-12", "female", today).label === "1 kg ball", "girl ball");
assert(resolveVariant("medicine-ball", "2012-09-03", "male", today).label === "2 kg ball", "boy 12+ ball");
assert(resolveVariant("medicine-ball", "2008-01-20", "female", today).label === "1 kg ball", "woman ball");

const sample = loadSample(emptyDb(), "Coach");
const sit = attemptsFor(sample, "asm_ananya_sit");
const bestSit = pickBest(sit, true);
assert(bestSit?.value === 29, "Best sit and reach is 29, skipping the foul");
assert(sit.length === 3, "Three sit and reach attempts stored");
const jump = attemptsFor(sample, "asm_kavya_jump");
assert(pickBest(jump, true)?.value === 191, "Best broad jump is 191");
assert(canCapture(consentFor(sample, "ath_ananya")), "Ananya consent allows capture");
assert(!canCapture(consentFor(sample, "ath_rohan")), "Rohan has no consent");
assert(sample.media.every((item) => item.cloudPath === null && item.uploadedAt === null), "No media uploaded");
assert(sample.assessments.every((item) => item.syncStatus === "queued"), "Results stay queued");

const revoked = revokeConsent(sample, "ath_ananya", "Coach");
assert(!canCapture(consentFor(revoked, "ath_ananya")), "Revoke blocks capture");

const blocked = grantConsent(emptyDb(), {
  id: "c1",
  athleteId: "missing",
  grantedBy: "Guardian",
  scopes: { capture: true, storage: false, analysis: true, sharing: false },
  actor: "Coach",
});
assert(blocked.consents.length === 0, "Partial consent is refused");

const sitUps = getProtocol("sit-ups") as Protocol;
let capped = createAthlete(emptyDb(), {
  id: "ath_cap",
  name: "Cap Test",
  dob: "2014-01-01",
  sex: "male",
  organisation: "School",
  guardianName: "Parent",
  actor: "Coach",
});
capped = saveAttempt(capped, {
  id: "one",
  assessmentId: null,
  newAssessmentId: "asm_cap",
  athleteId: "ath_cap",
  assessorName: "Coach",
  testCode: "sit-ups",
  variantLabel: "30 second window",
  deviceInfo: "test",
  value: 20,
  confidence: 80,
  validity: "valid",
  method: "ai",
  invalidReason: null,
  feedback: null,
  durationMs: 30000,
  modelVersion: "prototype-rules-0",
  mediaId: "med_cap",
});
capped = saveAttempt(capped, {
  id: "two",
  assessmentId: "asm_cap",
  newAssessmentId: "asm_cap",
  athleteId: "ath_cap",
  assessorName: "Coach",
  testCode: "sit-ups",
  variantLabel: "30 second window",
  deviceInfo: "test",
  value: 22,
  confidence: 80,
  validity: "valid",
  method: "ai",
  invalidReason: null,
  feedback: null,
  durationMs: 30000,
  modelVersion: "prototype-rules-0",
  mediaId: "med_cap_2",
});
assert(attemptsFor(capped, "asm_cap").length === 1, "Sit-ups keep a single trial");
assert(capped.media.length === 1, "Extra sit-up did not store media");
assert(capped.media[0]?.cloudPath === null, "Cap media stays local");

const sprint = getProtocol("sprint-30") as Protocol;
const times = pickBest(
  [
    { ...sit[0], id: "a", value: 5.4, validity: "valid" as const },
    { ...sit[0], id: "b", value: 5.1, validity: "valid" as const },
    { ...sit[0], id: "c", value: 4.8, validity: "invalid" as const },
  ],
  sprint.higherIsBetter,
);
assert(times?.value === 5.1, "Sprint keeps the fastest valid time");

const measured = simulateAttempt({
  protocol: sitUps,
  seed: "demo",
  elapsedMs: 4000,
  variantLabel: "30 second window",
});
assert(measured.validity === "valid" && measured.confidence != null && measured.confidence >= 60, "Long clip measures");
assert(measured.modelVersion === "prototype-rules-0", "Model version is the rules stand-in");

const short = simulateAttempt({
  protocol: sitUps,
  seed: "demo",
  elapsedMs: 400,
  variantLabel: "30 second window",
});
assert(short.validity === "recapture" && short.value === null, "Short clip asks for a retake");

console.log("domain checks passed");
