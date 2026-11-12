import type { AgeGroup, Attempt, DB, HeightCalibration, Method, Protocol, Sex, TestCode } from "./types";

/** Below this capture-quality score the review asks for a retake. */
export const CONFIDENCE_THRESHOLD = 60;
export const HEIGHT_CALIBRATION_STORAGE_KEY = "athletevision.height_calibration";

export function isValidHeightCalibration(value: unknown): value is HeightCalibration {
  if (!value || typeof value !== "object") return false;
  const calibration = value as Partial<HeightCalibration>;
  return (
    typeof calibration.referenceHeightCm === "number" &&
    Number.isFinite(calibration.referenceHeightCm) &&
    calibration.referenceHeightCm >= 50 &&
    calibration.referenceHeightCm <= 250 &&
    typeof calibration.referencePixelHeight === "number" &&
    Number.isFinite(calibration.referencePixelHeight) &&
    calibration.referencePixelHeight > 50 &&
    typeof calibration.referenceImageWidth === "number" &&
    Number.isFinite(calibration.referenceImageWidth) &&
    calibration.referenceImageWidth > 0 &&
    typeof calibration.referenceImageHeight === "number" &&
    Number.isFinite(calibration.referenceImageHeight) &&
    calibration.referenceImageHeight > 0 &&
    typeof calibration.feetLineFrac === "number" &&
    Number.isFinite(calibration.feetLineFrac) &&
    calibration.feetLineFrac >= 0 &&
    calibration.feetLineFrac <= 1 &&
    typeof calibration.calibratedAt === "string" &&
    calibration.calibratedAt.length > 0
  );
}

export function getHeightCalibration(): HeightCalibration | null {
  if (typeof window === "undefined") {
    throw new Error("Height calibration can only be loaded in a browser.");
  }
  const raw = window.localStorage.getItem(HEIGHT_CALIBRATION_STORAGE_KEY);
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Saved height calibration is unreadable. Recalibrate before measuring.");
  }
  if (!isValidHeightCalibration(parsed)) {
    throw new Error("Saved height calibration is invalid. Recalibrate before measuring.");
  }
  return parsed;
}

export function saveHeightCalibration(calibration: HeightCalibration): void {
  if (typeof window === "undefined") {
    throw new Error("Height calibration can only be saved in a browser.");
  }
  if (!isValidHeightCalibration(calibration)) {
    throw new Error("The height calibration values are invalid.");
  }
  window.localStorage.setItem(HEIGHT_CALIBRATION_STORAGE_KEY, JSON.stringify(calibration));
}

/**
 * The ten SAI Talent Hunt (KHOJ) fitness tests. Wording, units, attempts and scoring follow the
 * SAI Technical Handbook – Talent Hunt KHOJ (October 2026). Where the earlier concept note
 * differed (sit-up window per age, endurance distance, ball weight by age), the handbook wins:
 * sit-ups 45 s and 800 m for every age, ball 2 kg male / 1 kg female.
 */
