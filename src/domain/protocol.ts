import type {
  AgeBand,
  Athlete,
  Consent,
  Reason,
  ScoredTrial,
  Sex,
  TestId,
  TestProtocol,
} from "./types";

export const REASON_COPY: Record<string, string> = {
  knees: "Knees were not locked flat on the floor.",
  bounce: "The reach was jerky or bouncing.",
  hold: "The reach was not held for one to two seconds.",
  steps: "The jump used a step or a shuffle.",
  line: "The feet started over the take-off line.",
  "one-foot": "Take-off was not from both feet.",
  "fall-back": "The athlete fell backward on landing.",
  fault: "The throw was a fault or was interrupted.",
  early: "The athlete moved before the signal.",
  "left-lane": "The runner left the measured course.",
  "extra-runner": "Another runner entered the lane.",
  "missed-line": "The hand did not touch the line.",
  unfair: "The tester marked this trial as unfair.",
};

const reachReasons: Reason[] = [
  { id: "knees", label: "Knees bent" },
  { id: "bounce", label: "Jerky reach" },
  { id: "hold", label: "No hold" },
];

export const TESTS: TestProtocol[] = [
  {
    id: "height",
    number: 1,
    name: "Height",
    measures: "Floor to the crown of the head",
    unit: "cm",
    precision: 0,
    direction: "max",
    capture: "reading",
    objective: "Measure standing height, barefoot, against a wall or stadiometer.",
    equipment: ["Stadiometer, or a tape fixed to a wall"],
    procedure: [
      "Shoes off. Heels, buttocks, and upper back touch the wall.",
      "Feet together, arms at the sides, palms toward the thighs.",
      "Ask the athlete to stand tall and breathe in without lifting the heels.",
      "Lower the headpiece to the crown and read centimetres.",
    ],
    scoring: "One reading, in centimetres.",
    reasons: [],
    baseAttempts: 1,
    extraAttemptOnFault: false,
    extraAttemptOnUnfair: false,
    twoAthletes: false,
  },
  {
    id: "weight",
    number: 2,
    name: "Weight",
    measures: "Body mass",
    unit: "kg",
    precision: 1,
    direction: "max",
    capture: "reading",
    objective: "Measure body mass on a scale.",
    equipment: ["Calibrated scale"],
    procedure: [
      "Shoes off and minimal clothing.",
      "Stand still in the centre of the platform, arms at the sides.",
      "Read kilograms to one decimal place.",
    ],
    scoring: "One reading, to 0.1 kg.",
    reasons: [],
    baseAttempts: 1,
    extraAttemptOnFault: false,
    extraAttemptOnUnfair: false,
    twoAthletes: false,
  },
  {
    id: "sit-and-reach",
    number: 3,
    name: "Sit and reach",
    measures: "Hip and trunk flexibility",
    unit: "cm",
    precision: 0,
    direction: "max",
    capture: "reading",
    objective: "Measure how far the athlete can reach forward with the legs straight.",
    equipment: ["Sit-and-reach box, or a ruler and a step"],
    procedure: [
      "Shoes off. Soles against the box, legs straight, feet about shoulder width.",
      "Knees locked and flat. You may hold the knees down.",
      "Palms down, hands together, reach along the scale and hold for one to two seconds.",
      "Reject a bouncing reach. Record all three trials.",
    ],
    scoring: "Best of three trials, in centimetres.",
    reasons: reachReasons,
    baseAttempts: 3,
    extraAttemptOnFault: false,
    extraAttemptOnUnfair: false,
    twoAthletes: false,
  },
  {
    id: "vertical-jump",
    number: 4,
    name: "Standing vertical jump",
    measures: "Jump reach minus standing reach",
    unit: "cm",
    precision: 0,
    direction: "max",
    capture: "reach",
    objective: "Measure explosive leg power from a standing jump.",
    equipment: ["Wall marked in centimetres up to 3.50 m", "Chalk"],
    procedure: [
      "Athlete stands side-on. Heels stay down. Mark the middle-finger reach.",
      "Chalk the fingers. Jump from that spot with an arm swing.",
      "No approach step and no shuffle.",
      "Subtract standing reach from jump reach.",
    ],
    scoring: "Best of three jumps, in centimetres.",
    reasons: [{ id: "steps", label: "Used a step" }],
    baseAttempts: 3,
    extraAttemptOnFault: false,
    extraAttemptOnUnfair: false,
    twoAthletes: false,
  },
  {
    id: "broad-jump",
    number: 5,
    name: "Standing broad jump",
    measures: "Take-off line to the back of the nearest heel",
    unit: "cm",
    precision: 0,
    direction: "max",
    capture: "reading",
    objective: "Measure horizontal explosive power and landing control.",
    equipment: ["Floor", "Tape", "Take-off line"],
    procedure: [
      "Toes behind the line, feet slightly apart.",
      "Two-foot take-off, arm swing, two-foot landing.",
      "Measure to the back of the nearest heel.",
      "A start over the line, a one-foot take-off, or falling backward does not count.",
    ],
    scoring: "All three trials are recorded. The longest valid jump counts.",
    reasons: [
      { id: "line", label: "Over the line" },
      { id: "one-foot", label: "One-foot take-off" },
      { id: "fall-back", label: "Fell backward" },
    ],
    baseAttempts: 3,
    extraAttemptOnFault: false,
    extraAttemptOnUnfair: false,
    twoAthletes: false,
  },
  {
    id: "medicine-ball",
    number: 6,
    name: "Medicine ball throw",
    measures: "Release point to the first mark on the ground",
    unit: "cm",
    precision: 0,
    direction: "max",
    capture: "reading",
    objective: "Measure upper-body power with a backward overhead throw.",
    equipment: ["1 kg and 2 kg medicine balls", "Tape", "Throwing line"],
    procedure: [
      "Heels on the line, back toward the throw.",
      "Ball in both hands, arms straight.",
      "Swing the ball down between the legs and throw it back overhead in one motion.",
      "The athlete may fall back over the line after the release.",
      "Measure from the release line to the first ground mark.",
    ],
    scoring:
      "Two trials. A fault or interruption allows one more trial. The best valid throw counts, shown in metres and centimetres.",
    reasons: [{ id: "fault", label: "Fault or interruption", grantsRetry: true }],
    baseAttempts: 2,
    extraAttemptOnFault: true,
    extraAttemptOnUnfair: false,
    twoAthletes: false,
  },
  {
    id: "sprint-30",
    number: 7,
    name: "30 m standing start",
    measures: "First movement to the torso crossing the finish",
    unit: "s",
    precision: 1,
    direction: "min",
    capture: "timer",
    objective: "Measure speed over 30 metres from a standing start.",
    equipment: ["30 m course", "Cones", "Clear space of about 60 m"],
    procedure: [
      "One runner. Standing start behind the line.",
      "On the signal, run through the finish.",
      "Time starts at the first movement and stops when the torso crosses the line.",
      "Two trials. Only one person in the lane.",
    ],
    scoring: "Fastest valid trial, to 0.1 seconds.",
    reasons: [
      { id: "early", label: "Moved early" },
      { id: "left-lane", label: "Left the course" },
      { id: "extra-runner", label: "Second runner" },
    ],
    baseAttempts: 2,
    extraAttemptOnFault: false,
    extraAttemptOnUnfair: false,
    twoAthletes: false,
  },
  {
    id: "shuttle",
    number: 8,
    name: "4 × 10 m shuttle",
    measures: "Time to complete four 10 m lengths",
    unit: "s",
    precision: 1,
    direction: "min",
    capture: "timer",
    objective: "Measure agility. Two athletes run together.",
    equipment: ["Two lines, 10 m apart and about 5 m long", "Non-slip surface"],
    procedure: [
      "Both athletes start behind one line.",
      "Run to the far line and touch it with one hand, then return and touch the start line.",
      "Repeat that out-and-back once more, then finish by running through the far line.",
      "That is four lengths of 10 m.",
    ],
    scoring: "Two trials each. The faster valid time counts, to 0.1 seconds.",
    reasons: [{ id: "missed-line", label: "Missed the hand touch" }],
    baseAttempts: 2,
    extraAttemptOnFault: false,
    extraAttemptOnUnfair: false,
    twoAthletes: true,
  },
  {
    id: "sit-ups",
    number: 9,
    name: "Sit-ups",
    measures: "Correct sit-ups inside the time window",
    unit: "reps",
    precision: 0,
    direction: "max",
    capture: "counter",
    objective: "Measure abdominal strength with a counted set of sit-ups.",
    equipment: ["Mat or dry turf", "Stopwatch", "A partner to hold the feet"],
    procedure: [
      "Lie on the back. Knees bent under 90 degrees. Heels within 12 inches of the buttocks.",
      "Fingers clasped behind the neck. Elbows start on the ground. A partner holds the feet.",
      "Curl until the elbows touch the knees, then return the elbows to the ground. That is one rep.",
      "A foul rep is not counted: hands unclasped, pushing off an elbow, or not returning to the floor.",
      "No resting between reps.",
    ],
    scoring:
      "One trial. Under 12: 30 seconds. Age 12 and over: 45 seconds. The tester may allow one retrial if the chance was unfair.",
    reasons: [],
    baseAttempts: 1,
    extraAttemptOnFault: false,
    extraAttemptOnUnfair: true,
    twoAthletes: false,
  },
  {
    id: "endurance",
    number: 10,
    name: "Endurance run",
    measures: "Time to finish the distance",
    unit: "s",
    precision: 1,
    direction: "min",
    capture: "timer",
    objective: "Time an 800 m or 1.6 km run. One phone cannot see the whole course, so this is a stopwatch.",
    equipment: ["Measured 800 m or 1.6 km course", "Stopwatch"],
    procedure: [
      "Warm up, then a standing start.",
      "Under 12 runs 800 m. Age 12 and over runs 1.6 km.",
      "One attempt.",
      "Mark laps on the timer if the course is a loop. Stop when the athlete finishes.",
    ],
    scoring: "One time, to 0.1 seconds.",
    reasons: [],
    baseAttempts: 1,
    extraAttemptOnFault: false,
    extraAttemptOnUnfair: false,
    twoAthletes: false,
  },
];

