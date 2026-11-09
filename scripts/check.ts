/**
 * Domain, storage-shape, device and translation checks. The analyzers have their own
 * end-to-end simulations in scripts/check-analyzers.ts, and Hindi coverage is checked by
 * scripts/check-i18n.ts; `npm run check` runs all three.
 */
import { createAthlete, grantConsent, removeMedia, revokeConsent, saveAttempt } from "../lib/actions";
import { bmiForAgeZ, bmiReading } from "../lib/bmi";
import { cameraConstraints, classifyDevice, motionThreshold, poseBudget, summarizePosePerf } from "../lib/device";
import {
  ageGroup,
  ageYears,
  allowsManualEntry,
  bodyMassIndex,
  formatMeasurement,
  formatResult,
  getProtocol,
  isMinor,
  parseMeasurement,
  pickBest,
  resolveVariant,
  scoringLabel,
} from "../lib/domain";
import { translate } from "../lib/i18n";
import { bandFor, midParentalHeight, nextTest, percentileRank, resultIndex, standingFor } from "../lib/norms";
import { loadSample } from "../lib/sample";
import { athleteSummary, attemptsFor, canCapture, consentFor } from "../lib/select";
import {
  emptyDb,
  type Assessment,
  type Athlete,
  type Attempt,
  type DB,
  type Method,
  type Protocol,
  type Sex,
  type TestCode,
  type Validity,
} from "../lib/types";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const today = new Date(2026, 10, 2);
const P = (code: string) => getProtocol(code) as Protocol;

// ---------- ages and handbook variants ----------
assert(ageYears("2015-04-12", today) === 11, "Ananya should be 11");
assert(ageGroup("2015-04-12", today) === "U-12", "Ananya is under 12");
assert(isMinor("2015-04-12", today), "Ananya is a minor");
assert(ageYears("2012-09-03", today) === 14, "Rohan should be 14");
assert(ageGroup("2012-09-03", today) === "12+", "Rohan is 12 and over");
assert(ageYears("2008-01-20", today) === 18, "Kavya should be 18");
assert(!isMinor("2008-01-20", today), "Kavya is an adult");

// The SAI handbook overrides the concept note: 45 s sit-ups and 800 m for every age, 2 kg / 1 kg ball by sex.
assert(resolveVariant("sit-ups", "2015-04-12", "female", today).windowMs === 45000, "U-12 sit-ups are 45 s");
assert(resolveVariant("sit-ups", "2012-09-03", "male", today).windowMs === 45000, "12+ sit-ups are 45 s");
assert(resolveVariant("endurance", "2015-04-12", "female", today).distanceM === 800, "U-12 endurance is 800 m");
assert(resolveVariant("endurance", "2012-09-03", "male", today).distanceM === 800, "12+ endurance is 800 m");
assert(resolveVariant("medicine-ball", "2015-04-12", "female", today).ballKg === 1, "Girls throw 1 kg");
assert(resolveVariant("medicine-ball", "2015-04-12", "male", today).ballKg === 2, "Boys under 12 throw 2 kg");
assert(resolveVariant("medicine-ball", "2012-09-03", "male", today).ballKg === 2, "Boys 12+ throw 2 kg");
assert(resolveVariant("medicine-ball", "2008-01-20", "female", today).ballKg === 1, "Women throw 1 kg");

// ---------- protocols and typed results ----------
assert(P("shuttle").attempts === 1, "Shuttle allows one attempt");
assert(P("medicine-ball").attempts === 3, "Medicine ball allows three attempts");
assert(P("sprint-30").attempts === 2 && P("sprint-30").precision === 2, "Sprint: two trials, hundredths");
assert(P("sit-ups").attempts === 1, "Sit-ups: one trial");
assert(P("weight").precision === 0, "Weight is whole kilograms (handbook)");
assert(parseMeasurement("54.6", P("weight")) === 55, "Weight 54.6 stores as 55");
assert(parseMeasurement("5.426", P("sprint-30")) === 5.43, "Sprint 5.426 stores as 5.43");
assert(parseMeasurement("12.5", P("sit-ups")) === null, "Sit-up counts reject fractions");
assert(parseMeasurement("3:12.5", P("endurance")) === 192.5, "800 m accepts m:ss.s");
assert(parseMeasurement("3:75", P("endurance")) === null, "800 m rejects 75 seconds");
assert(parseMeasurement("4,94", P("medicine-ball")) === 4.94, "A decimal comma is read");
assert(formatMeasurement(192.5, P("endurance")) === "3:12.5", "800 m shows m:ss.s");
assert(scoringLabel(P("sprint-30")) === "2 trials, fastest counts", "Sprint scoring label");
assert(!allowsManualEntry("sit-reach") && !allowsManualEntry("shuttle"), "Reach and shuttle rely on the app's own reading");
assert(allowsManualEntry("medicine-ball") && allowsManualEntry("broad-jump"), "Throw and jump allow a tape fallback");

