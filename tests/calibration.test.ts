import { describe, expect, it } from "vitest";
import { emptyCalibration, formatReading, isComplete, markKey, type CalibrationStep } from "@/lib/tests/calibration";

describe("calibration", () => {
  it("starts empty and incomplete", () => {
    const cal = emptyCalibration();
    const steps: CalibrationStep[] = [
      { id: "top", kind: "mark", prompt: "Top", tag: "T", value: 200 },
      { id: "bottom", kind: "mark", prompt: "Bottom", tag: "B", value: 100 },
    ];
    expect(isComplete(steps, cal)).toBe(false);
  });

  it("builds stable mark keys and formats readings", () => {
    expect(markKey("top")).toBe("m:top");
    expect(formatReading(12.34, "cm")).toMatch(/12/);
  });
});