export const PROTOCOLS: Protocol[] = [
  {
    code: "height",
    name: "Height",
    measures: "Feet to vertex, barefoot",
    unit: "cm",
    precision: 1,
    min: 30,
    attempts: 1,
    higherIsBetter: true,
    phase: "mvp",
    capture: "ai",
    objective: "Measure the perpendicular distance from the feet to the vertex of the head.",
    equipment: ["Stadiometer, or a tape measure fixed to a wall", "For the camera: two tape marks on the wall at known heights"],
    procedure: [
      "Barefoot, the athlete stands straight against the wall with heels, buttocks and upper back touching it.",
      "Feet together, arms by the sides, palms facing the thighs, shoulders relaxed.",
      "The athlete stretches up without raising the heels and holds a full breath.",
      "The reading is taken at the vertex of the head, in centimetres.",
    ],
    valid: ["Heels, buttocks and upper back on the wall", "Heels down", "Head level, looking straight ahead"],
    invalid: ["Heels raised", "Not standing against the wall"],
    framing:
      "The phone stands level at about head height, 2–3 m from the wall. You tap the two wall marks once; the app then reads the top of the head against them over about 20 frames and reports the median.",
  },
  {
    code: "weight",
    name: "Weight",
    measures: "Body mass",
    unit: "kg",
    precision: 0,
    min: 10,
    attempts: 1,
    higherIsBetter: true,
    phase: "mvp",
    capture: "manual",
    objective: "Measure the mass of the athlete's body.",
    equipment: ["Standardised electronic weighing machine"],
    procedure: [
      "In minimal clothing and barefoot, the athlete stands still at the centre of the platform, arms by the sides.",
      "Record the display reading rounded to the nearest kilogram.",
    ],
    valid: ["Still, centred on the platform", "Reading rounded to the nearest kilogram"],
    invalid: [],
    framing: "No camera. Enter the scale reading. BMI is worked out from the latest height.",
  },
  {
    code: "sit-reach",
    name: "Sit and reach",
    measures: "Hamstring and lower-back flexibility",
    unit: "cm",
    precision: 0,
    min: 0,
    attempts: 3,
    higherIsBetter: true,
    phase: "mvp",
    capture: "ai",
    objective: "Measure the flexibility of the hamstring muscles and lower back.",
    equipment: ["Measuring tape 0–53 cm fixed flat to the floor", "Adhesive tape or a floor-safe marker"],
    procedure: [
      "Tape midway between the legs: the 23 cm mark on the heel line, 0 cm 23 cm behind the heels, readings increasing towards the feet.",
      "Shoes off, legs straight in a V with the heels about 30 cm apart, toes pointing up.",
      "One hand over the other or side by side, palms down, fingertips aligned.",
      "Bend slowly forward from the hips along the tape and hold the furthest point for 2 seconds. No bouncing.",
      "Three attempts without leaving the start. The highest reading counts. Do not add or subtract 23.",
    ],
    valid: ["Knees fully extended and flat", "Palms down, fingertips aligned", "Furthest point held for 2 seconds"],
    invalid: ["Knees bent", "Bouncing or jerky reach", "Furthest point not held for 2 seconds"],
    framing:
      "Side view from about 1 m up and 2 m away, landscape. You tap two tape readings once. The app reads the fingertips along the tape and keeps the furthest point held steady for 2 seconds with the knee straight.",
  },
  {
    code: "vertical-jump",
    name: "Standing vertical jump",
    measures: "Jump reach minus standing reach",
    unit: "cm",
    precision: 0,
    min: 0,
    attempts: 3,
    higherIsBetter: true,
    phase: "mvp",
    capture: "ai",
    objective: "Measure the upward explosiveness of the lower body.",
    equipment: ["Wall marked in centimetres up to 3.50 m", "Chalk powder and duster"],
    procedure: [
      "Standing side-on to the wall, the athlete stretches the dominant arm fully overhead and touches the scale with the middle fingertip, heels down. This is the standing reach.",
      "With chalked fingers, the athlete jumps from the spot, with no shuffle or approach steps, and touches the highest point they can.",
      "Score = jump reach minus standing reach. Three attempts; the best counts.",
    ],
    valid: ["Heels down for the standing reach", "Two-foot take-off from the spot", "Touch with the middle fingertip"],
    invalid: ["Heels raised for the standing reach", "Shuffle or approach step", "One-foot take-off"],
    framing:
      "Phone level, facing the wall from about 3 m, portrait. You tap two wall marks once. The app takes the standing reach while the arm is held up, then the highest fingertip in flight, and checks it against the flight time.",
  },
  {
    code: "broad-jump",
    name: "Standing broad jump",
    measures: "Take-off line to the back of the nearest heel",
    unit: "cm",
    precision: 0,
    min: 0,
    attempts: 3,
    higherIsBetter: true,
    phase: "mvp",
    capture: "ai",
    objective: "Measure the horizontal explosiveness of the lower body.",
    equipment: ["Take-off line", "Measuring tape along the landing area", "Sand pit or mat"],
    procedure: [
      "The athlete stands behind the line, feet slightly apart.",
      "Two-foot take-off and two-foot landing, with arm swing and knee bend, without falling backward.",
      "Measure from the take-off line to the nearest contact on landing, the back of the heels.",
      "Three attempts one after the other. All are recorded; the greatest distance counts.",
    ],
    valid: ["Feet behind the line at take-off", "Two-foot take-off and landing", "No fall backward"],
    invalid: ["Foot over the line", "One-foot take-off", "Fell backward on landing"],
    framing:
      "Side view, landscape, 3–4 m from the landing area. You tap the take-off line and two tape readings. The app measures to the nearer heel once the landing settles.",
  },
  {
    code: "medicine-ball",
    name: "Backward overhead medicine ball throw",
    measures: "Release point to the nearest break on the ground",
    unit: "m",
    precision: 2,
    min: 0,
    attempts: 3,
    higherIsBetter: true,
    phase: "mvp",
    capture: "ai",
    objective: "Measure dynamic back strength.",
    equipment: ["Medicine ball: 2 kg male, 1 kg female", "Steel measuring tape and marking powder", "Open throwing area"],
    procedure: [
      "Back to the throwing direction, heels at the line, ball held in both hands with arms extended.",
      "Bring the ball to chest height, swing it down between the legs bending the knees, then without a pause throw it back over the head.",
      "The athlete may fall backward over the line after the release.",
      "Measure from the point of release to the nearest break on the ground, in metres and centimetres. Three attempts; the best counts.",
    ],
    valid: ["Heels at the line before the throw", "Two-handed backward overhead release", "First landing visible"],
    invalid: ["Fault or interrupted throw", "Landing not seen"],
    framing:
      "Side view, landscape, wide enough for the line and the landing area. You tap the throw line and two tape readings. The app finds the release and the first ground contact; you confirm the landing frame.",
  },
  {
    code: "sprint-30",
    name: "30 m run",
    measures: "First movement to the torso at the finish line",
    unit: "s",
    precision: 2,
    min: 2,
    attempts: 2,
    higherIsBetter: false,
    phase: "mvp",
    capture: "ai",
    objective: "Measure the speed of the athlete.",
    equipment: ["30 m marked track with at least 60 m of clear, flat surface", "Cones"],
    procedure: [
      "After a warm-up, the athlete stands behind the start line.",
      "On “ready” and “go” the athlete runs through the finish line, 30 m away, as fast as possible. One runner at a time.",
      "Timing starts at the first movement and ends when the torso reaches the vertical plane of the finish line.",
      "Two trials. The faster time counts, to 0.01 s.",
    ],
    valid: ["One runner", "Still behind the line before the start", "Torso crosses the finish line in view"],
    invalid: ["Moved before the start", "Runner left the frame", "Second runner in view"],
    framing:
      "One phone on a stand, side-on to the middle of the track, wide enough to see both lines. You tap the start and finish lines. The app starts on the first movement after the athlete is still and stops on the torso crossing, using the camera's own frame times.",
  },
  {
    code: "shuttle",
    name: "4 × 10 m shuttle run",
    measures: "Agility over four 10 m legs",
    unit: "s",
    precision: 2,
    min: 5,
    attempts: 1,
    higherIsBetter: false,
    phase: "mvp",
    capture: "ai",
    objective: "Determine the agility of the athlete.",
    equipment: ["Two parallel lines, 5 m long and 10 m apart, on a non-slip surface"],
    procedure: [
      "The athlete stands behind the start line. Two athletes may run together.",
      "On “GO”, run to the far line, touch it with one hand, turn and run back.",
      "Touch the start line with a hand, turn, and repeat for three touches in all.",
      "On the fourth leg, run over the start line as fast as possible: 40 m in total.",
      "One attempt, recorded in seconds to two decimals.",
    ],
    valid: ["A hand touches the line at each of the three turns", "Four complete legs"],
    invalid: ["Missed line touch", "Did not cross the start line at the finish"],
    framing:
      "One phone, side-on, both lines in view, landscape. You tap the two lines. The app times from GO, checks a hand touch at each turn, and stops when the torso crosses the start line on the fourth leg. When two athletes run together it times the one nearest the phone; time the other with a stopwatch and enter it by hand.",
  },
  {
    code: "sit-ups",
    name: "Sit-ups",
    measures: "Correct sit-ups in 45 seconds",
    unit: "reps",
    precision: 0,
    min: 0,
    attempts: 1,
    higherIsBetter: true,
    phase: "mvp",
    capture: "ai",
    objective: "Measure the muscular endurance of the abdominal and hip flexor muscles.",
    equipment: ["Clean floor, mat or dry turf", "Partner to hold the feet"],
    procedure: [
      "Lie back with knees bent under 90°, feet on the floor, heels no more than 30 cm from the buttocks.",
      "Fingers clasped behind the neck, elbows squarely on the mat. A partner holds the feet.",
      "Curl up until the elbows touch the knees: one sit-up. Return with the elbows on the surface before sitting up again.",
      "“Ready-go” starts the 45 seconds; “stop” ends it. One trial.",
    ],
    valid: ["Fingers clasped behind the neck", "Both elbows forward, without pushing off the floor", "Elbows flat on the surface before the next sit-up"],
    invalid: ["Fingers not clasped behind the neck", "Pushed off the floor with an elbow", "Elbows not back on the surface"],
    framing:
      "Side-on to the mat, phone at floor height 2–3 m away, landscape. The app counts a sit-up at the elbow–knee touch, only after a start with the elbows on the mat, and drops any sit-up with a foul. GO and STOP are beeps.",
  },
  {
    code: "endurance",
    name: "800 m run",
    measures: "Time to run 800 m",
    unit: "s",
    precision: 1,
    min: 60,
    attempts: 1,
    higherIsBetter: false,
    phase: "mvp",
    capture: "timer",
    objective: "Measure aerobic endurance.",
    equipment: ["200 m or 400 m athletics track, or a measured 800 m course", "Stopwatch"],
    procedure: [
      "After a warm-up, the athlete lines up in a standing start at the start line.",
      "On “ready” and the start signal, the athlete runs 800 m as fast as possible.",
      "One attempt. The time is recorded in minutes and seconds.",
    ],
    valid: ["Full 800 m completed"],
    invalid: ["Did not finish", "Cut the course"],
    framing:
      "Coach timer: start on the signal, tap each lap, and the clock stops on the last lap.",
  },
];

