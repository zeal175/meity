import { clamp, dist, median } from "../vision/geometry";
import type { Pose, Vec } from "../vision/types";
import { headCentre, seen } from "./body";
import { scaleFrom, type Calibration } from "./calibration";
import { summarise, vertexFromMask } from "./geom";
import { qualityLabel, recaptureOutcome, type Analyzer, type AnalyzerFrame, type Check, type Cue, type Outcome, type TestEvent } from "./types";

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
 * head, snaps it to the strongest edge in the frame, and reads it on the wall scale. About 20
 * readings are taken while the athlete stands still and the median is reported.
 *
 * Parallax: the vertex sits ~10 cm in front of the wall. If the lens is below the head, the ray
 * through the vertex meets the wall a little higher. With the phone level, the image centre row
 * is the lens height on the wall scale, and the camera distance follows from the wall scale and
 * a typical phone focal length, so the reading is corrected by (w − c)·a / D.
 */
export const HEIGHT_MODEL = "height-wall-2";

export const HEIGHT = {
  readings: 20,
  minReadings: 8,
  maxMs: 12_000,
  /** Head-centre movement (cm) over 0.6 s that counts as standing still. */
  stillCm: 1.2,
  /** Vertex in front of the wall plane (m). Head half-depth for children and adults. */
  vertexOffsetM: 0.1,
  /** Typical phone main camera: focal length ≈ 0.72 × long side in pixels (26 mm equivalent). */
  focalPerLongSide: 0.72,
  levelDeg: 2.5,
  /** Spread (cm, interquartile) of the readings above which the result is marked low quality. */
  maxSpreadCm: 1.2,
  sampleEveryMs: 140,
} as const;

interface Reading {
  t: number;
  cm: number;
  raw: number;
  vertex: Vec;
}

