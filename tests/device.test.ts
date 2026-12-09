import { describe, expect, it } from "vitest";
import { cameraConstraints, classifyDevice, motionThreshold, poseBudget } from "@/lib/device";

describe("device helpers", () => {
  it("classifies profiles safely", () => {
    const device = classifyDevice({ ua: "Mozilla/5.0", cores: 4, memoryGb: 4 });
    expect(device.poseFps).toBeGreaterThan(0);
    expect(typeof device.tier).toBe("string");
  });

  it("exposes camera constraints and budgets", () => {
    const device = classifyDevice({ ua: "Mozilla/5.0 (Linux; Android 14)", cores: 8, memoryGb: 6 });
    expect(cameraConstraints(device).video).toBeTruthy();
    expect(poseBudget(device).intervalMs).toBeGreaterThan(0);
    expect(motionThreshold(poseBudget(device).intervalMs)).toBeGreaterThan(0);
  });
});
