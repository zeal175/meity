import { ageYears, getProtocol, pickBest, PROTOCOLS } from "./domain";
import type { Assessment, Athlete, Attempt, DB, Protocol, TestCode } from "./types";

/**
 * Report-card standing. The SAI KHOJ handbook gives the test procedures but no norm tables, so
 * an athlete is compared with the athletes of the same sex and age recorded on this device:
 * the percentile is the share of that group with a lower result (higher, for timed tests),
 * counting ties as half. Bands follow the percentile. Too small a group gives no percentile
 * rather than a misleading one. Demonstration data is never part of a comparison.
 */
export const MIN_COHORT = 10;
export const BANDS = [
  { min: 85, label: "High potential" },
  { min: 50, label: "Promising" },
  { min: 0, label: "Emerging" },
] as const;
export type Band = (typeof BANDS)[number]["label"];

export interface TestResult {
  protocol: Protocol;
  assessment: Assessment;
  /** Best valid attempt of the latest session that has one. */
  attempt: Attempt;
  value: number;
  /** Age in whole years on the day of the result. */
  age: number;
}

export interface Standing {
  /** 0–100, or null when the group is too small. */
  percentile: number | null;
  band: Band | null;
  /** Athletes in the comparison group, this one included. */
  n: number;
  /** "age" when the group is the same age, "age±1" when it had to be widened. */
  basis: "age" | "age±1";
}

/** Each athlete's current result per test: the latest session with a valid result, best attempt in it. */
export function resultIndex(db: DB): Map<string, Map<TestCode, TestResult>> {
  const attemptsBySession = new Map<string, Attempt[]>();
  for (const attempt of db.attempts) {
    const list = attemptsBySession.get(attempt.assessmentId);
    if (list) list.push(attempt);
    else attemptsBySession.set(attempt.assessmentId, [attempt]);
  }
  const athletes = new Map(db.athletes.map((athlete) => [athlete.id, athlete]));
  const sessions = [...db.assessments].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const index = new Map<string, Map<TestCode, TestResult>>();
  for (const assessment of sessions) {
    const athlete = athletes.get(assessment.athleteId);
    const protocol = getProtocol(assessment.testCode);
    if (!athlete || !protocol) continue;
    let byTest = index.get(athlete.id);
    if (!byTest) {
      byTest = new Map();
      index.set(athlete.id, byTest);
    }
    if (byTest.has(protocol.code)) continue; // a newer session already gave the current result
    const best = pickBest(attemptsBySession.get(assessment.id) ?? [], protocol.higherIsBetter);
    if (!best || best.value == null) continue;
    byTest.set(protocol.code, {
      protocol,
      assessment,
      attempt: best,
      value: best.value,
      age: ageYears(athlete.dob, new Date(assessment.capturedAt)),
    });
  }
  return index;
}

export function bandFor(percentile: number): Band {
  return (BANDS.find((band) => percentile >= band.min) ?? BANDS[BANDS.length - 1]).label;
}

/** Mid-rank percentile of `value` among `values` (which include it). */
export function percentileRank(value: number, values: number[], higherIsBetter: boolean): number {
  let below = 0;
  let equal = 0;
  for (const v of values) {
    if (v === value) equal += 1;
    else if (higherIsBetter ? v < value : v > value) below += 1;
  }
  return Math.round((100 * (below + 0.5 * equal)) / Math.max(1, values.length));
}

export function standingFor(
  db: DB,
  index: Map<string, Map<TestCode, TestResult>>,
  athlete: Athlete,
  code: TestCode,
): Standing | null {
  const own = index.get(athlete.id)?.get(code);
  // Height and weight describe the body; they are not ranked.
  if (!own || code === "height" || code === "weight" || own.attempt.method === "demo") return null;
  const group = (spread: number) => {
    const values: number[] = [];
    for (const other of db.athletes) {
      if (other.sex !== athlete.sex) continue;
      const result = index.get(other.id)?.get(code);
      if (!result || result.attempt.method === "demo") continue;
      if (Math.abs(result.age - own.age) <= spread) values.push(result.value);
    }
    return values;
  };
  let values = group(0);
  let basis: Standing["basis"] = "age";
  if (values.length < MIN_COHORT) {
    values = group(1);
    basis = "age±1";
  }
  if (values.length < MIN_COHORT) return { percentile: null, band: null, n: values.length, basis };
  const percentile = percentileRank(own.value, values, own.protocol.higherIsBetter);
  return { percentile, band: bandFor(percentile), n: values.length, basis };
}

/**
 * Mid-parental target height (Tanner): the parents' mean, +6.5 cm for boys and −6.5 cm for
 * girls, about ±8.5 cm. Indicative only, as the handbook says: not a measurement and not a
 * selection criterion.
 */
export function midParentalHeight(athlete: Athlete): { cm: number; rangeCm: number } | null {
  if (athlete.motherHeightCm == null || athlete.fatherHeightCm == null) return null;
  const mean = (athlete.motherHeightCm + athlete.fatherHeightCm) / 2;
  const cm = mean + (athlete.sex === "male" ? 6.5 : -6.5);
  return { cm: Math.round(cm * 10) / 10, rangeCm: 8.5 };
}

/** Battery order: the order of the handbook (and of PROTOCOLS). */
export const BATTERY: TestCode[] = PROTOCOLS.map((protocol) => protocol.code);

/** First test in battery order with no current result, or null when all are done. */
export function nextTest(index: Map<string, Map<TestCode, TestResult>>, athleteId: string): TestCode | null {
  const done = index.get(athleteId);
  return BATTERY.find((code) => !done?.has(code)) ?? null;
}
