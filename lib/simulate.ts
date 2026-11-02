import { MODEL_VERSION } from "./domain";
import type { Draft, Protocol } from "./types";

/**
 * Stand-in for the on-device pipeline: detect, pose, measure, validate.
 * The draft shape is what a real engine should return. This build does not
 * read video pixels. A recording under two seconds is rejected outright.
 */

const RANGE: Partial<Record<Protocol["code"], [number, number]>> = {
  "sit-reach": [14, 42],
  "broad-jump": [130, 220],
  "sprint-30": [4.6, 6.4],
  "sit-ups": [10, 36],
};

const VALID_FEEDBACK: Partial<Record<Protocol["code"], string>> = {
  "sit-reach": "Knees stayed extended and the reach was held.",
  "broad-jump": "Two-foot take-off and landing, with the feet starting behind the line.",
  "sprint-30": "Standing start, and the torso crossed the finish while in view.",
  "sit-ups": "Hands stayed clasped, elbows met the knees, and each counted rep returned to the floor.",
};

function unit(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967296;
}

export function simulateAttempt(options: {
  protocol: Protocol;
  seed: string;
  elapsedMs: number;
  variantLabel: string;
}): Draft {
  const { protocol, seed, elapsedMs, variantLabel } = options;
  if (elapsedMs < 2000) {
    return {
      value: null,
      confidence: 28,
      validity: "recapture",
      method: "ai",
      invalidReason: "Recording was too short to measure.",
      feedback: "Record the attempt again, or enter the result manually.",
      modelVersion: MODEL_VERSION,
      durationMs: elapsedMs,
    };
  }

  const range = RANGE[protocol.code];
  if (!range) {
    return {
      value: null,
      confidence: 0,
      validity: "recapture",
      method: "ai",
      invalidReason: "This test is not measured in this build.",
      feedback: "Enter the result manually.",
      modelVersion: MODEL_VERSION,
      durationMs: elapsedMs,
    };
  }

  const raw = range[0] + unit(seed) * (range[1] - range[0]);
  const factor = 10 ** protocol.precision;
  const value = Math.round(raw * factor) / factor;
  const confidence = 76 + Math.round(unit(`${seed}:c`) * 18);
  const feedback =
    protocol.code === "sit-ups"
      ? `Counted reps inside the ${variantLabel.toLowerCase()}.`
      : (VALID_FEEDBACK[protocol.code] ?? "Attempt met the visible protocol checks.");

  return {
    value,
    confidence,
    validity: "valid",
    method: "ai",
    invalidReason: null,
    feedback,
    modelVersion: MODEL_VERSION,
    durationMs: elapsedMs,
  };
}