// ---------- BMI ----------
assert(bodyMassIndex(170, 68) === 23.5, "BMI uses height and weight");
const adult = bmiReading(170, 68, "2000-01-01", "female", today);
assert(adult?.category === "Overweight" && adult.basis.includes("India"), "Adults use the Indian 23 / 25 cut-offs");

// WHO 2007 BMI-for-age. The LMS z-score must land on the SD lines WHO publishes in the same tables:
// [sex, month, SD3neg, SD2neg, SD1, SD2, SD3, SD4]. SD4 checks WHO's linear rule beyond +3 SD.
const WHO_SD_LINES: Array<[Sex, number, number, number, number, number, number, number]> = [
  ["male", 61, 12.118, 13.031, 16.645, 18.259, 20.166, 22.072],
  ["male", 120, 12.775, 13.735, 18.48, 21.4, 26.073, 30.746],
  ["male", 155, 13.766, 14.892, 20.751, 24.658, 31.551, 38.444],
  ["male", 228, 15.855, 17.554, 25.449, 29.716, 35.516, 41.317],
  ["female", 61, 11.77, 12.748, 16.87, 18.858, 21.34, 23.821],
  ["female", 120, 12.378, 13.47, 19.032, 22.57, 28.378, 34.185],
  ["female", 155, 13.569, 14.891, 21.719, 26.107, 33.322, 40.538],
  ["female", 228, 14.724, 16.497, 24.965, 29.67, 36.179, 42.689],
];
for (const [sex, month, ...lines] of WHO_SD_LINES) {
  [-3, -2, 1, 2, 3, 4].forEach((sd, i) => {
    const z = bmiForAgeZ(lines[i], month, sex);
    assert(z != null && Math.abs(z - sd) < 0.01, `WHO ${sex} ${month} months: the ${sd} SD line gives z ${z}`);
  });
}
assert(bmiForAgeZ(16, 60, "male") === null && bmiForAgeZ(16, 229, "female") === null, "The WHO table covers 61–228 months");

// Categories for a girl of exactly 120 months on the check date (SD lines above: −3 12.378, −2 13.47, +1 19.032, +2 22.57).
const girlDob = "2016-11-01";
const girlBmi = (kg: number) => bmiReading(140, kg, girlDob, "female", today);
assert(girlBmi(32.34)?.category === "Normal" && girlBmi(32.34)?.bmi === 16.5, "BMI 16.5 at 10 years is normal for a girl");
assert(girlBmi(40.18)?.category === "Overweight", "BMI 20.5 at 10 years is overweight (> +1 SD)");
assert(girlBmi(47.04)?.category === "Obesity", "BMI 24.0 at 10 years is obesity (> +2 SD)");
assert(girlBmi(25.48)?.category === "Thinness", "BMI 13.0 at 10 years is thinness (< −2 SD)");
assert(girlBmi(23.52)?.category === "Severe thinness", "BMI 12.0 at 10 years is severe thinness (< −3 SD)");
const child = bmiReading(140, 32, "2015-04-12", "female", today);
assert(child?.bmi === 16.3 && child.z != null && child.basis.startsWith("WHO 2007 BMI-for-age, z "), "Children get a WHO z-score");
assert(
  translate("hi", "WHO 2007 BMI-for-age, z +1.4") === "WHO 2007 आयु के अनुसार BMI, z +1.4",
  "The WHO basis line is translated with its value",
);
assert(bmiReading(110, 19, "2022-01-01", "male", today)?.category === "Under 5: use WHO growth standards", "Under 5 is out of range");

