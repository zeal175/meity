import { describe, expect, it } from "vitest";
import { formatGeo } from "@/lib/geo";

describe("geo", () => {
  it("formats coordinates when present", () => {
    expect(formatGeo({ lat: 12.97, lon: 77.59, accuracy: 5, at: new Date().toISOString() })).toMatch(/12\.9700/);
  });
});