export function getProtocol(code: string): Protocol | undefined {
  return PROTOCOLS.find((item) => item.code === code);
}

export function ageYears(dob: string, today = new Date()): number {
  const [year, month, day] = dob.split("-").map(Number);
  if (!year || !month || !day) return 0;
  let age = today.getFullYear() - year;
  const nowMonth = today.getMonth() + 1;
  if (nowMonth < month || (nowMonth === month && today.getDate() < day)) age -= 1;
  return age;
}

/** Age in completed months, for BMI-for-age. */
export function ageMonths(dob: string, today = new Date()): number {
  const [year, month, day] = dob.split("-").map(Number);
  if (!year || !month || !day) return 0;
  let months = (today.getFullYear() - year) * 12 + (today.getMonth() + 1 - month);
  if (today.getDate() < day) months -= 1;
  return Math.max(0, months);
}

export function ageGroup(dob: string, today = new Date()): AgeGroup {
  return ageYears(dob, today) < 12 ? "U-12" : "12+";
}

export function ageGroupLabel(group: AgeGroup): string {
  return group === "U-12" ? "Under 12" : "12 and over";
}

export function isMinor(dob: string, today = new Date()): boolean {
  return ageYears(dob, today) < 18;
}

/**
 * Who can get a profile, in completed years on the day it is saved (the user's choice, 12 Nov
 * 2026: the KHOJ handbook states no age limit). Under the minimum is an error, over the maximum
 * is not eligible; either way the profile is not saved.
 */
