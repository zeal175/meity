import { describe, expect, it } from "vitest";
import { TESTS } from "./protocol";
import {
  activeConsent,
  ageBand,
  ageInYears,
  bestTrial,
  canAddTrial,
  consentAllowsAssessment,
  enduranceMetres,
  formatMedicineBall,
  formatSeconds,
  formatValue,
  getTest,
  isMinor,
  maxAttempts,
  medicineBallKg,
  parseNumber,
  reachDifference,
  roundTo,
  sitUpSeconds,
  valueAllowed,
  variantLabel,
} from "./protocol";
import type { Consent, ScoredTrial } from "./types";

const on = new Date(2026, 10, 1);

function trial(partial: Partial<ScoredTrial> & Pick<ScoredTrial, "value" | "validity">): ScoredTrial {
  return {
    reasons: [],
    faultGrant: false,
    ...partial,
  };
}

describe("the battery", () => {
  it("has the ten SAI tests in protocol order", () => {
    expect(TESTS.map((test) => [test.number, test.id, test.baseAttempts])).toEqual([
      [1, "height", 1],
      [2, "weight", 1],
      [3, "sit-and-reach", 3],
      [4, "vertical-jump", 3],
      [5, "broad-jump", 3],
      [6, "medicine-ball", 2],
      [7, "sprint-30", 2],
      [8, "shuttle", 2],
      [9, "sit-ups", 1],
      [10, "endurance", 1],
    ]);
  });
});

describe("age and variants", () => {
  it("treats the 12th birthday as 12 and over", () => {
    expect(ageInYears("2014-11-01", on)).toBe(12);
    expect(ageBand("2014-11-01", on)).toBe("12+");
    expect(ageBand("2014-11-02", on)).toBe("U12");
  });

  it("treats someone as an adult on their 18th birthday", () => {
    expect(isMinor("2008-11-01", on)).toBe(false);
    expect(isMinor("2008-11-02", on)).toBe(true);
  });

  it("chooses the medicine ball, sit-up window, and run from age and sex", () => {
    expect(medicineBallKg("female", "12+")).toBe(1);
    expect(medicineBallKg("female", "U12")).toBe(1);
    expect(medicineBallKg("male", "U12")).toBe(1);
    expect(medicineBallKg("male", "12+")).toBe(2);
    expect(sitUpSeconds("U12")).toBe(30);
    expect(sitUpSeconds("12+")).toBe(45);
    expect(enduranceMetres("U12")).toBe(800);
    expect(enduranceMetres("12+")).toBe(1600);
  });

  it("describes the variant the athlete will actually run", () => {
    expect(variantLabel("sit-ups", { sex: "male", dob: "2015-01-01" }, on)).toBe(
      "30 second window · Under 12",
    );
    expect(variantLabel("endurance", { sex: "female", dob: "2012-01-01" }, on)).toBe(
      "1.6 km · 12 and over",
    );
    expect(variantLabel("medicine-ball", { sex: "male", dob: "2012-01-01" }, on)).toBe(
      "2 kg ball · boy, 12 and over",
    );
    expect(variantLabel("height", { sex: "female", dob: "2012-01-01" }, on)).toBeNull();
  });
});

describe("scoring", () => {
  it("keeps the best distance and the fastest time, and drops invalid trials", () => {
    const jump = getTest("broad-jump");
    const sprint = getTest("sprint-30");
    expect(
      bestTrial(jump, [
        trial({ value: 140, validity: "valid" }),
        trial({ value: 180, validity: "invalid" }),
        trial({ value: 155, validity: "valid" }),
      ])?.value,
    ).toBe(155);
    expect(
      bestTrial(sprint, [
        trial({ value: 5.4, validity: "valid" }),
        trial({ value: 4.9, validity: "invalid" }),
        trial({ value: 5.1, validity: "valid" }),
      ])?.value,
    ).toBe(5.1);
    expect(bestTrial(jump, [trial({ value: 10, validity: "invalid" })])).toBeNull();
  });

  it("allows a third medicine-ball trial only after a fault", () => {
    const test = getTest("medicine-ball");
    const valid = [trial({ value: 400, validity: "valid" }), trial({ value: 420, validity: "valid" })];
    expect(maxAttempts(test, valid)).toBe(2);
    expect(canAddTrial(test, valid)).toBe(false);
    const faulted = [
      trial({ value: null, validity: "invalid", faultGrant: true, reasons: ["fault"] }),
      trial({ value: 410, validity: "valid" }),
    ];
    expect(maxAttempts(test, faulted)).toBe(3);
    expect(canAddTrial(test, faulted)).toBe(true);
    expect(canAddTrial(test, [...faulted, trial({ value: 430, validity: "valid" })])).toBe(false);
  });

  it("allows one sit-up retrial only after an unfair trial", () => {
    const test = getTest("sit-ups");
    expect(canAddTrial(test, [])).toBe(true);
    expect(canAddTrial(test, [trial({ value: 20, validity: "valid" })])).toBe(false);
    expect(
      canAddTrial(test, [trial({ value: 8, validity: "invalid", reasons: ["unfair"] })]),
    ).toBe(true);
  });

  it("computes vertical jump as jump reach minus standing reach", () => {
    expect(reachDifference(200, 248)).toBe(48);
    expect(reachDifference(200, 200)).toBeNull();
    expect(reachDifference(200, 190)).toBeNull();
  });

  it("rounds and rejects empty or zero readings except a sit-up score of zero", () => {
    expect(roundTo(4.16, 1)).toBe(4.2);
    expect(parseNumber(" 45,2 ")).toBe(45.2);
    expect(parseNumber("")).toBeNull();
    expect(valueAllowed(getTest("weight"), 0)).toBe(false);
    expect(valueAllowed(getTest("sit-ups"), 0)).toBe(true);
    expect(valueAllowed(getTest("sit-ups"), 12.5)).toBe(false);
  });

  it("formats the units a teacher reads back", () => {
    expect(formatMedicineBall(435)).toBe("4 m 35 cm");
    expect(formatSeconds(5.4)).toBe("5.4 s");
    expect(formatSeconds(180.5)).toBe("3:00.5");
    expect(formatValue(getTest("weight"), 45.16)).toBe("45.2 kg");
    expect(formatValue(getTest("sit-ups"), 21)).toBe("21 reps");
  });
});

describe("consent", () => {
  const base: Consent = {
    id: "c1",
    athleteId: "a1",
    grantedBy: "Parent",
    scopes: { capture: true, storage: true, analysis: true, sharing: false },
    grantedAt: "2026-11-01T00:00:00.000Z",
    revokedAt: null,
  };

  it("uses the latest consent and blocks a revoked or incomplete grant", () => {
    const older: Consent = { ...base, id: "old", grantedAt: "2026-01-01T00:00:00.000Z", revokedAt: "2026-02-01T00:00:00.000Z" };
    expect(activeConsent([older, base], "a1")?.id).toBe("c1");
    expect(consentAllowsAssessment(base)).toBe(true);
    expect(consentAllowsAssessment({ ...base, revokedAt: "2026-11-02T00:00:00.000Z" })).toBe(false);
    expect(consentAllowsAssessment({ ...base, scopes: { ...base.scopes, analysis: false } })).toBe(false);
    expect(consentAllowsAssessment(null)).toBe(false);
  });
});
