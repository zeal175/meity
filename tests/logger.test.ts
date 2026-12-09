import { describe, expect, it } from "vitest";
import { logger, trackError } from "@/lib/logger";

describe("logger", () => {
  it("records events in memory", () => {
    const before = logger.recent().length;
    logger.info("unit-test-info", { ok: true });
    trackError("unit-test-error", new Error("boom"), { where: "test" });
    const recent = logger.recent();
    expect(recent.length).toBeGreaterThanOrEqual(before + 2);
    expect(recent.some((e) => e.message === "unit-test-info")).toBe(true);
    expect(recent.some((e) => e.level === "error" && e.message === "unit-test-error")).toBe(true);
  });

  it("accepts a custom sink", () => {
    const seen: string[] = [];
    logger.setSink((event) => seen.push(event.message));
    logger.warn("sink-check");
    logger.setSink(null);
    expect(seen).toContain("sink-check");
  });
});