export const ELIGIBLE_AGE = { min: 15, max: 18 } as const;

export function ageProblem(dob: string, today = new Date()): { text: string; params?: Record<string, number> } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || !ageYears(dob, today) && dob.slice(0, 4) < "1900") {
    return { text: "Enter a valid date of birth." };
  }
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, "0");
  const d = String(today.getDate()).padStart(2, "0");
  if (dob > `${y}-${m}-${d}`) return { text: "Date of birth cannot be in the future." };
  const age = ageYears(dob, today);
  const params = { min: ELIGIBLE_AGE.min, max: ELIGIBLE_AGE.max, age };
  if (age < ELIGIBLE_AGE.min) return { text: "Too young: athletes must be at least {min} years old (this date gives {age}).", params };
  if (age > ELIGIBLE_AGE.max) return { text: "Not eligible: SAI tests here are for ages {min} to {max} (this date gives {age}).", params };
  return null;
}

export interface Variant {
  group: AgeGroup;
  label: string;
  detail: string;
  /** Sit-up window. */
  windowMs?: number;
  /** Medicine ball mass. */
  ballKg?: number;
  /** Endurance distance. */
  distanceM?: number;
}

export const SITUP_WINDOW_MS = 45_000;
export const ENDURANCE_M = 800;

export function resolveVariant(code: TestCode, dob: string, sex: Sex, today = new Date()): Variant {
  const group = ageGroup(dob, today);
  const groupName = ageGroupLabel(group);
  if (code === "sit-ups") {
    return {
      group,
      label: "45 second window",
      detail: "One trial of 45 seconds for every age. A foul drops that sit-up only.",
      windowMs: SITUP_WINDOW_MS,
    };
  }
  if (code === "endurance") {
    return { group, label: "800 m", detail: "One attempt over 800 m for every age.", distanceM: ENDURANCE_M };
  }
  if (code === "medicine-ball") {
    const kg = sex === "male" ? 2 : 1;
    return {
      group,
      label: `${kg} kg ball`,
      detail: kg === 2 ? "Male athletes throw the 2 kg ball." : "Female athletes throw the 1 kg ball.",
      ballKg: kg,
    };
  }
  return { group, label: groupName, detail: "This test uses the same procedure for every age group." };
}

