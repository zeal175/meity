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
  bodyMassIndex,
  formatMeasurement,
  formatResult,
  getProtocol,
  isMinor,
  parseMeasurement,
  parseReachPair,
  pickBest,
  resolveVariant,
  scoringLabel,
} from "../lib/domain";
import { translate } from "../lib/i18n";
import { bandFor, midParentalHeight, nextTest, percentileRank, resultIndex, standingFor } from "../lib/norms";
import { loadSample } from "../lib/sample";
import { athleteSummary, attemptsFor, canCapture, consentFor } from "../lib/select";
import { DELEGATE_KEY, DelegateProbe, forgetDelegate, median, PROBE, recallDelegate, rememberDelegate, type KeyValueStore } from "../lib/vision/speed";
import {
  GPU_REQUESTS,
  GPU_TRIES,
  NATIVE_DELEGATE_KEY,
  NativeDelegateChooser,
  recallNativeDelegate,
  resetNativeDelegateRun,
  type DelegateSwitch,
  type DelegateSwitcher,
} from "../lib/vision/nativeDelegate";
import { raiseResolution } from "../lib/vision/frames";
import type { PoseEngine } from "../lib/vision/runtime";
import { FAILS_TO_REPLACE, LiveEngine, type EngineSource } from "../components/capture/liveEngine";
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
{
  const pair = parseReachPair("182", "225.4");
  assert("value" in pair && pair.value === 43 && pair.standingCm === 182 && pair.jumpCm === 225.4, "Vertical jump by hand is jump reach minus standing reach");
  assert("error" in parseReachPair("182", ""), "Vertical jump by hand needs both reaches");
  assert("error" in parseReachPair("225", "182"), "A jump reach below the standing reach is refused");
  assert("error" in parseReachPair("100", "300"), "A 2 m jump is refused");
}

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