const byId = new Map(TESTS.map((test) => [test.id, test]));

export function getTest(id: TestId): TestProtocol {
  const test = byId.get(id);
  if (!test) throw new Error(`Unknown test ${id}`);
  return test;
}

export function ageInYears(dob: string, on = new Date()): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  let age = on.getFullYear() - year;
  const nowMonth = on.getMonth() + 1;
  if (nowMonth < month || (nowMonth === month && on.getDate() < day)) age -= 1;
  return age;
}

export function ageBand(dob: string, on = new Date()): AgeBand | null {
  const age = ageInYears(dob, on);
  if (age == null || age < 0) return null;
  return age < 12 ? "U12" : "12+";
}

export function isMinor(dob: string, on = new Date()): boolean {
  const age = ageInYears(dob, on);
  if (age == null) return true;
  return age < 18;
}

export function bandLabel(band: AgeBand): string {
  return band === "U12" ? "Under 12" : "12 and over";
}

export function medicineBallKg(sex: Sex, band: AgeBand): 1 | 2 {
  if (sex === "female") return 1;
  return band === "U12" ? 1 : 2;
}

export function sitUpSeconds(band: AgeBand): 30 | 45 {
  return band === "U12" ? 30 : 45;
}

export function enduranceMetres(band: AgeBand): 800 | 1600 {
  return band === "U12" ? 800 : 1600;
}

