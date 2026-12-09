import { describe, expect, it } from "vitest";
import { median } from "@/lib/vision/speed";

describe("measure helpers", () => {
  it("computes median for odd and even samples", () => {
    expect(median([1, 3, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(Number.isNaN(median([]))).toBe(true);
  });
});