// ---------- delegate timing (GPU or CPU, whichever is faster on the phone) ----------
{
  type Step = ReturnType<DelegateProbe["record"]>;
  /** Feeds `n` detections that each took `ms` and found `people`; returns the last step. */
  const feed = (probe: DelegateProbe, delegate: "GPU" | "CPU", ms: number, n: number, people = 1): Step => {
    let step: Step = { kind: "measure" };
    for (let i = 0; i < n && step.kind === "measure"; i++) step = probe.record(delegate, ms, people);
    return step;
  };
  const perDelegate = PROBE.skip + PROBE.samples;

  const fast = new DelegateProbe("GPU");
  const fastStep = feed(fast, "GPU", 14, perDelegate);
  assert(fastStep.kind === "done" && fastStep.delegate === "GPU" && fastStep.remember, "A fast GPU is kept without loading the CPU model");

  const slowGpu = new DelegateProbe("GPU");
  const trial = feed(slowGpu, "GPU", 48, perDelegate);
  assert(trial.kind === "switch" && trial.to === "CPU", "A slow GPU makes the phone try the CPU");
  assert(feed(slowGpu, "GPU", 5, 30).kind === "measure", "Frames from the engine being replaced are not counted");
  const cpuWins = feed(slowGpu, "CPU", 30, perDelegate);
  assert(cpuWins.kind === "done" && cpuWins.delegate === "CPU" && cpuWins.remember, "A clearly faster CPU replaces the GPU");
  assert(cpuWins.kind === "done" && cpuWins.ms.GPU === 48 && cpuWins.ms.CPU === 30, "Both timings are kept with the answer");

  const close = new DelegateProbe("GPU");
  feed(close, "GPU", 40, perDelegate);
  const tie = feed(close, "CPU", 37, perDelegate);
  assert(tie.kind === "done" && tie.delegate === "GPU", "A CPU less than 15% faster is a tie and the GPU stays");

  const lowFirst = new DelegateProbe("CPU");
  const tryGpu = feed(lowFirst, "CPU", 70, perDelegate);
  assert(tryGpu.kind === "switch" && tryGpu.to === "GPU", "A slow CPU guess (low-end class) still tries the GPU");
  const gpuWins = feed(lowFirst, "GPU", 35, perDelegate);
  assert(gpuWins.kind === "done" && gpuWins.delegate === "GPU", "A budget phone with a usable GPU ends up on it");

  const noGpu = new DelegateProbe("CPU");
  feed(noGpu, "CPU", 70, perDelegate);
  const fallback = noGpu.unavailable("GPU");
  assert(fallback.kind === "done" && fallback.delegate === "CPU" && !fallback.remember, "No GPU on the phone: the CPU is used, and timed again next time");

  const empty = new DelegateProbe("GPU");
  const skipped = feed(empty, "GPU", 3, PROBE.skip + 40, 0);
  assert(skipped.kind === "measure", "Frames with nobody in view do not count as timings");
  const away = feed(empty, "GPU", 3, PROBE.maxFrames, 0);
  assert(away.kind === "switch" && away.to === "CPU", "After a long wait with nobody in view, the other delegate is tried");
  const cpuSeen = feed(empty, "CPU", 40, perDelegate);
  assert(cpuSeen.kind === "switch" && cpuSeen.to === "GPU", "Once somebody is in view, the first delegate is timed again");
  const retimed = feed(empty, "GPU", 20, perDelegate);
  assert(retimed.kind === "done" && retimed.delegate === "GPU" && retimed.remember, "The retimed delegate is compared fairly");

  // The native path starts on the CPU and keeps it on a tie: its GPU costs memory.
  const nativeClose = new DelegateProbe("CPU", "CPU");
  feed(nativeClose, "CPU", 100, perDelegate);
  const nativeTie = feed(nativeClose, "GPU", 90, perDelegate);
  assert(nativeTie.kind === "done" && nativeTie.delegate === "CPU", "Native: a GPU less than 15% faster is a tie and the CPU stays");
  const nativeSlow = new DelegateProbe("CPU", "CPU");
  feed(nativeSlow, "CPU", 150, perDelegate);
  const nativeGpu = feed(nativeSlow, "GPU", 45, perDelegate);
  assert(nativeGpu.kind === "done" && nativeGpu.delegate === "GPU" && nativeGpu.remember, "Native: a clearly faster GPU replaces the CPU");

  const store = new Map<string, string>();
  const kv = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
  const ua = "Mozilla/5.0 (Linux; Android 12; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36";
  assert(recallDelegate(ua, kv) === null, "Nothing is remembered before the first timing");
  rememberDelegate(ua, "CPU", { GPU: 48, CPU: 30 }, kv);
  assert(recallDelegate(ua, kv) === "CPU", "The answer is remembered on the phone");
  assert(recallDelegate(ua.replace("131.0", "132.0"), kv) === null, "A WebView update times the phone again");
  store.set(DELEGATE_KEY, "{not json");
  assert(recallDelegate(ua, kv) === null, "A damaged record is ignored");
  forgetDelegate(kv);
  assert(store.size === 0 && median([3, 1, 2]) === 2 && median([4, 1, 3, 2]) === 2.5, "Forgetting and medians");
}

