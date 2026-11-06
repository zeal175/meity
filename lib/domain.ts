import type { AgeGroup, Attempt, Protocol, Sex, TestCode } from "./types";

export const CONFIDENCE_THRESHOLD = 60;
export const MODEL_VERSION = "prototype-rules-0";

export const PROTOCOLS: Protocol[] = [
  {
    code: "height",
    name: "Height",
    measures: "Stature, barefoot, feet to vertex",
    unit: "cm",
    precision: 0,
    min: 0,
    attempts: 1,
    higherIsBetter: true,
    phase: "mvp",
    capture: "manual",
    objective: "Record standing height from a stadiometer.",
    equipment: ["Stadiometer", "Flat floor"],
    procedure: [
      "Athlete stands barefoot, heels together, looking straight ahead.",
      "Read the vertex and enter the height in centimetres.",
    ],
    valid: ["Single reading from the stadiometer."],
    invalid: [],
    framing: "No camera. Enter the instrument reading.",
  },
  {
    code: "weight",
    name: "Weight",
    measures: "Body mass",
    unit: "kg",
    precision: 0,
    min: 0,
    attempts: 1,
    higherIsBetter: true,
    phase: "mvp",
    capture: "manual",
    objective: "Record body mass from a scale.",
    equipment: ["Scale"],
    procedure: [
      "Athlete stands barefoot in light clothing.",
      "Enter the mass to the nearest kilogram.",
    ],
    valid: ["Single reading from the scale."],
    invalid: [],
    framing: "No camera. Enter the instrument reading.",
  },
  {
    code: "sit-reach",
    name: "Sit and reach",
    measures: "Hip and trunk flexibility",
    unit: "cm",
    precision: 0,
    min: 0,
    attempts: 3,
    higherIsBetter: true,
    phase: "mvp",
    capture: "ai",
    objective: "Measure the furthest steady reach on the floor tape with the knees locked.",
    equipment: ["Measuring tape 0 to 53 cm", "Adhesive tape or floor-safe marks", "Shoes removed"],
    procedure: [
      "Place the tape between the legs. The 23 cm mark sits on the heel line. Zero is 23 cm behind the heels.",
      "Athlete sits in a V with heels about 30 cm apart, knees flat, toes up.",
      "Hands together, palms down, reach forward and hold the furthest point for 2 seconds.",
      "Three trials without leaving the start. The highest reading is the score. Do not subtract 23.",
    ],
    valid: [
      "Shoes off",
      "Knees locked flat",
      "Palms down and fingertips aligned",
      "Hold of 2 seconds at the furthest reach",
    ],
    invalid: ["Knees bent", "Jerky or bouncing reach", "No hold at the furthest reach"],
    framing: "Top or side view. Heel line, tape marks, knees, and fingertips stay in frame.",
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
    phase: "later",
    capture: "manual",
    objective: "Record the difference between standing reach and jump reach.",
    equipment: ["Wall scale marked to 3.50 m"],
    procedure: [
      "Mark the standing reach, then the highest jump reach.",
      "Enter the difference in centimetres.",
      "Three attempts. The best valid jump counts.",
    ],
    valid: ["Two-foot take-off", "Difference of the two reaches"],
    invalid: ["One-foot take-off"],
    framing: "Side view of the wall scale. After recording, enter the jump height from the scale.",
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
    objective: "Measure the horizontal jump from the take-off line to the nearer heel.",
    equipment: ["Take-off line", "Tape or marked landing area"],
    procedure: [
      "Feet start behind the line.",
      "Two-foot take-off with an arm swing, and a two-foot landing.",
      "Three attempts. All are stored. The best valid jump counts.",
    ],
    valid: ["Feet behind the line", "Two-foot take-off", "Two-foot landing"],
    invalid: ["Stepped over the line", "One-foot take-off", "Fell backward"],
    framing: "Side view. Take-off line and landing tape both in frame.",
  },
  {
    code: "medicine-ball",
    name: "Backward overhead medicine ball throw",
    measures: "Release point to first ground contact",
    unit: "m",
    precision: 2,
    min: 0,
    attempts: 3,
    higherIsBetter: true,
    phase: "later",
    capture: "manual",
    objective: "Record the throw distance from release to first ground contact.",
    equipment: ["Medicine ball, 1 kg or 2 kg by sex", "Marked ground"],
    procedure: [
      "Athlete throws the ball backward overhead.",
      "Measure to the first point the ball touches the ground.",
      "Three attempts. A fault may allow one extra trial.",
    ],
    valid: ["Clean release and a visible first landing"],
    invalid: ["Fault or interrupted throw"],
    framing: "Film the throw. After recording, enter the tape distance to the first landing.",
  },
  {
    code: "sprint-30",
    name: "30 m standing start",
    measures: "First movement to the torso crossing the finish",
    unit: "s",
    precision: 2,
    min: 0,
    attempts: 2,
    higherIsBetter: false,
    phase: "mvp",
    capture: "ai",
    objective: "Time the sprint from the first movement to the torso at the finish.",
    equipment: ["Start line", "Finish line 30 m away"],
    procedure: [
      "One runner, standing start behind the line.",
      "Time starts at the first movement and stops when the torso reaches the finish line.",
      "Two trials. The faster valid time counts, to 0.01 s.",
    ],
    valid: ["One runner", "Standing start behind the line", "Full 30 m in view"],
    invalid: ["Moved before the start", "Runner left the frame", "A second runner in the lane"],
    framing: "The full 30 m, from start line to finish, stays in view. Mark the finish line in the frame when you can.",
  },
  {
    code: "shuttle",
    name: "4 × 10 m shuttle run",
    measures: "Agility over four 10 m legs",
    unit: "s",
    precision: 2,
    min: 0,
    attempts: 1,
    higherIsBetter: false,
    phase: "later",
    capture: "ai",
    objective: "Time four 10 m legs with a hand touch on each line.",
    equipment: ["Two lines, 10 m apart"],
    procedure: [
      "Two athletes may run together.",
      "Each line is touched by the hand across four 10 m legs.",
      "One trial. Time is recorded to 0.01 s.",
    ],
    valid: ["Hand touch on each line", "Four complete legs"],
    invalid: ["Missed line touch", "Wrong athlete timed"],
    framing: "Keep both lines in view when you can. The clock is the score. Typed entry is not allowed.",
  },
  {
    code: "sit-ups",
    name: "Sit-ups",
    measures: "Correct sit-ups inside the time window",
    unit: "reps",
    precision: 0,
    min: 0,
    attempts: 1,
    higherIsBetter: true,
    phase: "mvp",
    capture: "ai",
    objective: "Count only sit-ups that meet the SAI form rules.",
    equipment: ["Mat", "Partner to hold the feet, if used"],
    procedure: [
      "Knees under 90 degrees, heels within 12 inches of the buttocks.",
      "Fingers clasped behind the neck. Elbows touch the knees, then return to the floor.",
      "One trial of 45 seconds. A foul nullifies that sit-up only.",
    ],
    valid: [
      "Knees under 90 degrees",
      "Fingers clasped behind the neck",
      "Elbows touch the knees without pushing off the floor",
      "Elbows return to the floor each rep",
    ],
    invalid: ["Hands unclasped", "Pushing off with the elbows", "Rep did not return to the floor"],
    framing: "Side view. Knees, elbows, and shoulders stay visible for the whole window.",
  },
  {
    code: "endurance",
    name: "Endurance run",
    measures: "Time to finish the distance",
    unit: "s",
    precision: 1,
    min: 0,
    attempts: 1,
    higherIsBetter: false,
    phase: "later",
    capture: "manual",
    objective: "Record the finish time for 800 m. No device is worn by the athlete.",
    equipment: ["Marked 800 m course or 200/400 m track"],
    procedure: [
      "Every athlete runs 800 m.",
      "One attempt.",
      "Start recording at the start and stop when the athlete finishes.",
    ],
    valid: ["Completed distance"],
    invalid: ["Did not finish"],
    framing: "The course does not fit in one frame. The clock is the finish time.",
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

export function ageGroup(dob: string, today = new Date()): AgeGroup {
  return ageYears(dob, today) < 12 ? "U-12" : "12+";
}

export function ageGroupLabel(group: AgeGroup): string {
  return group === "U-12" ? "Under 12" : "12 and over";
}

export function isMinor(dob: string, today = new Date()): boolean {
  return ageYears(dob, today) < 18;
}

export interface Variant {
  group: AgeGroup;
  label: string;
  detail: string;
}

export function resolveVariant(code: TestCode, dob: string, sex: Sex, today = new Date()): Variant {
  const group = ageGroup(dob, today);
  const groupName = ageGroupLabel(group);
  if (code === "sit-ups") {
    return {
      group,
      label: "45 second window",
      detail: `${groupName}: one trial of 45 seconds. A foul drops that repetition only.`,
    };
  }
  if (code === "endurance") {
    return {
      group,
      label: "800 m",
      detail: `${groupName}: one attempt over 800 m.`,
    };
  }
  if (code === "medicine-ball") {
    const kg = sex === "male" ? 2 : 1;
    return {
      group,
      label: `${kg} kg ball`,
      detail: kg === 2 ? "Male athletes throw the 2 kg ball." : "Female athletes throw the 1 kg ball.",
    };
  }
  return {
    group,
    label: groupName,
    detail: "This test uses the same procedure for every age group.",
  };
}

/** BMI from height in centimetres and weight in kilograms. */
export function bodyMassIndex(heightCm: number, weightKg: number): number | null {
  if (heightCm <= 0 || weightKg <= 0) return null;
  const metres = heightCm / 100;
  return Math.round((weightKg / (metres * metres)) * 10) / 10;
}

export function allowsManualEntry(code: TestCode): boolean {
  return code !== "sit-reach" && code !== "shuttle";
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

export function formatMeasurement(value: number, protocol: Protocol): string {
  if (protocol.code === "endurance") {
    const minutes = Math.floor(value / 60);
    const seconds = value - minutes * 60;
    const shown = seconds.toFixed(protocol.precision).padStart(4, "0");
    return `${minutes}:${shown}`;
  }
  return value.toFixed(protocol.precision);
}

export function formatDob(dob: string): string {
  const [year, month, day] = dob.split("-").map(Number);
  if (!year || !month || !day) return dob;
  return new Date(year, month - 1, day).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function parseMeasurement(raw: string, protocol: Protocol): number | null {
  const value = Number(raw);
  if (!Number.isFinite(value)) return null;
  if (value < protocol.min || value > 100000) return null;
  const factor = 10 ** protocol.precision;
  return Math.round(value * factor) / factor;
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
