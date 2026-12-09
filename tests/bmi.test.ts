import { describe, expect, it } from "vitest";
import { bmiReading } from "@/lib/bmi";

describe("bmiReading", () => {
  it("classifies adult BMI with India cut-offs", () => {
    const reading = bmiReading(170, 58, "1990-01-01", "male", new Date(2026, 0, 1));
    expect(reading).not.toBeNull();
    expect(reading!.category).toBe("Normal");
    expect(reading!.basis).toMatch(/India/);
  });

  it("returns null for invalid inputs", () => {
    expect(bmiReading(0, 70, "1990-01-01", "male")).toBeNull();
  });
});