// ---------- live engine swaps (stand-in engines) ----------
const liveEngineChecks = (async () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const world = (broken: Array<"GPU" | "CPU"> = []) => {
    const closed: string[] = [];
    const kv = new Map<string, string>();
    const engine = (delegate: "GPU" | "CPU"): PoseEngine => ({
      model: "lite",
      mode: "VIDEO",
      delegate,
      detect: () => ({ poses: [], masks: [], inferenceMs: 0 }),
      close: () => void closed.push(delegate),
    });
    const source: EngineSource = {
      get: (options) => {
        assert(options.strict && options.delegate, "Live engines are made for one delegate only");
        return broken.includes(options.delegate!) ? Promise.reject(new Error("no GL")) : Promise.resolve(engine(options.delegate!));
      },
      release: (e) => e.close(),
      store: { getItem: (k) => kv.get(k) ?? null, setItem: (k, v) => void kv.set(k, v), removeItem: (k) => void kv.delete(k) },
    };
    const seen = { engines: [] as string[], decided: [] as string[], failed: 0 };
    const hooks = {
      onEngine: (e: PoseEngine) => void seen.engines.push(e.delegate),
      onDecided: (d: string) => void seen.decided.push(d),
      onFailed: () => void (seen.failed += 1),
    };
    return { closed, kv, source, seen, hooks };
  };
  const options = () => ({ model: "lite" as const, mode: "VIDEO" as const, numPoses: 1 });
  const n = PROBE.skip + PROBE.samples;

  {
    const w = world();
    const live = new LiveEngine(options, "GPU", w.hooks, { ua: "phone", source: w.source });
    await live.start();
    for (let i = 0; i < n; i++) live.report(48, 1, false);
    await settle();
    live.report(48, 1, true);
    assert(live.engine?.delegate === "GPU", "The faster-looking engine is not swapped in during an attempt");
    live.report(48, 1, false);
    assert(live.engine?.delegate === "CPU" && live.timing, "Between attempts the other delegate is swapped in and timed");
    for (let i = 0; i < n; i++) live.report(30, 1, false);
    assert(!live.timing && w.seen.decided.join() === "CPU", "The faster CPU is chosen and the other engines are told");
    assert(w.closed.join() === "GPU", "The slower engine is freed");
    assert(recallDelegate("phone", w.source.store) === "CPU", "The answer is remembered for this phone");
  }
  {
    const w = world();
    rememberDelegate("phone", "GPU", { GPU: 12 }, w.source.store);
    const live = new LiveEngine(options, "CPU", w.hooks, { ua: "phone", source: w.source });
    await live.start();
    assert(live.engine?.delegate === "GPU" && !live.timing, "A remembered answer is used without timing again");
    for (let i = 0; i < FAILS_TO_REPLACE; i++) live.failed();
    assert(live.engine === null && w.closed.join() === "GPU", "An engine that keeps throwing is dropped");
    await settle();
    assert(live.engine?.delegate === "CPU" && w.seen.decided.join() === "CPU", "The other delegate takes over at once, even mid-attempt");
  }
  {
    const w = world(["GPU"]);
    const live = new LiveEngine(options, "GPU", w.hooks, { ua: "phone", source: w.source });
    await live.start();
    assert(live.engine?.delegate === "CPU" && live.timing, "No GPU: the CPU engine starts, and the phone is still timed");
    for (let i = 0; i < n; i++) live.report(70, 1, false);
    await settle();
    assert(live.engine?.delegate === "CPU" && !live.timing && w.seen.decided.join() === "CPU", "Trying a GPU that does not load ends on the CPU");
    assert(recallDelegate("phone", w.source.store) === null, "That answer is not remembered (it rests on one delegate)");
  }
  {
    const w = world(["GPU", "CPU"]);
    const live = new LiveEngine(options, "GPU", w.hooks, { ua: "phone", source: w.source });
    let threw = false;
    await live.start().catch(() => (threw = true));
    assert(threw && live.engine === null, "With neither delegate the start fails, so the screen says the model did not load");
  }
  {
    const w = world();
    const live = new LiveEngine(options, "GPU", w.hooks, { ua: "phone", source: w.source });
    await live.start();
    for (let i = 0; i < n; i++) live.report(48, 1, false);
    await settle();
    live.report(48, 1, false);
    live.close();
    assert(w.closed.join() === "GPU", "Leaving mid-timing frees the spare engine and keeps the one in use");
  }
})();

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