export function variantLabel(testId: TestId, athlete: Pick<Athlete, "sex" | "dob">, on = new Date()): string | null {
  const band = ageBand(athlete.dob, on);
  if (!band) return null;
  if (testId === "sit-ups") {
    return `${sitUpSeconds(band)} second window · ${bandLabel(band)}`;
  }
  if (testId === "endurance") {
    const metres = enduranceMetres(band);
    const distance = metres === 800 ? "800 m" : "1.6 km";
    return `${distance} · ${bandLabel(band)}`;
  }
  if (testId === "medicine-ball") {
    const kg = medicineBallKg(athlete.sex, band);
    const who = athlete.sex === "female" ? "girl" : "boy";
    return `${kg} kg ball · ${who}, ${bandLabel(band).toLowerCase()}`;
  }
  return null;
}

export function attemptRule(test: TestProtocol): string {
  if (test.extraAttemptOnFault) {
    return `${test.baseAttempts} trials, plus one after a fault. Best counts.`;
  }
  if (test.extraAttemptOnUnfair) {
    return "One trial. A retrial only if you mark the first chance unfair.";
  }
  if (test.baseAttempts === 1) return "One reading.";
  const word = test.direction === "min" ? "Fastest" : "Best";
  return `${test.baseAttempts} trials. ${word} valid trial counts.`;
}

