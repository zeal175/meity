import { describe, expect, it } from "vitest";
import {
  ageGroup,
  ageYears,
  bodyMassIndex,
  formatMeasurement,
  getProtocol,
  isMinor,
  parseMeasurement,
  resolveVariant,
} from "@/lib/domain";

const today = new Date(2026, 10, 2);

describe("domain age and BMI helpers", () => {
  it("computes ages and groups", () => {
    expect(ageYears("2015-04-12", today)).toBe(11);
    expect(ageGroup("2015-04-12", today)).toBe("U-12");
    expect(isMinor("2015-04-12", today)).toBe(true);
    expect(ageGroup("2012-09-03", today)).toBe("12+");
    expect(isMinor("2008-01-20", today)).toBe(false);
  });

  it("resolves handbook variants", () => {
    expect(resolveVariant("sit-ups", "2015-04-12", "female", today).windowMs).toBe(45000);
    expect(resolveVariant("endurance", "2015-04-12", "female", today).distanceM).toBe(800);
    expect(resolveVariant("medicine-ball", "2015-04-12", "female", today).ballKg).toBe(1);
    expect(resolveVariant("medicine-ball", "2015-04-12", "male", today).ballKg).toBe(2);
  });

  it("formats and parses measurements", () => {
    const protocol = getProtocol("height");
    expect(protocol?.unit).toBe("cm");
    expect(formatMeasurement(142.36, protocol!)).toMatch(/142/);
    expect(parseMeasurement("142.4", protocol!)).toBeCloseTo(142.4, 1);
  });

  it("computes BMI", () => {
    expect(bodyMassIndex(150, 45)).toBeCloseTo(20, 0);
    expect(bodyMassIndex(0, 45)).toBeNull();
  });
});
