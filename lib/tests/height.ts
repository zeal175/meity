import { clamp, dist, lineDistance, median } from "../vision/geometry";
import type { Pose, Rect, Vec } from "../vision/types";
import { headCentre, seen } from "./body";
import { scaleFrom, type Calibration } from "./calibration";
import { summarise, vertexFromMask } from "./geom";
import {
  qualityLabel,
  recaptureOutcome,
  type Analyzer,
  type AnalyzerFrame,
  type Check,
  type Coach,
  type Outcome,
  type Painter,
  type TestEvent,
} from "./types";

/**
 * Height, SAI handbook Test 1: barefoot against the wall, heels, buttocks and upper back on it,
 * stretch up, reading at the vertex.
 *
 * Camera: phone level, facing the wall from 2–3 m, at about head height, portrait. Two tape
 * marks at known heights on the wall are tapped once (three marks also correct camera pitch).
 * The athlete stands against the wall beside the marks, so the head is read straight against
 * the wall scale like a stadiometer: no feet or body proportions are needed.
 *
 * The vertex is not a pose landmark. Each reading takes the full model's person mask above the
 * head, snaps it to the strongest edge in the full-resolution frame, and reads it on the wall
 * scale. About 20 readings are taken while the athlete stands correctly and still; the median is
 * reported.
 *
 * Parallax: the vertex sits ~10 cm in front of the wall. If the lens is below the head, the ray
 * through the vertex meets the wall a little higher. With the phone level, the image centre row
 * is the lens height on the wall scale, and the camera distance follows from the wall scale and
 * a typical phone focal length, so the reading is corrected by (w − c)·a / D.
 *
 * Against the wall: the same geometry tells how far the heels are from the wall. A heel standing
 * d cm out from the wall is nearer the lens, so it lands lower on the wall scale than its real
 * height h: the reading is r = c + (h − c)·D / (D − d), which gives d = D·(r − h) / (r − c). Each
 * centimetre of error in the heel's reading moves d by about two, so only a heel clearly away
 * from the wall is told about (offWallCm); with the lens at head height a few centimetres off the
 * wall hardly change the reading.
 *
 * Heels flat: the heel landmark seen from the front is a guess a few centimetres either way, and
 * the floor is extrapolated from the marks, so an absolute "heel above the floor" test called
 * flat heels raised. The heels are instead compared with where they were when the attempt
 * started: rising onto the toes while stretching up is what spoils a reading. A heel that stands
 * still far above the floor (marksOffCm) means the marks' typed values do not match the wall
 * (a mark at the floor left at its 100 cm default, say), and that is said instead.
 *
 * Every frame the posture is checked and the most important problem is shown in plain words
 * (the coach line), with the body part marked on the picture. Readings pause while a problem
 * would spoil them, so a wrong stance gives no number rather than a wrong one.
 */
export const HEIGHT_MODEL = "height-wall-3";

export const HEIGHT = {
  readings: 20,
  minReadings: 8,
  /** Time after start to collect the readings; they pause while the stance is wrong. */
  maxMs: 20_000,
  /**
   * Head-centre movement (cm) from its middle position over 0.6 s that counts as standing still.
   * Measured from the middle rather than the first frame, one jittery landmark does not count as
   * a step: a still athlete with the lite model's jitter stays under it nearly always.
   */
  stillCm: 1.0,
  /** Vertex in front of the wall plane (m). Head half-depth for children and adults. */
  vertexOffsetM: 0.1,
  /** Typical phone main camera: focal length ≈ 0.72 × long side in pixels (26 mm equivalent). */
  focalPerLongSide: 0.72,
  levelDeg: 2.5,
  /** Spread (cm, interquartile) of the readings above which the result is marked low quality. */
  maxSpreadCm: 1.2,
  sampleEveryMs: 140,
  /** Height (cm) of the heel landmark above the floor with the foot flat. */
  heelLiftCm: 3,
  /** Heel landmark further than this (cm) in front of the wall: clearly not against it (a step away). */
  offWallCm: 25,
  /** Heels risen this much (cm on the wall scale) since the attempt started: on the toes. */
  riseCm: 4,
  /** A still heel reading this high (cm) above the floor: the marks' values do not match the wall. */
  marksOffCm: 20,
  /** Shoulders over hips: more than this from upright (degrees) is leaning to one side. */
  leanDeg: 7,
  /** Ear line tilted more than this (degrees). */
  headTiltDeg: 9,
  /** Camera distance limits (m) worked out from the wall scale. */
  nearM: 1.5,
  farM: 4,
  /** Lens more than this (cm) below or above the top of the head. */
  lensOffCm: 35,
  /** Head more than this (cm) to the side of the tape marks. */
  besideMarksCm: 70,
  /** Posture measures are medians over this window (ms). */
  smoothMs: 600,
  /** A new coach line must hold this long before it replaces the one on screen (ms). */
  steadyMs: 350,
} as const;