export function maxAttempts(test: TestProtocol, trials: ScoredTrial[]): number {
  if (test.extraAttemptOnFault && trials.some((trial) => trial.faultGrant)) {
    return test.baseAttempts + 1;
  }
  if (test.extraAttemptOnUnfair && trials.some((trial) => trial.reasons.includes("unfair"))) {
    return test.baseAttempts + 1;
  }
  return test.baseAttempts;
}

export function canAddTrial(test: TestProtocol, trials: ScoredTrial[]): boolean {
  return trials.length < maxAttempts(test, trials);
}

export function roundTo(value: number, precision: number): number {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

export function valueAllowed(test: TestProtocol, value: number): boolean {
  if (!Number.isFinite(value)) return false;
  if (test.id === "sit-ups") return value >= 0 && Number.isInteger(value);
  return value > 0;
}

export function bestTrial<T extends ScoredTrial>(test: TestProtocol, trials: T[]): T | null {
  const usable = trials.filter((trial) => trial.validity === "valid" && trial.value != null);
  if (usable.length === 0) return null;
  return usable.reduce((best, trial) => {
    if (best.value == null || trial.value == null) return best;
    if (test.direction === "min") return trial.value < best.value ? trial : best;
    return trial.value > best.value ? trial : best;
  });
}

export function reachDifference(standingCm: number, jumpCm: number): number | null {
  if (!(standingCm > 0) || !(jumpCm > 0)) return null;
  const diff = Math.round(jumpCm - standingCm);
  if (diff <= 0) return null;
  return diff;
}

export function parseNumber(text: string): number | null {
  const cleaned = text.trim().replace(",", ".");
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

export function formatSeconds(value: number): string {
  const sign = value < 0 ? "-" : "";
  const tenths = Math.round(Math.abs(value) * 10);
  const fraction = tenths % 10;
  const whole = Math.floor(tenths / 10);
  if (whole < 60) return `${sign}${whole}.${fraction} s`;
  const minutes = Math.floor(whole / 60);
  const seconds = whole % 60;
  return `${sign}${minutes}:${String(seconds).padStart(2, "0")}.${fraction}`;
}

export function formatMedicineBall(cm: number): string {
  const rounded = Math.round(cm);
  const metres = Math.floor(rounded / 100);
  const rest = rounded % 100;
  return `${metres} m ${rest} cm`;
}

export function formatValue(test: TestProtocol, value: number): string {
  const rounded = roundTo(value, test.precision);
  if (test.id === "medicine-ball") return formatMedicineBall(rounded);
  if (test.unit === "s") return formatSeconds(rounded);
  if (test.id === "sit-ups") return `${Math.round(rounded)} reps`;
  if (test.precision > 0) return `${rounded.toFixed(test.precision)} ${test.unit}`;
  return `${Math.round(rounded)} ${test.unit}`;
}

export function activeConsent(consents: Consent[], athleteId: string): Consent | null {
  const rows = consents
    .filter((consent) => consent.athleteId === athleteId)
    .sort((a, b) => a.grantedAt.localeCompare(b.grantedAt));
  return rows.at(-1) ?? null;
}

export function consentAllowsAssessment(consent: Consent | null): boolean {
  if (!consent || consent.revokedAt) return false;
  return consent.scopes.capture && consent.scopes.storage && consent.scopes.analysis;
}

export function feedbackLines(reasonIds: string[]): string[] {
  return reasonIds.map((id) => REASON_COPY[id]).filter((line): line is string => Boolean(line));
}