/** BMI from height in centimetres and weight in kilograms. */
export function bodyMassIndex(heightCm: number, weightKg: number): number | null {
  if (heightCm <= 0 || weightKg <= 0) return null;
  const metres = heightCm / 100;
  return Math.round((weightKg / (metres * metres)) * 10) / 10;
}

export function scoringLabel(protocol: Protocol): string {
  if (protocol.attempts === 1) return "1 trial";
  const trials = `${protocol.attempts} trials`;
  return protocol.higherIsBetter ? `${trials}, best counts` : `${trials}, fastest counts`;
}

export function pickBest(attempts: Attempt[], higherIsBetter: boolean): Attempt | null {
  const valid = attempts.filter((item) => item.validity === "valid" && item.value != null);
  if (!valid.length) return null;
  return valid.reduce((best, item) => {
    if (best.value == null || item.value == null) return best;
    if (higherIsBetter) return item.value > best.value ? item : best;
    return item.value < best.value ? item : best;
  });
}

/** Latest valid value of a test for an athlete (for example the height used for BMI). */
export function latestValue(db: DB, athleteId: string, code: TestCode): number | null {
  const ids = new Set(db.assessments.filter((item) => item.athleteId === athleteId && item.testCode === code).map((item) => item.id));
  const rows = db.attempts
    .filter((item) => ids.has(item.assessmentId) && item.validity === "valid" && item.value != null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return rows[0]?.value ?? null;
}

export function roundTo(value: number, precision: number): number {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

export function formatMeasurement(value: number, protocol: Protocol): string {
  if (protocol.code === "endurance") {
    const minutes = Math.floor(value / 60);
    const seconds = value - minutes * 60;
    const shown = seconds.toFixed(protocol.precision).padStart(protocol.precision ? 4 : 2, "0");
    return `${minutes}:${shown}`;
  }
  return value.toFixed(protocol.precision);
}

export function formatDob(dob: string, locale = "en-IN"): string {
  const [year, month, day] = dob.split("-").map(Number);
  if (!year || !month || !day) return dob;
  return new Date(year, month - 1, day).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Result with its unit; the 800 m reads as m:ss and needs none. `t` translates the unit. */
export function formatResult(value: number, protocol: Protocol, t: (text: string) => string = (text) => text): string {
  const shown = formatMeasurement(value, protocol);
  return protocol.code === "endurance" ? shown : `${shown} ${t(protocol.unit)}`;
}

/** Local calendar day of a timestamp. */
export function formatDay(iso: string, locale = "en-IN"): string {
  return new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
}

export function formatWhen(iso: string, locale = "en-IN"): string {
  return new Date(iso).toLocaleString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function methodLabel(method: Method): string {
  if (method === "ai") return "AI";
  if (method === "timer") return "App timer";
  if (method === "demo") return "Demo sample";
  return "Manual";
}

/** Parses a typed result. Endurance accepts m:ss(.s) or plain seconds. */
export function parseMeasurement(raw: string, protocol: Protocol): number | null {
  const text = raw.trim().replace(",", ".");
  if (!text) return null;
  if (protocol.code === "endurance") {
    const clock = /^(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(text);
    const seconds = clock ? Number(clock[1]) * 60 + Number(clock[2]) : Number(text);
    if (!Number.isFinite(seconds) || (clock && Number(clock[2]) >= 60)) return null;
    return seconds >= 60 && seconds <= 3600 ? roundTo(seconds, protocol.precision) : null;
  }
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  if (protocol.code === "height") return value >= 30 && value <= 260 ? roundTo(value, protocol.precision) : null;
  if (protocol.code === "weight") return value >= 10 && value <= 250 ? roundTo(value, protocol.precision) : null;
  if (protocol.code === "sit-ups") return Number.isInteger(value) && value >= 0 && value <= 120 ? value : null;
  if (protocol.code === "sit-reach") return value >= 0 && value <= 60 ? roundTo(value, protocol.precision) : null;
  if (protocol.code === "vertical-jump") return value >= 0 && value <= 150 ? roundTo(value, protocol.precision) : null;
  if (protocol.code === "broad-jump") return value >= 0 && value <= 400 ? roundTo(value, protocol.precision) : null;
  if (protocol.code === "medicine-ball") return value >= 0 && value <= 25 ? roundTo(value, protocol.precision) : null;
  if (protocol.code === "sprint-30") return value >= 3 && value <= 20 ? roundTo(value, protocol.precision) : null;
  if (protocol.code === "shuttle") return value >= 6 && value <= 30 ? roundTo(value, protocol.precision) : null;
  if (value < protocol.min || value > 100000) return null;
  return roundTo(value, protocol.precision);
}

/** A vertical jump typed by hand: the score is jump reach minus standing reach, on the wall's scale. */
export function parseReachPair(standing: string, jump: string): { value: number; standingCm: number; jumpCm: number } | { error: string } {
  const read = (raw: string) => {
    const text = raw.trim().replace(",", ".");
    const value = text ? Number(text) : NaN;
    // The wall is marked to 3.50 m.
    return Number.isFinite(value) && value >= 50 && value <= 350 ? value : null;
  };
  const standingCm = read(standing);
  const jumpCm = read(jump);
  if (standingCm == null || jumpCm == null) return { error: "Enter both reaches in centimetres." };
  if (jumpCm <= standingCm) return { error: "The jump reach must be higher than the standing reach." };
  const value = parseMeasurement(String(jumpCm - standingCm), PROTOCOLS.find((item) => item.code === "vertical-jump")!);
  if (value == null) return { error: "Check the two reaches: the jump is too high to be right." };
  return { value, standingCm, jumpCm };
}

export function deviceLabel(): string {
  if (typeof navigator === "undefined") return "This device";
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Chrome\//.test(ua)
      ? "Chrome"
      : /Safari\//.test(ua)
        ? "Safari"
        : /Firefox\//.test(ua)
          ? "Firefox"
          : "Browser";
  const kind = /Mobile|Android|iPhone|iPad/.test(ua) ? "Mobile" : "Desktop";
  return `${kind} ${browser}`;
}

export function statusLabel(validity: Attempt["validity"]): string {
  if (validity === "recapture") return "Recapture required";
  if (validity === "invalid") return "Invalid";
  return "Valid";
}
