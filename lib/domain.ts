import type { AgeGroup, Attempt, HeightCalibration, Method, Protocol, Sex, TestCode } from "./types";

export const CONFIDENCE_THRESHOLD = 60;
export const MODEL_VERSION = "demo-only";
export const HEIGHT_CALIBRATION_STORAGE_KEY = "athletevision.height_calibration";

export function isValidHeightCalibration(value: unknown): value is HeightCalibration {
  if (!value || typeof value !== "object") return false;
  const calibration = value as Partial<HeightCalibration>;
  const calibratedAt = calibration.calibratedAt;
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
    calibration.feetLineFrac > 0.5 &&
    calibration.feetLineFrac < 1 &&
    typeof calibratedAt === "string" &&
    calibratedAt !== "prototype-default" &&
    !Number.isNaN(Date.parse(calibratedAt))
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

export const PROTOCOLS: Protocol[] = [
  {
    code: "height",
    name: "Height",
    measures: "Stature, barefoot, feet to vertex",
    unit: "cm",
    precision: 0,
    min: 30,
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
    precision: 1,
    min: 1,
    attempts: 1,
    higherIsBetter: true,
    phase: "mvp",
    capture: "manual",
    objective: "Record body mass from a scale.",
    equipment: ["Scale"],
    procedure: [
      "Athlete stands barefoot in light clothing.",
      "Enter the mass to the nearest 0.1 kg.",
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
    capture: "manual",
    objective: "Record the furthest valid reach from the 23 cm heel-line mark.",
    equipment: ["Measuring tape marked 0–53 cm", "Mat", "Shoes removed"],
    procedure: [
      "Place the 23 cm mark on the measuring tape at the heel line.",
      "Sit with heels about 30 cm apart, knees flat, and toes pointing upward.",
      "Keep palms down and fingertips aligned; reach forward and hold the furthest point for 2 seconds.",
      "Record the tape reading directly; do not subtract 23 cm. Three attempts; the highest valid reading counts.",
    ],
    valid: [
      "Shoes off",
      "Knees locked flat",
      "Heels about 30 cm apart and toes pointing upward",
      "Palms down and fingertips aligned",
      "Two-second hold at the furthest reach",
    ],
    invalid: ["Knees bent", "Jerky or bouncing reach", "No two-second hold"],
    framing: "No camera measurement. Enter the tape reading without subtracting 23 cm.",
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
    framing: "Wall scale in frame. Automatic jump measurement comes later.",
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
    capture: "manual",
    objective: "Measure the horizontal jump from the take-off line to the nearer heel.",
    equipment: ["Take-off line", "Tape or marked landing area"],
    procedure: [
      "Feet start behind the line.",
      "Two-foot take-off with an arm swing, and a two-foot landing.",
      "Three attempts. All are stored. The best valid jump counts.",
    ],
    valid: ["Feet behind the line", "Two-foot take-off", "Two-foot landing"],
    invalid: ["Stepped over the line", "One-foot take-off", "Fell backward"],
    framing: "No camera measurement. Measure from the take-off line to the back of the nearer heel.",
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
    equipment: ["Medicine ball, 1 kg or 2 kg by age and sex", "Marked ground"],
    procedure: [
      "Athlete throws the ball backward overhead.",
      "Measure to the first point the ball touches the ground.",
      "Three attempts. Record the distance to the first ground contact.",
    ],
    valid: ["Clean release and a visible first landing"],
    invalid: ["Fault or interrupted throw"],
    framing: "Landing often falls outside one frame. Enter the tape distance for now.",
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
    capture: "manual",
    objective: "Time the sprint from the first movement to the torso at the finish.",
    equipment: ["Start line", "Finish line 30 m away"],
    procedure: [
      "One runner, standing start behind the line.",
      "Use an official timing method: start at first movement and stop when the torso crosses the finish.",
      "Record to 0.01 seconds. Two attempts; the faster valid time counts.",
    ],
    valid: ["One runner", "Standing start behind the line", "Full 30 m in view"],
    invalid: ["Moved before the start", "Runner left the frame", "A second runner in the lane"],
    framing: "No automatic timing is available. Enter the time measured by the assessor.",
  },
  {
    code: "shuttle",
    name: "4 × 10 m shuttle run",
    measures: "Agility over four 10 m legs",
    unit: "s",
    precision: 1,
    min: 0,
    attempts: 1,
    higherIsBetter: false,
    phase: "later",
    capture: "ai",
    objective: "Time four 10 m legs with a hand touch on each line.",
    equipment: ["Two lines, 10 m apart"],
    procedure: [
      "One attempt: complete four 10 m legs.",
      "Each line is touched by the hand.",
      "An attempt without all required line touches cannot be scored.",
    ],
    valid: ["Hand touch on each line", "Four complete legs"],
    invalid: ["Missed line touch", "Wrong athlete timed"],
    framing: "Both 10 m lines and each hand touch must be visible. Manual entry is not enabled.",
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
      "One trial of exactly 45 seconds.",
    ],
    valid: [
      "Knees under 90 degrees",
      "Fingers clasped behind the neck",
      "Elbows touch the knees",
      "Elbows return to the floor each rep",
    ],
    invalid: ["Hands unclasped", "Pushing off with the elbows", "Rep did not return to the floor"],
    framing:
      "Side view. Keep the shoulders, elbows, wrists, hips, knees, and ankles visible for the full 45-second attempt.",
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
    objective: "Record the finish time. One phone cannot see the whole course.",
    equipment: ["Marked 800 m or 1.6 km course"],
    procedure: [
      "Under 12 runs 800 m. Athletes 12 and over run 1.6 km.",
      "One attempt.",
      "Enter the finish time. An in-app lap timer comes later.",
    ],
    valid: ["Completed distance"],
    invalid: ["Did not finish"],
    framing: "No single camera view. Enter the finish time.",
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
    const seconds = 45;
    return {
      group,
      label: `${seconds} second window`,
      detail: `${groupName}: one trial of ${seconds} seconds. A rep that breaks form is not counted.`,
    };
  }
  if (code === "endurance") {
    const distance = group === "U-12" ? "800 m" : "1.6 km";
    return {
      group,
      label: distance,
      detail: `${groupName}: one attempt over ${distance}.`,
    };
  }
  if (code === "medicine-ball") {
    const kg = sex === "male" && group === "12+" ? 2 : 1;
    return {
      group,
      label: `${kg} kg ball`,
      detail:
        kg === 2
          ? "Boys 12 and over throw the 2 kg ball."
          : "Girls, and boys under 12, throw the 1 kg ball.",
    };
  }
  return {
    group,
    label: groupName,
    detail: "This test uses the same procedure for every age group.",
  };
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
  if (protocol.code === "height") return String(value);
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
  if (protocol.code === "height") {
    return value >= 30 && value <= 300 ? value : null;
  }
  if (protocol.code === "sit-ups") {
    return Number.isInteger(value) && value >= 0 ? value : null;
  }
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

export function methodLabel(method: Method): string {
  if (method === "ai") return "AI";
  if (method === "demo") return "Demo sample";
  return "Manual";
}