// ---------- sample data, consent and storage ----------
const sample = loadSample(emptyDb(), "Coach");
const sit = attemptsFor(sample, "asm_ananya_sit");
assert(pickBest(sit, true)?.value === 29 && sit.length === 3, "Best sit and reach is 29, skipping the foul");
assert(pickBest(attemptsFor(sample, "asm_kavya_jump"), true)?.value === 191, "Best broad jump is 191");
assert(canCapture(consentFor(sample, "ath_ananya")), "Ananya consent allows capture");
assert(!canCapture(consentFor(sample, "ath_rohan")), "Rohan has no consent");
assert(sample.media.every((item) => item.cloudPath === null && item.uploadedAt === null), "No media uploaded");
assert(sample.assessments.every((item) => item.syncStatus === "queued"), "Results stay queued");
assert(!canCapture(consentFor(revokeConsent(sample, "ath_ananya", "Coach"), "ath_ananya")), "Revoke blocks capture");

const partial = grantConsent(emptyDb(), {
  id: "c1",
  athleteId: "missing",
  grantedBy: "Guardian",
  scopes: { capture: true, storage: false, analysis: true, sharing: false },
  actor: "Coach",
});
assert(partial.consents.length === 0, "Partial consent is refused");

let capped = createAthlete(emptyDb(), {
  id: "ath_cap",
  name: "Cap Test",
  dob: "2014-01-01",
  sex: "male",
  organisation: "School",
  guardianName: "Parent",
  actor: "Coach",
});
const attempt = (id: string, assessmentId: string | null, value: number) => ({
  id,
  assessmentId,
  newAssessmentId: "asm_cap",
  athleteId: "ath_cap",
  assessorName: "Coach",
  testCode: "sit-ups" as const,
  variantLabel: "45 second window",
  deviceInfo: "test",
  value,
  confidence: 80,
  validity: "valid" as const,
  method: "ai" as const,
  invalidReason: null,
  feedback: null,
  durationMs: 45000,
  modelVersion: "situp-test",
  media: [{ id: `med_${id}`, kind: "clip" as const, localRef: `idb:clip/med_${id}`, mime: "video/mp4", bytes: 1000 }],
});
capped = saveAttempt(capped, attempt("one", null, 20));
capped = saveAttempt(capped, attempt("two", "asm_cap", 22));
assert(attemptsFor(capped, "asm_cap").length === 1, "Sit-ups keep a single trial");
assert(capped.media.length === 1 && capped.media[0].cloudPath === null, "The refused attempt stores no media; media stays local");
const pruned = removeMedia(capped, [capped.media[0].id], "Coach");
assert(pruned.media.length === 0 && pruned.attempts.length === 1, "Deleting videos keeps the results");
assert(athleteSummary(capped, "ath_cap") === "Sit-ups · 20 reps", "Summary shows the best valid result");

const sprintBest = pickBest(
  [
    { ...sit[0], id: "a", value: 5.4, validity: "valid" as const },
    { ...sit[0], id: "b", value: 5.1, validity: "valid" as const },
    { ...sit[0], id: "c", value: 4.8, validity: "invalid" as const },
  ],
  false,
);
assert(sprintBest?.value === 5.1, "Sprint keeps the fastest valid time");

