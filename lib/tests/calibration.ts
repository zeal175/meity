import { makeLineScale, type LineScale } from "../vision/geometry";
import type { Vec } from "../vision/types";

/** One tap (a tape mark with its reading) or two taps (the two ends of a line on the ground). */
export interface CalibrationStep {
  id: string;
  kind: "mark" | "line";
  /** Shown while waiting for the tap. Lines get "near end" / "far end" appended by the UI. */
  prompt: string;
  /** Short tag drawn next to the mark or line. */
  tag: string;
  /** Default reading in centimetres (marks only). */
  value?: number;
  /** The coach can change the reading before confirming. */
  editable?: boolean;
  /** Display unit for the reading. Stored values are always centimetres. */
  unit?: "cm" | "m";
}

export interface MarkPoint extends Vec {
  value: number;
}

export interface LinePoints {
  a: Vec;
  b: Vec;
}

export interface Calibration {
  marks: Record<string, MarkPoint>;
  lines: Record<string, LinePoints>;
  /** Frame size the taps were made on; a different size (phone rotated) invalidates them. */
  width: number;
  height: number;
}

export function emptyCalibration(width = 0, height = 0): Calibration {
  return { marks: {}, lines: {}, width, height };
}

export function isComplete(steps: CalibrationStep[], cal: Calibration): boolean {
  return steps.every((s) => (s.kind === "mark" ? s.id in cal.marks : s.id in cal.lines));
}

/** Scale through every mark of the given ids (2 → linear, 3 → perspective-corrected). */
export function scaleFrom(cal: Calibration, ids: string[]): LineScale | null {
  const marks = ids.map((id) => cal.marks[id]).filter(Boolean);
  return makeLineScale(marks.map((m) => ({ x: m.x, y: m.y, value: m.value })));
}

export function formatReading(value: number, unit: "cm" | "m" = "cm"): string {
  return unit === "m" ? `${(value / 100).toFixed(2)} m` : `${Math.round(value * 10) / 10} cm`;
}