// ---------- sharper camera mode (stand-in camera tracks) ----------
// Each stand-in gives, for a request, the size a real phone gave: Chrome on Android (SM-A176W, in
// portrait) swaps a request to the camera's own landscape modes, then reports the turned size.
const cameraChecks = (async () => {
  type Size = { width: number; height: number };
  const track = (start: Size, answer: (asked: Size) => Size) => {
    let settings = { ...start };
    const asked: Size[] = [];
    const t = {
      getSettings: () => ({ ...settings }),
      applyConstraints: (c: { width: { ideal: number }; height: { ideal: number } }) => {
        const size = { width: c.width.ideal, height: c.height.ideal };
        asked.push(size);
        settings = answer(size);
        return Promise.resolve();
      },
    };
    return { stream: { getVideoTracks: () => [t] } as unknown as MediaStream, asked, settings: () => settings };
  };
  const androidPortrait = (asked: Size): Size => ({ width: asked.height, height: asked.width });
  {
    const cam = track({ width: 480, height: 640 }, androidPortrait);
    const got = await raiseResolution(cam.stream, 1280);
    assert(
      got?.width === 960 && got.height === 1280 && cam.asked.length === 2,
      "Android in portrait: a 1280×960 band is refused and the swapped request gives the whole upright picture at 960×1280",
    );
  }
  {
    const cam = track({ width: 640, height: 480 }, (asked) => asked);
    const got = await raiseResolution(cam.stream, 1280);
    assert(got?.width === 1280 && got.height === 960 && cam.asked.length === 1, "A camera that gives what is asked keeps the first answer");
  }
  {
    const cam = track({ width: 480, height: 640 }, () => ({ width: 960, height: 443 }));
    const got = await raiseResolution(cam.stream, 1280);
    assert(got === null && cam.asked.length === 4, "Odd modes are refused both ways round, and the old size is asked for again");
  }
  {
    // Refused both ways; the old size asked for as reported comes back as a band, so it is asked for swapped.
    let n = 0;
    const cam = track({ width: 480, height: 640 }, (asked) => (++n <= 2 ? { width: 1088, height: 1088 } : androidPortrait(asked)));
    const got = await raiseResolution(cam.stream, 1280);
    const end = cam.settings();
    assert(got === null && end.width === 480 && end.height === 640, "Undoing ends on the old upright size, not a 640×480 band");
  }
  {
    const cam = track({ width: 960, height: 1280 }, androidPortrait);
    assert((await raiseResolution(cam.stream, 1280)) === null && cam.asked.length === 0, "A camera already this sharp is left alone");
  }
})();

