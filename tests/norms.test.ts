import { describe, expect, it } from "vitest";
import { bandFor, midParentalHeight, percentileRank } from "@/lib/norms";
import type { Athlete } from "@/lib/types";

function athlete(overrides: Partial<Athlete> = {}): Athlete {
  return {
    id: "a1",
    externalId: "AV-1",
    name: "Ananya",
    dob: "2015-04-12",
    sex: "female",
    organisation: "Demo",
    guardianName: "Parent",
    motherHeightCm: 160,
    fatherHeightCm: 170,
    motherHeightSource: "reported",
    fatherHeightSource: "reported",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("norms", () => {
  it("computes mid-parental height", () => {
    expect(midParentalHeight(athlete({ sex: "male" }))?.cm).toBeCloseTo(171.5, 1);
    expect(midParentalHeight(athlete({ sex: "female" }))?.cm).toBeCloseTo(158.5, 1);
    expect(midParentalHeight(athlete({ motherHeightCm: null }))).toBeNull();
  });

  it("ranks percentiles and bands", () => {
    const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const rank = percentileRank(10, values, true);
    expect(rank).toBeGreaterThan(80);
    expect(["Emerging", "Promising", "High potential"]).toContain(bandFor(rank));
  });
});
