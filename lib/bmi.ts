import { ageMonths, bodyMassIndex } from "./domain";
import type { Sex } from "./types";
import { WHO_BMI_FOR_AGE } from "./who-bmi";

/**
 * BMI category for the report card.
 * - 5–19 years: WHO 2007 BMI-for-age z-score (LMS method) from the WHO table in lib/who-bmi.ts.
 *   Severe thinness < −3 SD, thinness < −2 SD, overweight > +1 SD, obesity > +2 SD.
 * - 19 years and over: the lower Asian cut-offs used in India (23 and 25 kg/m²).
 */
export interface BmiReading {
  bmi: number;
  category: string;
  /** How the category was decided, for the report footnote. */
  basis: string;
  z: number | null;
}

export function bmiForAgeZ(bmi: number, months: number, sex: Sex): number | null {
  const table = WHO_BMI_FOR_AGE?.[sex];
  if (!table || !table.length) return null;
  const first = table[0][0];
  const last = table[table.length - 1][0];
  if (months < first || months > last) return null;
  // Rows are one per month; interpolate between neighbours for safety.
  let lo = table[0];
  let hi = table[table.length - 1];
  for (let i = 0; i < table.length - 1; i++) {
    if (table[i][0] <= months && table[i + 1][0] >= months) {
      lo = table[i];
      hi = table[i + 1];
      break;
    }
  }
  const f = hi[0] === lo[0] ? 0 : (months - lo[0]) / (hi[0] - lo[0]);
  const L = lo[1] + (hi[1] - lo[1]) * f;
  const M = lo[2] + (hi[2] - lo[2]) * f;
  const S = lo[3] + (hi[3] - lo[3]) * f;
  const z = Math.abs(L) < 1e-6 ? Math.log(bmi / M) / S : (Math.pow(bmi / M, L) - 1) / (L * S);
  // WHO restricts the LMS curve beyond ±3 SD; use the linear extension it recommends.
  if (z > 3) {
    const sd3 = M * Math.pow(1 + L * S * 3, 1 / L);
    const sd2 = M * Math.pow(1 + L * S * 2, 1 / L);
    return 3 + (bmi - sd3) / (sd3 - sd2);
  }
  if (z < -3) {
    const sd3n = M * Math.pow(1 + L * S * -3, 1 / L);
    const sd2n = M * Math.pow(1 + L * S * -2, 1 / L);
    return -3 + (bmi - sd3n) / (sd2n - sd3n);
  }
  return z;
}

export function bmiReading(heightCm: number, weightKg: number, dob: string, sex: Sex, today = new Date()): BmiReading | null {
  const bmi = bodyMassIndex(heightCm, weightKg);
  if (bmi == null) return null;
  const months = ageMonths(dob, today);
  if (months >= 19 * 12) {
    const category = bmi < 18.5 ? "Underweight" : bmi < 23 ? "Normal" : bmi < 25 ? "Overweight" : "Obese";
    return { bmi, category, basis: "Adult cut-offs for India (23 / 25)", z: null };
  }
  if (months < 61) return { bmi, category: "Under 5: use WHO growth standards", basis: "", z: null };
  const z = bmiForAgeZ(bmi, months, sex);
  if (z == null) return { bmi, category: "BMI-for-age table not installed", basis: "WHO 2007 reference needed", z: null };
  const category = z < -3 ? "Severe thinness" : z < -2 ? "Thinness" : z <= 1 ? "Normal" : z <= 2 ? "Overweight" : "Obesity";
  return { bmi, category, basis: `WHO 2007 BMI-for-age, z ${z >= 0 ? "+" : ""}${z.toFixed(1)}`, z };
}