// ---------- native delegate per phone (a stand-in plugin) ----------
const nativeDelegateChecks = (async () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const per = PROBE.skip + PROBE.samples;
  type D = "CPU" | "GPU";
  /** The plugin's end: setDelegate calls wait until answered, oldest first; ok moves the model. */
  const fakePhone = () => {
    const kv = new Map<string, string>();
    const store: KeyValueStore = {
      getItem: (k) => kv.get(k) ?? null,
      setItem: (k, v) => void kv.set(k, v),
      removeItem: (k) => void kv.delete(k),
    };
    const calls: string[] = [];
    const queue: Array<{ to: D; resolve: (answer: DelegateSwitch) => void }> = [];
    let running: D = "CPU";
    const switcher: DelegateSwitcher = {
      setDelegate: (to, checkFrames) => {
        calls.push(`${to}${checkFrames ? "+frames" : ""}`);
        return new Promise((resolve) => queue.push({ to, resolve }));
      },
    };
    const reply = (extra: Partial<DelegateSwitch> = {}) => {
      const call = queue.shift();
      if (!call) throw new Error("No setDelegate call to answer");
      const ok = extra.ok ?? true;
      if (ok) running = call.to;
      call.resolve({ delegate: running, ok, ...extra });
    };
    return { store, calls, queue, switcher, reply, running: () => running };
  };
  type Phone = ReturnType<typeof fakePhone>;
  /** `n` frames on whatever the stand-in runs, each `ms` long with `people` in view. */
  const frames = (chooser: NativeDelegateChooser, phone: Phone, ms: number, n: number, people = 1, busy = false) => {
    for (let i = 0; i < n; i++) chooser.report(phone.running(), ms, people, busy);
  };
  const quiet = { later: () => undefined };

  {
    const p = fakePhone();
    const decided: string[] = [];
    const c = new NativeDelegateChooser(p.switcher, "build-1", { onDecided: (d) => void decided.push(d) }, { store: p.store, ...quiet });
    assert(c.first === "CPU" && c.timing, "Native: a phone not timed yet opens on the CPU and is timed");
    frames(c, p, 150, per);
    assert(p.calls.join() === "GPU+frames", "Native: a slow CPU has the GPU model built and checked");
    assert(recallNativeDelegate("build-1", p.store)?.gpuTries === 1, "Native: the GPU try is counted before it starts");
    frames(c, p, 150, 10);
    assert(p.calls.length === 1, "Native: CPU frames while the GPU builds neither count nor ask again");
    p.reply({ gapPx: 0.8, noisePx: 1.5, frames: 3, passed: 3 });
    await settle();
    frames(c, p, 45, per);
    assert(decided.join() === "GPU", "Native: a GPU that agreed with the CPU and is clearly faster is kept");
    const saved = recallNativeDelegate("build-1", p.store);
    assert(
      saved?.delegate === "GPU" && saved.ms?.CPU === 150 && saved.ms?.GPU === 45 && saved.check?.gapPx === 0.8 && !saved.gpuTries,
      "Native: the answer, both timings and the check are remembered, and the try uncounted",
    );
    assert(p.calls.join() === "GPU+frames,GPU", "Native: once decided, frames stop being kept for a check");
    p.reply();
    await settle();
    c.close();
    const next = new NativeDelegateChooser(p.switcher, "build-1", {}, { store: p.store });
    assert(next.first === "GPU" && !next.timing, "Native: the next screen opens on the remembered GPU without timing");
    assert(new NativeDelegateChooser(p.switcher, "build-2", {}, { store: p.store, ...quiet }).timing, "Native: a system or app update times the phone again");
  }
  {
    const p = fakePhone();
    const c = new NativeDelegateChooser(p.switcher, "a36", {}, { store: p.store, ...quiet });
    frames(c, p, 80, per);
    p.reply();
    await settle();
    frames(c, p, 72, per);
    assert(recallNativeDelegate("a36", p.store)?.delegate === "CPU", "Native: a GPU less than 15% faster loses to the CPU");
    assert(p.calls.join() === "GPU+frames,CPU", "Native: the model goes back to the CPU, which frees the GPU");
    p.reply();
    await settle();
    assert(p.running() === "CPU", "Native: the CPU runs after the GPU lost");
  }
  {
    const p = fakePhone();
    const c = new NativeDelegateChooser(p.switcher, "fast", {}, { store: p.store, ...quiet });
    frames(c, p, 20, per);
    assert(p.calls.join() === "CPU" && recallNativeDelegate("fast", p.store)?.delegate === "CPU", "Native: a fast CPU is kept without building a GPU model");
  }
  {
    const p = fakePhone();
    const said: string[] = [];
    const c = new NativeDelegateChooser(p.switcher, "mali", { onDecided: (d, why) => void said.push(`${d} ${why}`) }, { store: p.store, ...quiet });
    frames(c, p, 150, per);
    p.reply({ ok: false, reason: "MISMATCH", message: "GPU landmarks differ", gapPx: 14, noisePx: 1.2, frames: 3, passed: 0 });
    await settle();
    const saved = recallNativeDelegate("mali", p.store);
    assert(saved?.delegate === "CPU" && saved.check?.gapPx === 14 && /differ/.test(saved.why ?? ""), "Native: a GPU whose landmarks differ is not used on this phone");
    assert(said.join() === "CPU GPU landmarks differ" && p.calls.join() === "GPU+frames,CPU", "Native: the CPU stays, and the reason is told");
  }
  {
    const p = fakePhone();
    const c = new NativeDelegateChooser(p.switcher, "small", {}, { store: p.store, ...quiet });
    frames(c, p, 150, per);
    p.reply({ ok: false, reason: "MEMORY" });
    await settle();
    const saved = recallNativeDelegate("small", p.store);
    assert(!saved?.delegate && !saved?.gpuTries, "Native: no memory for the GPU leaves the CPU, nothing remembered, the try uncounted");
    assert(!new NativeDelegateChooser(p.switcher, "small", {}, { store: p.store }).timing, "Native: the GPU is not built again until the app restarts");
    resetNativeDelegateRun();
  }
  {
    const p = fakePhone();
    const c = new NativeDelegateChooser(p.switcher, "busy", {}, { store: p.store, ...quiet });
    frames(c, p, 150, per);
    frames(c, p, 150, 3, 1, true);
    assert(p.calls.join() === "GPU+frames,CPU+frames", "Native: an attempt calls off a GPU model still being built");
    p.reply({ ok: false, reason: "CANCELLED" });
    p.reply();
    await settle();
    assert(recallNativeDelegate("busy", p.store)?.gpuTries === 0, "Native: a try called off is not counted");
    frames(c, p, 150, 1);
    assert(p.calls.join() === "GPU+frames,CPU+frames,GPU+frames", "Native: the GPU is asked for again between attempts");
    for (let i = 1; i < GPU_REQUESTS; i++) {
      frames(c, p, 150, 1, 1, true);
      p.reply({ ok: false, reason: "CANCELLED" });
      p.reply();
      await settle();
      frames(c, p, 150, 1);
    }
    assert(!c.timing && p.running() === "CPU", "Native: tries called off again and again leave the CPU for this screen");
  }
  {
    const p = fakePhone();
    for (let i = 0; i < GPU_TRIES; i++) {
      const c = new NativeDelegateChooser(p.switcher, "crashy", {}, { store: p.store, ...quiet });
      frames(c, p, 150, per);
      // The app goes down while the GPU model is built: no answer, no close.
      p.queue.splice(0);
    }
    const after = new NativeDelegateChooser(p.switcher, "crashy", {}, { store: p.store });
    assert(after.first === "CPU" && !after.timing && recallNativeDelegate("crashy", p.store)?.delegate === "CPU", "Native: a GPU that took the app down twice is not tried again");
  }
  {
    let t = 0;
    const p = fakePhone();
    const c = new NativeDelegateChooser(p.switcher, "closer", {}, { store: p.store, now: () => t, ...quiet });
    frames(c, p, 150, per);
    t += 500;
    c.close();
    p.queue.splice(0);
    assert(recallNativeDelegate("closer", p.store)?.gpuTries === 0, "Native: closing the screen while frames come does not count the try");
    const d = new NativeDelegateChooser(p.switcher, "closer", {}, { store: p.store, now: () => t, ...quiet });
    frames(d, p, 150, per);
    p.reply();
    await settle();
    frames(d, p, 45, 3);
    t += 5000;
    d.close();
    assert(recallNativeDelegate("closer", p.store)?.gpuTries === 1, "Native: a GPU after which the frames stopped counts as a failed try");
  }
  {
    const timers: Array<() => void> = [];
    const p = fakePhone();
    const c = new NativeDelegateChooser(p.switcher, "slow-build", {}, { store: p.store, later: (run) => void timers.push(run) });
    frames(c, p, 150, per);
    for (const run of timers) run();
    assert(recallNativeDelegate("slow-build", p.store)?.delegate === "CPU", "Native: a GPU that takes too long to build and check is given up");
    assert(p.calls.join() === "GPU+frames,CPU", "Native: the CPU call replaces a late GPU model in the plugin");
  }
  {
    const p = fakePhone();
    const c = new NativeDelegateChooser(p.switcher, "empty", {}, { store: p.store, ...quiet });
    frames(c, p, 150, PROBE.skip + PROBE.maxFrames, 0);
    assert(p.calls.join() === "GPU+frames", "Native: after a long wait with nobody in view, the GPU is asked for");
    p.reply({ ok: false, reason: "NOBODY" });
    await settle();
    assert(c.timing && !recallNativeDelegate("empty", p.store)?.gpuTries, "Native: with nobody to check it with, the CPU is timed again");
    frames(c, p, 150, per);
    assert(p.calls.join() === "GPU+frames,GPU+frames", "Native: once somebody is in view, the GPU is tried");
  }
  {
    const p = fakePhone();
    p.store.setItem(NATIVE_DELEGATE_KEY, JSON.stringify({ id: "gone", delegate: "GPU", at: "" }));
    const c = new NativeDelegateChooser(p.switcher, "gone", {}, { store: p.store });
    assert(c.first === "GPU" && !c.timing, "Native: a remembered GPU opens the camera");
    c.loadFailed("no GL");
    assert(recallNativeDelegate("gone", p.store)?.delegate === "CPU", "Native: a remembered GPU that no longer loads leaves the CPU, remembered");
    p.store.setItem(NATIVE_DELEGATE_KEY, "{oops");
    assert(recallNativeDelegate("gone", p.store) === null, "Native: a damaged record is ignored");
  }
})();

Promise.all([liveEngineChecks, cameraChecks, nativeDelegateChecks]).then(
  () => console.log("domain checks passed"),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