// ---------- device classes ----------
const lowPhone = classifyDevice({ cores: 4, memoryGb: 2, ua: "iPhone OS 14_0" });
assert(lowPhone.tier === "low" && lowPhone.camera.width === 640 && lowPhone.preferCpu, "Baseline phones use low-power mode");
assert(poseBudget(lowPhone).intervalMs === Math.round(1000 / 12), "Low tier targets about 12 pose samples per second");
assert(classifyDevice({ cores: 6, memoryGb: 4, ua: "Android 10" }).tier === "mid", "Mid phones stay balanced");
{
  // Safari reports 2–4 cores and no memory on every iPhone: that must not push it onto the CPU path.
  const iphone = classifyDevice({ cores: 4, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X)" });
  assert(iphone.tier !== "low" && !iphone.preferCpu, "iPhones on iOS 15+ use the GPU whatever Safari reports for cores");
}
assert(classifyDevice({ cores: 8, memoryGb: 8, ua: "Android 14" }).camera.width === 1280, "Strong phones keep 720p");
const constraints = cameraConstraints(lowPhone);
// Facing only: width/height caps made some WebViews pick cropped modes like 960×443. Sharper
// modes are asked for after the camera opens (raiseResolution), and only by the tests that need them.
assert(
  typeof constraints.video === "object" && constraints.video !== null && !("width" in constraints.video) && !("height" in constraints.video),
  "The camera opens with the facing direction only, no size caps",
);
assert(motionThreshold(50) === 0.03 && motionThreshold(120) > 0.03, "Motion gate widens at slow cadence");
const healthy = summarizePosePerf(
  Array.from({ length: 12 }, (_, index) => ({ at: 2000 + index * 80, durationMs: 40, processed: true })),
  3000,
  8,
);
assert(!healthy.tooSlow && healthy.fps >= 8, "A steady 12-ish pose rate is accepted");

// ---------- report card: current result, standing, bands ----------
let serial = 0;
function withAthlete(db: DB, id: string, sex: Sex, dob: string, parents?: [number, number]): DB {
  const athlete: Athlete = {
    id,
    externalId: id,
    name: id,
    dob,
    sex,
    organisation: "School",
    guardianName: "Guardian",
    motherHeightCm: parents ? parents[0] : null,
    fatherHeightCm: parents ? parents[1] : null,
    motherHeightSource: parents ? "measured" : null,
    fatherHeightSource: parents ? "measured" : null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  return { ...db, athletes: [...db.athletes, athlete] };
}
function withResult(
  db: DB,
  athleteId: string,
  testCode: TestCode,
  values: Array<[number, Validity]>,
  at: string,
  method: Method = "ai",
): DB {
  serial += 1;
  const assessment: Assessment = {
    id: `asm_${serial}`,
    athleteId,
    assessorName: "Coach",
    testCode,
    variantLabel: "",
    deviceInfo: "test",
    capturedAt: at,
    syncStatus: "queued",
    conflict: false,
  };
  const attempts: Attempt[] = values.map(([value, validity], index) => ({
    id: `att_${serial}_${index}`,
    assessmentId: assessment.id,
    index: index + 1,
    value,
    unit: "",
    confidence: 80,
    validity,
    method,
    invalidReason: null,
    feedback: null,
    durationMs: 1000,
    modelVersion: "test",
    createdAt: at,
  }));
  return { ...db, assessments: [...db.assessments, assessment], attempts: [...db.attempts, ...attempts] };
}

assert(percentileRank(10, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], true) === 95, "Top of ten is the 95th percentile (mid-rank)");
assert(percentileRank(1, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], false) === 95, "Fastest of ten ranks top for timed tests");
assert(percentileRank(5, [5, 5, 5, 5], true) === 50, "All tied sits at the middle");
assert(bandFor(85) === "High potential" && bandFor(84) === "Promising", "85 starts High potential");
assert(bandFor(50) === "Promising" && bandFor(49) === "Emerging", "50 starts Promising");

const at = "2026-10-01T09:00:00.000Z";
let cohort = emptyDb();
for (let i = 0; i < 9; i++) {
  cohort = withAthlete(cohort, `boy${i}`, "male", "2014-03-01");
  cohort = withResult(cohort, `boy${i}`, "broad-jump", [[150 + i * 10, "valid"]], at);
}
cohort = withAthlete(cohort, "girl", "female", "2014-03-01");
cohort = withResult(cohort, "girl", "broad-jump", [[300, "valid"]], at);
cohort = withAthlete(cohort, "demo", "male", "2014-03-01");
cohort = withResult(cohort, "demo", "broad-jump", [[100, "valid"]], at, "demo");
let index = resultIndex(cohort);
const top = cohort.athletes.find((item) => item.id === "boy8") as Athlete;
const small = standingFor(cohort, index, top, "broad-jump");
assert(small?.percentile === null && small.n === 9, "Nine boys is too few to rank; girls and demo data do not count");
cohort = withAthlete(cohort, "older", "male", "2013-02-01");
cohort = withResult(cohort, "older", "broad-jump", [[160, "valid"]], at);
index = resultIndex(cohort);
const widened = standingFor(cohort, index, top, "broad-jump");
assert(widened?.basis === "age±1" && widened.n === 10, "A small group widens to one year either side");
assert(widened?.percentile === 95 && widened.band === "High potential", "The longest jump of ten is High potential");
assert(standingFor(cohort, index, cohort.athletes.find((item) => item.id === "demo") as Athlete, "broad-jump") === null, "Demo results are not ranked");