type ProblemId =
  | "noAthlete"
  | "marksOff"
  | "headCut"
  | "lean"
  | "offWall"
  | "heelsUp"
  | "moving"
  | "notLevel"
  | "lensLow"
  | "lensHigh"
  | "tooNear"
  | "tooFar"
  | "headTilt"
  | "awayFromMarks"
  | "feetHidden";

/** In priority order. Blocking problems pause the readings; the others only lower the quality or are tips. */
const PROBLEMS: Record<ProblemId, { text: string; blocking: boolean; why: string }> = {
  noAthlete: {
    text: "Step in front of the wall, beside the tape marks",
    blocking: true,
    why: "Nobody was seen in front of the wall. Stand beside the tape marks, then measure again.",
  },
  marksOff: {
    text: "The wall marks don't match the floor. Check the height typed for each mark",
    blocking: true,
    why: "The wall marks did not match the floor. Mark the wall again and check the height typed for each mark.",
  },
  headCut: {
    text: "The top of the head is cut off. Move the phone back or raise it",
    blocking: true,
    why: "The top of the head was out of the picture. Move the phone back or raise it, then measure again.",
  },
  lean: {
    text: "Stand up straight, not leaning to one side",
    blocking: true,
    why: "The athlete was leaning to one side. Stand straight, then measure again.",
  },
  offWall: {
    text: "Step back until heels, buttocks and upper back touch the wall",
    blocking: true,
    why: "The heels were away from the wall. Stand with heels, buttocks and upper back on the wall, then measure again.",
  },
  heelsUp: {
    text: "Keep both heels flat on the floor",
    blocking: true,
    why: "The heels came off the floor during the reading. Keep both heels flat, then measure again.",
  },
  moving: {
    text: "Hold still",
    blocking: true,
    why: "The athlete kept moving. Stand still for a few seconds, then measure again.",
  },
  notLevel: { text: "Hold the phone level ({deg}° off)", blocking: false, why: "" },
  lensLow: { text: "Raise the phone to about head height", blocking: false, why: "" },
  lensHigh: { text: "Lower the phone to about head height", blocking: false, why: "" },
  tooNear: { text: "Move the phone back, 2–3 m from the wall", blocking: false, why: "" },
  tooFar: { text: "Bring the phone closer, 2–3 m from the wall", blocking: false, why: "" },
  headTilt: { text: "Keep the head straight, eyes looking ahead", blocking: false, why: "" },
  awayFromMarks: { text: "Stand right beside the tape marks", blocking: false, why: "" },
  feetHidden: { text: "Feet out of view: the wall check needs the heels", blocking: false, why: "" },
};

const ORDER = Object.keys(PROBLEMS) as ProblemId[];

interface Reading {
  t: number;
  cm: number;
  raw: number;
  vertex: Vec;
  heelGap: number | null;
}

interface PostureSample {
  t: number;
  heelGap: number | null;
  /** The heels' reading on the wall scale (cm above the floor, as the marks say). */
  heelCm: number | null;
  lean: number | null;
  tilt: number | null;
}

