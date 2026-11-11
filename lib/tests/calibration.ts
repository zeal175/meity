import type { StoredAnchor } from "../vision/anchor";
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
  /** Small crops of the picture at the marks, for finding them again (lib/vision/anchor.ts). */
  anchors?: Record<string, StoredAnchor>;
}

export function emptyCalibration(width = 0, height = 0): Calibration {
  return { marks: {}, lines: {}, width, height };
}

/** The anchor name of a mark or of one end of a line. */
export const markKey = (id: string) => `m:${id}`;
export const lineKey = (id: string, end: "a" | "b") => `l:${id}:${end}`;

/** The same marks moved to where `where` says they are now. A point it does not know stays put. */
export function calibrationAt(cal: Calibration, where: (key: string) => Vec | null): Calibration {
  const marks: Calibration["marks"] = {};
  for (const [id, mark] of Object.entries(cal.marks)) marks[id] = { ...mark, ...(where(markKey(id)) ?? {}) };
  const lines: Calibration["lines"] = {};
  for (const [id, line] of Object.entries(cal.lines)) {
    lines[id] = { a: where(lineKey(id, "a")) ?? line.a, b: where(lineKey(id, "b")) ?? line.b };
  }
  return { ...cal, marks, lines };
}

/** The calibration without the marks and lines these anchors belong to. */
export function dropPoints(cal: Calibration, keys: string[]): Calibration {
  const marks = { ...cal.marks };
  const lines = { ...cal.lines };
  for (const key of keys) {
    const [kind, id] = key.split(":");
    if (kind === "m") delete marks[id];
    if (kind === "l") delete lines[id];
  }
  return { ...cal, marks, lines };
}

/** The furthest any point differs between two versions of the same calibration, in video pixels. */
export function calibrationShift(a: Calibration, b: Calibration): number {
  let most = 0;
  const gap = (p: Vec, q: Vec) => {
    most = Math.max(most, Math.hypot(p.x - q.x, p.y - q.y));
  };
  for (const [id, mark] of Object.entries(a.marks)) if (b.marks[id]) gap(mark, b.marks[id]);
  for (const [id, line] of Object.entries(a.lines)) {
    if (!b.lines[id]) continue;
    gap(line.a, b.lines[id].a);
    gap(line.b, b.lines[id].b);
  }
  return most;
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