let history = withAthlete(emptyDb(), "h", "female", "2012-05-05", [155, 170]);
history = withResult(history, "h", "broad-jump", [[200, "valid"]], "2026-09-01T09:00:00.000Z");
history = withResult(history, "h", "broad-jump", [[175, "valid"], [180, "valid"]], "2026-10-01T09:00:00.000Z");
history = withResult(history, "h", "broad-jump", [[230, "invalid"]], "2026-10-02T09:00:00.000Z");
history = withResult(history, "h", "height", [[150, "valid"]], at);
const current = resultIndex(history).get("h");
assert(current?.get("broad-jump")?.value === 180, "The card shows the best of the latest session with a valid result");
assert(current?.get("broad-jump")?.age === 14, "Age is taken on the day of the result");
assert(nextTest(resultIndex(history), "h") === "weight", "Next test follows the handbook order");
const girl = history.athletes[0];
assert(midParentalHeight(girl)?.cm === 156 && midParentalHeight({ ...girl, sex: "male" })?.cm === 169, "Mid-parental height: mean ∓ 6.5 cm");
assert(midParentalHeight({ ...girl, fatherHeightCm: null }) === null, "Mid-parental height needs both parents");
assert(formatResult(192.5, P("endurance")) === "3:12.5", "The 800 m reads m:ss with no unit");
assert(formatResult(191, P("broad-jump")) === `${formatMeasurement(191, P("broad-jump"))} cm`, "Other results carry their unit");

// ---------- translation ----------
assert(translate("en", "Landed 4.94 m") === "Landed 4.94 m", "English passes through");
assert(translate("hi", "Start") === "शुरू करें", "Direct Hindi lookup");
assert(translate("hi", "Reading {n} of {total}", { n: 3, total: 20 }) === "रीडिंग 3 / 20", "Hindi template with params");
assert(translate("hi", "Landed 4.94 m") === "लैंडिंग 4.94 मी", "A run-time string matches its template");
assert(translate("hi", "Touch 2 at the far line") === "दूर वाली रेखा पर स्पर्श 2", "Nested values are translated too");
assert(translate("hi", "Quality: high") === "गुणवत्ता: उच्च", "Quality labels translate");
assert(
  translate("hi", "5.33 s from the first movement to the chest at the finish line, ±0.01 s at 60 fps. Timed at 30 frames a second.") ===
    "पहली हरकत से फ़िनिश रेखा पर छाती तक 5.33 सेकंड, 60 fps पर ±0.01 सेकंड। 30 फ़्रेम प्रति सेकंड पर समय लिया गया।",
  "A composed result line is translated sentence by sentence",
);
assert(translate("hi", "Something new") === "Something new", "An unknown string falls back to English");
assert(translate("hi", "12 correct sit-ups in 45 s, 2 not counted.") === "45 सेकंड में 12 सही सिट-अप, 2 नहीं गिने गए।", "Sit-up result line");
assert(translate("hi", "Next test: {name}", { name: "वज़न" }) === "अगला टेस्ट: वज़न", "Next-test button");
assert(translate("hi", "Percentile {p}", { p: 72 }) === "पर्सेंटाइल 72", "Percentile label");
assert(
  translate("hi", "Local assessment data could not be read. Existing data was not overwritten. Stored assessment data uses an unsupported version.") ===
    "लोकल आकलन डेटा पढ़ा नहीं जा सका। मौजूदा डेटा पर कुछ नहीं लिखा गया। सहेजा गया आकलन डेटा असमर्थित संस्करण का है।",
  "A storage error with its cause is translated sentence by sentence",
);

console.log("domain checks passed");