export function createHeight(options: { calibration: Calibration }): Analyzer & { readings(): Reading[] } {
  const scale = scaleFrom(options.calibration, ["low", "high", "mid"].filter((id) => id in options.calibration.marks));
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
  const readings: Reading[] = [];
  const events: TestEvent[] = [];
  const pending: TestEvent[] = [];
  let cue: Cue | null = null;
  let still = false;
  let againstWall: boolean | null = null;
  let heelsDown: boolean | null = null;
  let correction = 0;
  let distanceM: number | null = null;
  let frameW = 0;
  let frameH = 0;
  let keyAt: number | null = null;
  let keyVertex: Vec | null = null;

  function say(text: string, tone: Cue["tone"], t: number) {
    cue = { text, tone, at: t };
  }

  function readOn(p: Vec): number | null {
    return scale ? scale.valueAt(p) : null;
  }

  /** Parallax correction (cm) for a wall reading w, from the lens height on the wall. */
  function parallax(w: number): number {
    if (!scale || !frameW) return 0;
    const centre = readOn({ x: frameW / 2, y: frameH / 2 });
    if (centre == null) return 0;
    const pxPerCm = scale.pxPerUnit(w);
    const focal = HEIGHT.focalPerLongSide * Math.max(frameW, frameH);
    const D = focal / (100 * pxPerCm);
    distanceM = Math.round(D * 100) / 100;
    if (!(D > 0.8 && D < 8)) return 0;
    // Only trust the centre row as the lens height when the phone is level.
    if (levelSeen && level && Math.max(level.pitch, level.roll) > HEIGHT.levelDeg) return 0;
    return ((w - centre) * HEIGHT.vertexOffsetM) / D;
  }

  return {
    start(t) {
      startT = t;
      lastPreciseAt = -Infinity;
      say("Stand tall, heels down, look straight ahead", "info", t);
    },
    push(frame: AnalyzerFrame) {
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
        return;
      }
      const k = athlete.kp;
      const head = headCentre(athlete);
      heads.push({ t: frame.t, p: head });
      while (heads.length && frame.t - heads[0].t > 600) heads.shift();
      const pxPerCm = scale.pxPerUnit(readOn(head) ?? 150);
      const span = heads.length > 3 ? Math.max(...heads.map((h) => dist(h.p, heads[0].p))) / pxPerCm : Infinity;
      still = span <= HEIGHT.stillCm;

      // Heels at the wall read ~0–5 cm on the wall scale; standing out from the wall reads below zero.
      const heels = [k[29], k[30]].filter((p) => seen(p, 0.4));
      if (heels.length) {
        const heelCm = median(heels.map((p) => readOn(p) ?? 0));
        againstWall = heelCm > -8;
        heelsDown = heelCm < 7;
      }

      if (startT == null || finished) return;
      const precise = frame.precise;
      if (precise?.pose && precise.mask) {
        lastPreciseAt = frame.t;
        const pk = precise.pose.kp;
        const ph = headCentre(precise.pose);
        const ears = [pk[7], pk[8]].filter((p) => p.v > 0.3);
        const shoulderW = seen(pk[11], 0.3) && seen(pk[12], 0.3) ? dist(pk[11], pk[12]) : 0;
        const headW = ears.length === 2 ? dist(ears[0], ears[1]) * 1.15 : Math.max(shoulderW * 0.5, 12);
        const vertex = vertexFromMask(precise.mask, precise.grey, frame.width, frame.height, ph, headW);
        if (vertex) {
          const raw = readOn(vertex);
          if (raw != null && raw > 40 && raw < 260) {
            correction = parallax(raw);
            const cm = raw - correction;
            readings.push({ t: frame.t, cm, raw, vertex });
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
      if (!still && readings.length < HEIGHT.readings) say("Stand still against the wall", "warn", frame.t);
    },
    needsPrecise(t) {
      return startT != null && !finished && !!athlete && still && t - lastPreciseAt >= HEIGHT.sampleEveryMs;
    },
    view(t) {
      const s = summarise(readings.map((r) => r.cm));
      const checks: Check[] = [
        { id: "athlete", label: "Athlete in view", ok: !!athlete },
        { id: "wall", label: "Against the wall", ok: athlete ? againstWall : null },
        { id: "heels", label: "Heels down", ok: athlete ? heelsDown : null },
        { id: "still", label: "Standing still", ok: athlete ? still : null },
      ];
      return {
        primary: s ? s.median.toFixed(1) : "—",
        unit: "cm",
        caption: startT == null ? "Back, buttocks and heels on the wall, beside the marks" : finished ? "Done" : "Reading {n} of {total}",
        captionParams: { n: readings.length, total: HEIGHT.readings },
        status: finished ? "done" : startT != null ? "running" : "setup",
        gauge: startT != null ? readings.length / HEIGHT.readings : null,
        cue: cue && t - cue.at < 1600 ? cue : null,
        checks,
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
        return recaptureOutcome(
          readings.length ? "Too few clear readings of the head. Keep the athlete still and the head in view." : "The top of the head was not found. Check the light and that the head is against a plain wall.",
          HEIGHT_MODEL,
          duration,
          events,
        );
      }
      const levelShare = levelFrames ? levelOkFrames / levelFrames : null;
      let score = 100;
      score *= clamp(1.6 - s.spread / HEIGHT.maxSpreadCm, 0.3, 1);
      score *= clamp(s.n / HEIGHT.readings, 0.5, 1);
      if (againstWall === false) score *= 0.6;
      if (heelsDown === false) score *= 0.7;
      if (levelShare != null && levelShare < 0.7) score *= 0.75;
      if (scale.residual > 1) score *= 0.8;
      const notes: string[] = [];
      if (againstWall === false) notes.push("The heels looked away from the wall; parallax may add error.");
      if (heelsDown === false) notes.push("Heels may have been raised.");
      if (levelShare != null && levelShare < 0.7) notes.push("The phone was not level for much of the reading.");
      if (s.spread > HEIGHT.maxSpreadCm) notes.push("Readings varied; re-measure if this looks off.");
      const value = Math.round(s.median * 10) / 10;
      const best = readings.reduce((a, r) => (Math.abs(r.cm - s.median) < Math.abs(a.cm - s.median) ? r : a), readings[0]);
      keyAt = best.t;
      keyVertex = best.vertex;
      return {
        value,
        validity: againstWall === false ? "invalid" : "valid",
        invalidReason: againstWall === false ? "Not standing against the wall" : null,
        feedback: `Median of ${s.n} readings of the head top against the wall marks, ±${(s.spread / 2).toFixed(1)} cm.${correction ? ` Corrected ${correction > 0 ? "−" : "+"}${Math.abs(correction).toFixed(1)} cm for camera height.` : ""}${notes.length ? ` ${notes.join(" ")}` : ""}`,
        confidence: Math.round(clamp(score, 0, 100)),
        quality: qualityLabel(score),
        events,
        details: {
          readings: s.n,
          spreadCm: Math.round(s.spread * 10) / 10,
          parallaxCm: Math.round(correction * 10) / 10,
          cameraDistanceM: distanceM,
          scale: scale.kind,
          levelShare: levelShare == null ? null : Math.round(levelShare * 100) / 100,
        },
        modelVersion: HEIGHT_MODEL,
        durationMs: Math.round(duration),
      };
    },
    draw(painter) {
      if (!scale) return;
      const low = options.calibration.marks.low;
      const high = options.calibration.marks.high;
      if (low && high) painter.line(low, high, "warn", 2, true);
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
  };
}