/** Head width in pixels: ears apart, or half the shoulders. */
function headWidth(pose: Pose): number {
  const k = pose.kp;
  const ears = [k[7], k[8]].filter((p) => p.v > 0.3);
  if (ears.length === 2) return dist(ears[0], ears[1]) * 1.15;
  const shoulderW = seen(k[11], 0.3) && seen(k[12], 0.3) ? dist(k[11], k[12]) : 0;
  return Math.max(shoulderW * 0.5, 12);
}

/** Degrees a line a→b is off vertical (0 = upright). */
function offVertical(a: Vec, b: Vec): number {
  return (Math.atan2(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * 180) / Math.PI;
}

function smoothedValue(samples: PostureSample[], key: "heelGap" | "heelCm" | "lean" | "tilt"): number | null {
  const values = samples.map((s) => s[key]).filter((v): v is number => v != null && Number.isFinite(v));
  if (!values.length) return null;
  return values.length >= 3 ? median(values) : values[values.length - 1];
}

export function createHeight(options: { calibration: Calibration }): Analyzer & { readings(): Reading[]; problem(): string | null } {
  const scale = scaleFrom(options.calibration, ["low", "high", "mid"].filter((id) => id in options.calibration.marks));
  const marks = [options.calibration.marks.low, options.calibration.marks.high].filter(Boolean);
  let startT: number | null = null;
  let finished = false;
  let lastT = 0;
  let athlete: Pose | null = null;
  let lastPreciseAt = -Infinity;
  let level: { pitch: number; roll: number } | null = null;
  let levelSeen = false;
  let levelOkFrames = 0;
  let levelFrames = 0;
  const heads: Array<{ t: number; p: Vec }> = [];
  const posture: PostureSample[] = [];
  const readings: Reading[] = [];
  const events: TestEvent[] = [];
  const pending: TestEvent[] = [];
  let still = false;
  let heelGap: number | null = null;
  let heelCm: number | null = null;
  /** Where the heels read when the attempt started (or first after it): heelsUp is a rise from here. */
  let heelBase: number | null = null;
  let leanNow: number | null = null;
  let tiltNow: number | null = null;
  let feetSeen = false;
  let headCut = false;
  let problems: ProblemId[] = [];
  let shown: ProblemId | null = null;
  let candidate: ProblemId | null = null;
  let candidateSince = 0;
  const blockedMs: Partial<Record<ProblemId, number>> = {};
  let correction = 0;
  let distanceM: number | null = null;
  let frameW = 0;
  let frameH = 0;
  let keyAt: number | null = null;
  let keyVertex: Vec | null = null;

  function readOn(p: Vec): number | null {
    return scale ? scale.valueAt(p) : null;
  }

  /** Lens height on the wall scale: the image centre row, while the phone is level. */
  function lensCm(): number | null {
    if (!frameW) return null;
    return readOn({ x: frameW / 2, y: frameH / 2 });
  }

  /** Camera to wall (cm), from the wall scale at a reading and the typical focal length. */
  function cameraCm(atCm: number): number | null {
    if (!scale || !frameW) return null;
    const pxPerCm = scale.pxPerUnit(atCm);
    if (!(pxPerCm > 0)) return null;
    return (HEIGHT.focalPerLongSide * Math.max(frameW, frameH)) / pxPerCm;
  }

  const tilted = () => levelSeen && !!level && Math.max(level.pitch, level.roll) > HEIGHT.levelDeg;

  /** Parallax correction (cm) for a wall reading w, from the lens height on the wall. */
  function parallax(w: number): number {
    const centre = lensCm();
    const D = cameraCm(w);
    if (centre == null || D == null) return 0;
    const m = D / 100;
    distanceM = Math.round(m * 100) / 100;
    if (!(m > 0.8 && m < 8)) return 0;
    // Only trust the centre row as the lens height when the phone is level.
    if (tilted()) return 0;
    return ((w - centre) * HEIGHT.vertexOffsetM) / m;
  }

  /** The heels' reading on the wall scale, or null when they are not seen. */
  function heelReading(pose: Pose): number | null {
    if (!scale) return null;
    const k = pose.kp;
    const heels = [k[29], k[30]].filter((p) => seen(p, 0.4) && p.y < frameH - 1);
    if (!heels.length) return null;
    return median(heels.map((p) => readOn(p) ?? 0));
  }

  /** Heel landmark distance in front of the wall (cm), or null when the heels or the geometry are unclear. */
  function heelGapNow(r: number | null): number | null {
    if (r == null) return null;
    const c = lensCm();
    const D = cameraCm(r);
    if (c == null || D == null || c - r < 30) return null;
    return (D * (r - HEIGHT.heelLiftCm)) / (r - c);
  }

  const marksOff = () => still && heelCm != null && heelCm > HEIGHT.marksOffCm;
  const heelRise = () => (heelBase != null && heelCm != null ? heelCm - heelBase : null);

  function evaluate(frame: AnalyzerFrame): ProblemId[] {
    const out: ProblemId[] = [];
    if (!athlete || !scale) return ["noAthlete"];
    const k = athlete.kp;
    const roll = level?.roll ?? 0;
    const off = marksOff();
    if (off) out.push("marksOff");
    if (headCut) out.push("headCut");
    if (leanNow != null && leanNow > HEIGHT.leanDeg + roll) out.push("lean");
    if (!off && heelGap != null && heelGap > HEIGHT.offWallCm) out.push("offWall");
    const rise = heelRise();
    if (!off && rise != null && rise > HEIGHT.riseCm) out.push("heelsUp");
    if (!still) out.push("moving");
    if (frame.level && Math.max(frame.level.pitch, frame.level.roll) > HEIGHT.levelDeg) out.push("notLevel");
    const head = headCentre(athlete);
    const topY = head.y - headWidth(athlete) * 0.95;
    const topCm = readOn({ x: head.x, y: topY });
    const c = lensCm();
    if (topCm != null && c != null && !tilted()) {
      if (topCm - c > HEIGHT.lensOffCm) out.push("lensLow");
      else if (c - topCm > HEIGHT.lensOffCm) out.push("lensHigh");
    }
    const D = topCm != null ? cameraCm(topCm) : null;
    if (D != null && D / 100 < HEIGHT.nearM) out.push("tooNear");
    else if (D != null && D / 100 > HEIGHT.farM) out.push("tooFar");
    if (tiltNow != null && tiltNow > HEIGHT.headTiltDeg + roll) out.push("headTilt");
    if (marks.length === 2 && topCm != null) {
      const besidePx = lineDistance(head, marks[0], marks[1]);
      if (besidePx / scale.pxPerUnit(topCm) > HEIGHT.besideMarksCm) out.push("awayFromMarks");
    }
    if (!feetSeen && !seen(k[27], 0.4) && !seen(k[28], 0.4)) out.push("feetHidden");
    return ORDER.filter((id) => out.includes(id));
  }

  const blocking = () => problems.some((id) => PROBLEMS[id].blocking);

  /** The line on screen changes only once a new top problem has held for a moment, so it does not flicker. */
  function steady(t: number) {
    const top = problems[0] ?? null;
    if (top === shown) {
      candidate = null;
      return;
    }
    if (candidate !== top) {
      candidate = top;
      candidateSince = t;
    }
    const worse = top != null && PROBLEMS[top].blocking && (shown == null || !PROBLEMS[shown].blocking);
    if (worse || t - candidateSince >= HEIGHT.steadyMs) {
      shown = top;
      candidate = null;
    }
  }

  function coach(): Coach {
    if (finished) return { id: "done", text: "Done", tone: "good" };
    if (shown) {
      const p = PROBLEMS[shown];
      const deg = level ? Math.round(Math.max(level.pitch, level.roll)) : 0;
      return { id: shown, text: p.text, params: shown === "notLevel" ? { deg } : undefined, tone: p.blocking ? "bad" : "warn" };
    }
    if (startT == null) return { id: "ready", text: "Good position. Press start and stay still", tone: "good" };
    return { id: "reading", text: "Hold still: reading {n} of {total}", params: { n: readings.length, total: HEIGHT.readings }, tone: "good" };
  }

  return {
    start(t) {
      startT = t;
      lastPreciseAt = -Infinity;
      heelBase = heelCm;
    },
    push(frame: AnalyzerFrame) {
      const dt = lastT ? clamp(frame.t - lastT, 0, 200) : 0;
      lastT = frame.t;
      frameW = frame.width;
      frameH = frame.height;
      athlete = frame.athlete;
      if (frame.level) {
        level = frame.level;
        levelSeen = true;
        levelFrames += 1;
        if (Math.max(frame.level.pitch, frame.level.roll) <= HEIGHT.levelDeg) levelOkFrames += 1;
      }
      if (!athlete || !scale) {
        still = false;
        heads.length = 0;
        posture.length = 0;
        heelGap = null;
        heelCm = null;
        leanNow = null;
        tiltNow = null;
        headCut = false;
        feetSeen = false;
      } else {
        const k = athlete.kp;
        const head = headCentre(athlete);
        heads.push({ t: frame.t, p: head });
        while (heads.length && frame.t - heads[0].t > 600) heads.shift();
        const pxPerCm = scale.pxPerUnit(readOn(head) ?? 150);
        // Movement from the window's middle position, so one jittery landmark does not count as moving.
        const mid = heads.length > 3 ? { x: median(heads.map((h) => h.p.x)), y: median(heads.map((h) => h.p.y)) } : null;
        const span = mid ? Math.max(...heads.map((h) => dist(h.p, mid))) / pxPerCm : Infinity;
        still = span <= HEIGHT.stillCm;
        headCut = head.y - headWidth(athlete) * 0.95 < 2;
        feetSeen = [k[29], k[30]].some((p) => seen(p, 0.4) && p.y < frame.height - 1);
        const lean =
          seen(k[11], 0.5) && seen(k[12], 0.5) && seen(k[23], 0.5) && seen(k[24], 0.5)
            ? offVertical({ x: (k[23].x + k[24].x) / 2, y: (k[23].y + k[24].y) / 2 }, { x: (k[11].x + k[12].x) / 2, y: (k[11].y + k[12].y) / 2 })
            : null;
        const tilt = seen(k[7], 0.5) && seen(k[8], 0.5) ? 90 - offVertical(k[7], k[8]) : null;
        const r = heelReading(athlete);
        posture.push({ t: frame.t, heelGap: heelGapNow(r), heelCm: r, lean, tilt });
        while (posture.length && frame.t - posture[0].t > HEIGHT.smoothMs) posture.shift();
        heelGap = smoothedValue(posture, "heelGap");
        heelCm = smoothedValue(posture, "heelCm");
        // Heels unseen when the attempt started: the first clear, still reading after it is the base.
        if (startT != null && heelBase == null && heelCm != null && still) heelBase = heelCm;
        leanNow = smoothedValue(posture, "lean");
        tiltNow = smoothedValue(posture, "tilt");
      }
      problems = evaluate(frame);
      steady(frame.t);

      if (startT == null || finished) return;
      const firstBlock = problems.find((id) => PROBLEMS[id].blocking);
      if (firstBlock) blockedMs[firstBlock] = (blockedMs[firstBlock] ?? 0) + dt;

      const precise = frame.precise;
      if (precise?.pose && precise.mask && athlete && !blocking()) {
        lastPreciseAt = frame.t;
        const ph = headCentre(precise.pose);
        const vertex = vertexFromMask(precise.mask, precise.grey, frame.width, frame.height, ph, headWidth(precise.pose));
        if (vertex && vertex.y > 3) {
          const raw = readOn(vertex);
          if (raw != null && raw > 40 && raw < 260) {
            correction = parallax(raw);
            const cm = raw - correction;
            readings.push({ t: frame.t, cm, raw, vertex, heelGap });
            if (readings.length === HEIGHT.readings) {
              const s = summarise(readings.map((r) => r.cm));
              if (s) {
                const ev = { t: frame.t - startT, kind: "height", label: `Height ${s.median.toFixed(1)} cm`, ok: true, value: Math.round(s.median * 10) / 10 };
                events.push(ev);
                pending.push(ev);
              }
              finished = true;
            }
          }
        }
      }
      if (frame.t - startT > HEIGHT.maxMs) finished = true;
    },
    needsPrecise(t) {
      return startT != null && !finished && !!athlete && !blocking() && t - lastPreciseAt >= HEIGHT.sampleEveryMs;
    },
    preciseGrey(): Rect | null {
      if (!athlete) return null;
      const head = headCentre(athlete);
      const w = headWidth(athlete);
      return { x: head.x - w * 1.2, y: head.y - w * 2.8, w: w * 2.4, h: w * 3.4 };
    },
    view() {
      const s = summarise(readings.map((r) => r.cm));
      const judged = !!athlete && !!scale;
      const roll = level?.roll ?? 0;
      const rise = heelRise();
      const checks: Check[] = [
        { id: "marks", label: "Wall marks match the floor", ok: judged && heelCm != null && still ? !marksOff() : null },
        { id: "wall", label: "Against the wall", ok: judged && heelGap != null && !marksOff() ? heelGap <= HEIGHT.offWallCm : null },
        { id: "heels", label: "Heels down", ok: judged && rise != null ? rise <= HEIGHT.riseCm : null },
        { id: "straight", label: "Standing straight", ok: judged && leanNow != null ? leanNow <= HEIGHT.leanDeg + roll : null },
        { id: "still", label: "Standing still", ok: judged ? still : null },
      ];
      return {
        primary: s ? s.median.toFixed(1) : "—",
        unit: "cm",
        caption: startT == null ? "Back, buttocks and heels on the wall, beside the marks" : finished ? "Done" : "Reading {n} of {total}",
        captionParams: { n: readings.length, total: HEIGHT.readings },
        status: finished ? "done" : startT != null ? "running" : "setup",
        gauge: startT != null ? readings.length / HEIGHT.readings : null,
        cue: null,
        checks,
        coach: coach(),
      };
    },
    drainEvents() {
      return pending.splice(0, pending.length);
    },
    get finished() {
      return finished;
    },
    finish(t): Outcome {
      const duration = startT == null ? 0 : t - startT;
      if (!scale) return recaptureOutcome("The wall marks are missing. Tap both marks again.", HEIGHT_MODEL, duration);
      const values = readings.map((r) => r.cm);
      const s = summarise(values);
      if (!s || s.n < HEIGHT.minReadings) {
        // Say what kept the readings from being taken, if one thing did.
        const worst = (Object.entries(blockedMs) as Array<[ProblemId, number]>).sort((a, b) => b[1] - a[1])[0];
        const reason =
          worst && worst[1] > duration * 0.3
            ? PROBLEMS[worst[0]].why
            : readings.length
              ? "Too few clear readings of the head. Keep the athlete still and the head in view."
              : "The top of the head was not found. Check the light and that the head is against a plain wall.";
        return recaptureOutcome(reason, HEIGHT_MODEL, duration, events);
      }
      const levelShare = levelFrames ? levelOkFrames / levelFrames : null;
      const gaps = readings.map((r) => r.heelGap).filter((g): g is number => g != null);
      const wallChecked = gaps.length >= readings.length / 2;
      let score = 100;
      score *= clamp(1.6 - s.spread / HEIGHT.maxSpreadCm, 0.3, 1);
      score *= clamp(s.n / HEIGHT.readings, 0.5, 1);
      if (!wallChecked) score *= 0.85;
      if (levelShare != null && levelShare < 0.7) score *= 0.75;
      if (scale.residual > 1) score *= 0.8;
      const notes: string[] = [];
      if (!wallChecked) notes.push("The heels were out of view, so standing against the wall was not checked.");
      if (levelShare != null && levelShare < 0.7) notes.push("The phone was not level for much of the reading.");
      if (s.spread > HEIGHT.maxSpreadCm) notes.push("Readings varied; re-measure if this looks off.");
      const value = Math.round(s.median * 10) / 10;
      const best = readings.reduce((a, r) => (Math.abs(r.cm - s.median) < Math.abs(a.cm - s.median) ? r : a), readings[0]);
      keyAt = best.t;
      keyVertex = best.vertex;
      return {
        value,
        validity: "valid",
        invalidReason: null,
        feedback: `Median of ${s.n} readings of the head top against the wall marks, ±${(s.spread / 2).toFixed(1)} cm.${correction ? ` Corrected ${correction > 0 ? "−" : "+"}${Math.abs(correction).toFixed(1)} cm for camera height.` : ""}${notes.length ? ` ${notes.join(" ")}` : ""}`,
        confidence: Math.round(clamp(score, 0, 100)),
        quality: qualityLabel(score),
        events,
        details: {
          readings: s.n,
          spreadCm: Math.round(s.spread * 10) / 10,
          parallaxCm: Math.round(correction * 10) / 10,
          cameraDistanceM: distanceM,
          heelGapCm: gaps.length ? Math.round(median(gaps) * 10) / 10 : null,
          scale: scale.kind,
          levelShare: levelShare == null ? null : Math.round(levelShare * 100) / 100,
        },
        modelVersion: HEIGHT_MODEL,
        durationMs: Math.round(duration),
      };
    },
    draw(painter: Painter) {
      if (!scale) return;
      const low = options.calibration.marks.low;
      const high = options.calibration.marks.high;
      if (low && high) painter.line(low, high, shown === "marksOff" ? "bad" : "warn", shown === "marksOff" ? 4 : 2, true);
      // Mark the body part the coach line is about.
      if (athlete && !finished && shown) {
        const k = athlete.kp;
        if (shown === "offWall" || shown === "heelsUp") {
          for (const heel of [k[29], k[30]]) if (seen(heel, 0.3)) painter.ring(heel, 16, "bad");
        } else if (shown === "lean") {
          const hips = { x: (k[23].x + k[24].x) / 2, y: (k[23].y + k[24].y) / 2 };
          const shoulders = { x: (k[11].x + k[12].x) / 2, y: (k[11].y + k[12].y) / 2 };
          painter.line(hips, shoulders, "bad", 4);
          painter.line(hips, { x: hips.x, y: shoulders.y }, "guide", 2, true);
        } else if (shown === "headTilt" && seen(k[7], 0.3) && seen(k[8], 0.3)) {
          painter.line(k[7], k[8], "warn", 4);
        } else if (shown === "headCut") {
          const head = headCentre(athlete);
          painter.line({ x: head.x - 60, y: 3 }, { x: head.x + 60, y: 3 }, "bad", 4);
        }
      }
      const last = readings[readings.length - 1] ?? null;
      const v = keyVertex ?? last?.vertex ?? null;
      if (v) {
        const onAxis = scale.pointAt(scale.valueAt(v));
        painter.line({ x: v.x - 40, y: v.y }, { x: onAxis.x + 10, y: onAxis.y }, "good", 3);
        painter.dot(v, 5, "good");
        const cm = keyVertex ? summarise(readings.map((r) => r.cm))?.median : last?.cm;
        if (cm != null) painter.label(v, `${cm.toFixed(1)} cm`, "good");
      }
    },
    keyFrameTime() {
      return keyAt;
    },
    readings: () => readings,
    problem: () => problems[0] ?? null,
  };
}
