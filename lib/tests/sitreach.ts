import { add, angleAt, clamp, dist, len, quantile, scale as scaleVec, sub, unit } from "../vision/geometry";
import type { Pose, SegMask, Vec } from "../vision/types";
import { seen, sideOf, SideLock } from "./body";
import { scaleFrom, type Calibration } from "./calibration";
import { fingertip, HAND_PER_STATURE, maskValue, spread1090, summarise } from "./geom";
import { qualityLabel, recaptureOutcome, type Analyzer, type AnalyzerFrame, type Check, type Cue, type Outcome, type TestEvent } from "./types";

/**
 * Sit and reach, SAI handbook Test 3: tape 0–53 cm between the legs with 23 cm on the heel line,
 * knees fully extended, palms down with fingertips aligned, reach slowly and hold the furthest
 * point for 2 seconds. The reading at the fingertips is the score (no ±23 adjustment).
 *
 * Camera: side view, phone about 1 m up and 2 m away, tilted down so the tape between the legs
 * is visible past the near leg; landscape. Two tape readings are tapped once.
 *
 * The fingertip is not a landmark (BlazePose stops at the knuckle). Live, it is extrapolated from
 * the forearm and palm with a hand length from the athlete's stature. During a steady hold, the
 * full model's person mask is followed along the hand to where the fingers end, which removes
 * the hand-length guess. A hold is any 2-second stretch whose readings all sit within 1.5 cm; a
 * slow creep forward does not qualify. The score is the furthest such hold.
 */
export const REACH_MODEL = "reach-hold-3";

export const REACH = {
  holdMs: 2000,
  /** Fingertip range (cm) allowed within the hold. */
  holdBandCm: 1.5,
  /** Drop below the best hold (cm) that means the athlete is coming back. */
  returnCm: 3,
  kneeMinDeg: 160,
  preciseEveryMs: 220,
  /** Middle finger beyond the index knuckle as a share of hand length. */
  fingerShare: 0.54,
  /** A hold that lasts this long ends the attempt. */
  doneAfterMs: 3500,
} as const;

interface Sample {
  t: number;
  cm: number;
  knee: number | null;
}

interface Hold {
  start: number;
  end: number;
  value: number;
  maskReads: number;
  /** Full-model frames looked at during the hold, whether or not the fingertips were found. */
  maskTries: number;
  kneeMin: number | null;
  spread: number | null;
}

export function createSitReach(options: { calibration: Calibration; heightCm: number | null }): Analyzer {
  const scale = scaleFrom(options.calibration, ["a", "b"]);
  const lock = new SideLock();
  let startT: number | null = null;
  let finished = false;
  let athlete: Pose | null = null;
  let lastSeen = -Infinity;
  const samples: Sample[] = [];
  const preciseReads: Array<{ t: number; cm: number; tip: Vec }> = [];
  const preciseTries: number[] = [];
  let best: Hold | null = null;
  let current: Hold | null = null;
  let peakCm = -Infinity;
  let lastPrecise = -Infinity;
  let lastTip: Vec | null = null;
  let keyAt: number | null = null;
  let keyTip: Vec | null = null;
  let cue: Cue | null = null;
  const events: TestEvent[] = [];
  const pending: TestEvent[] = [];
  let kneeNow: number | null = null;
  let frames = 0;
  let seenFrames = 0;
  let announced = false;

  function handLenPx(at: Vec): number | null {
    if (!scale || !options.heightCm) return null;
    return HAND_PER_STATURE * options.heightCm * scale.pxPerUnit(scale.valueAt(at));
  }

  function liteTip(pose: Pose, t: number): { tip: Vec; knee: number | null } | null {
    const side = lock.update(pose, t);
    const s = sideOf(pose, side);
    if (!seen(s.wrist, 0.35) || !seen(s.index, 0.3)) return null;
    const tip = fingertip(seen(s.elbow, 0.35) ? s.elbow : null, s.wrist, s.index, handLenPx(s.wrist));
    const knee = seen(s.hip, 0.4) && seen(s.knee, 0.4) && seen(s.ankle, 0.4) ? angleAt(s.hip, s.knee, s.ankle) : null;
    return { tip, knee };
  }

  /** Follows the person mask from the knuckle along the hand to the end of the fingers. */
  function maskTip(pose: Pose, mask: SegMask, w: number, h: number): Vec | null {
    const s = sideOf(pose, lock.current ?? "left");
    if (!seen(s.wrist, 0.3) || !seen(s.index, 0.25)) return null;
    const expectedHand = handLenPx(s.wrist) ?? dist(s.wrist, s.index) / 0.46;
    const finger = expectedHand * REACH.fingerShare;
    const palm = unit(sub(s.index, s.wrist));
    const fore = seen(s.elbow, 0.35) ? unit(sub(s.wrist, s.elbow)) : palm;
    const dir = unit({ x: palm.x + fore.x, y: palm.y + fore.y });
    if (len(dir) < 0.5) return null;
    const normal = { x: -dir.y, y: dir.x };
    let last: Vec | null = null;
    let misses = 0;
    const max = Math.round(finger * 1.6);
    for (let step = 0; step <= max; step++) {
      const p = add(s.index, scaleVec(dir, step));
      let hit = false;
      for (let o = -2; o <= 2 && !hit; o++) {
        const q = add(p, scaleVec(normal, o));
        if (maskValue(mask, q.x, q.y, w, h) >= 0.5) hit = true;
      }
      if (hit) {
        last = p;
        misses = 0;
      } else if (++misses > 4) break;
    }
    if (!last) return null;
    const reach = dist(last, s.index);
    // A mask that stops at the knuckle (fingers hidden) or runs on into the leg is not trusted.
    if (reach < finger * 0.5 || reach > finger * 1.5) return null;
    return last;
  }

  /** The 2-second window ending now, if its readings sit inside the band (10th–90th percentile). */
  function holdEndingNow(t: number): Hold | null {
    const from = t - REACH.holdMs;
    const window = samples.filter((s) => s.t >= from - 1);
    if (window.length < 6 || window[0].t > from + 120) return null;
    if (spread1090(window.map((s) => s.cm)) > REACH.holdBandCm) return null;
    const knees = window.map((s) => s.knee).filter((k): k is number => k != null);
    // The knee over the hold: its 10th percentile, so one bad frame does not void the attempt.
    const kneeMin = knees.length ? quantile(knees, 0.1) : null;
    const masked = preciseReads.filter((r) => r.t >= from && r.t <= t);
    const tries = preciseTries.filter((at) => at >= from && at <= t).length;
    const lite = summarise(window.map((s) => s.cm))!;
    const fromMask = masked.length >= 3 ? summarise(masked.map((r) => r.cm)) : null;
    return {
      start: window[0].t,
      end: t,
      value: fromMask ? fromMask.median : lite.median,
      maskReads: masked.length,
      maskTries: tries,
      kneeMin,
      spread: fromMask ? fromMask.spread : lite.spread,
    };
  }

  return {
    start(t) {
      startT = t;
      cue = { text: "Reach slowly along the tape and hold", tone: "info", at: t };
    },
    push(frame: AnalyzerFrame) {
      athlete = frame.athlete;
      frames += 1;
      if (!athlete || !scale) return;
      const read = liteTip(athlete, frame.t);
      if (!read) return;
      seenFrames += 1;
      lastSeen = frame.t;
      kneeNow = read.knee;
      lastTip = read.tip;
      if (startT == null || finished) return;
      const cm = scale.valueAt(read.tip);
      samples.push({ t: frame.t, cm, knee: read.knee });
      while (samples.length && frame.t - samples[0].t > 6000) samples.shift();
      peakCm = Math.max(peakCm, cm);

      if (frame.precise?.pose && frame.precise.mask) {
        lastPrecise = frame.t;
        preciseTries.push(frame.t);
        while (preciseTries.length && frame.t - preciseTries[0] > 6000) preciseTries.shift();
        const tip = maskTip(frame.precise.pose, frame.precise.mask, frame.width, frame.height);
        if (tip) preciseReads.push({ t: frame.t, cm: scale.valueAt(tip), tip });
      }

      const h = holdEndingNow(frame.t);
      if (h) {
        // Extend the running hold, or start a new one if this window does not overlap it.
        current = current && h.start <= current.end ? { ...h, start: Math.min(current.start, h.start) } : h;
        const kneeOk = h.kneeMin == null || h.kneeMin >= REACH.kneeMinDeg;
        const better = !best || (kneeOk && (best.kneeMin != null && best.kneeMin < REACH.kneeMinDeg ? true : h.value > best.value));
        if (better) {
          best = { ...current, value: h.value, maskReads: h.maskReads, maskTries: h.maskTries, kneeMin: h.kneeMin, spread: h.spread };
          const read = preciseReads.filter((r) => r.t >= h.start && r.t <= h.end);
          const mid = read[Math.floor(read.length / 2)];
          if (mid) {
            keyAt = mid.t;
            keyTip = mid.tip;
          } else {
            keyAt = frame.t;
            keyTip = read.length ? read[read.length - 1].tip : lastTip;
          }
        }
        if (!announced) {
          announced = true;
          const ev: TestEvent = { t: frame.t - startT, kind: "hold", label: `2 s hold at ${h.value.toFixed(1)} cm`, ok: kneeOk, value: Math.round(h.value * 10) / 10 };
          events.push(ev);
          pending.push(ev);
          cue = { text: kneeOk ? "Held" : "Knees bent: keep them flat", tone: kneeOk ? "good" : "bad", at: frame.t };
        }
        if (current && current.end - current.start >= REACH.doneAfterMs) finished = true;
      } else if (current && frame.t - current.end > 150) {
        current = null;
        announced = false;
      }
      // Coming back from the held point ends the attempt.
      if (best && cm < best.value - REACH.returnCm && !current) finished = true;
      if (read.knee != null && read.knee < REACH.kneeMinDeg) cue = { text: "Keep the knees flat", tone: "warn", at: frame.t };
    },
    needsPrecise(t) {
      if (startT == null || finished || samples.length < 4) return false;
      if (t - lastPrecise < REACH.preciseEveryMs) return false;
      // Only while the hand is steady: those are the frames a hold is scored from.
      const recent = samples.filter((s) => s.t >= t - 450);
      if (recent.length < 3) return false;
      const lo = Math.min(...recent.map((s) => s.cm));
      const hi = Math.max(...recent.map((s) => s.cm));
      return hi - lo <= REACH.holdBandCm;
    },
    view(t) {
      const live = samples.length ? samples[samples.length - 1].cm : lastTip && scale ? scale.valueAt(lastTip) : null;
      const checks: Check[] = [
        { id: "athlete", label: "Athlete in view", ok: !!athlete },
        { id: "hand", label: "Hands in view", ok: athlete ? t - lastSeen < 500 : null },
        { id: "knees", label: "Knees flat", ok: kneeNow == null ? null : kneeNow >= REACH.kneeMinDeg },
      ];
      const held = current ? current.end - current.start : 0;
      return {
        primary: best ? best.value.toFixed(1) : live != null ? live.toFixed(1) : "—",
        unit: "cm",
        caption: startT == null ? "Sit in a V, heels on the 23 cm line, palms down" : current ? "Holding {s} s" : best ? "Best hold" : "Reach slowly, then hold",
        captionParams: { s: (held / 1000).toFixed(1) },
        status: finished ? "done" : startT != null ? "running" : "setup",
        gauge: startT != null ? clamp(held / REACH.holdMs, 0, 1) : null,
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
      if (!scale) return recaptureOutcome("The tape marks are missing. Tap both readings again.", REACH_MODEL, duration);
      if (!best) {
        return recaptureOutcome(
          seenFrames < frames * 0.4
            ? "The hands were not seen clearly. Raise the phone so the tape between the legs is visible."
            : "No 2-second hold was seen at the furthest reach.",
          REACH_MODEL,
          duration,
          events,
        );
      }
      const b: Hold = best;
      const kneeOk = b.kneeMin == null || b.kneeMin >= REACH.kneeMinDeg;
      const usedMask = b.maskReads >= 3;
      // The full model looked at the hand during the hold and never found where the fingers end:
      // the hands are on the feet or the fingers are curled, so the hand-length estimate is a guess.
      const tipsUnclear = !usedMask && b.maskTries >= 3 && b.maskReads <= b.maskTries * 0.25;
      let score = 100;
      score *= clamp(seenFrames / Math.max(1, frames), 0.4, 1);
      if (!usedMask) score *= 0.72;
      if (tipsUnclear) score *= 0.6;
      if (b.spread != null && b.spread > 1.2) score *= 0.8;
      if (!options.heightCm && !usedMask) score *= 0.85;
      if (b.kneeMin == null) score *= 0.85;
      const bounced = peakCm > b.value + 4;
      return {
        value: Math.round(b.value * 10) / 10,
        validity: kneeOk ? "valid" : "invalid",
        invalidReason: kneeOk ? null : "Knees bent",
        feedback: [
          usedMask
            ? `Furthest point held for ${((b.end - b.start) / 1000).toFixed(1)} s, read from the hand outline in ${b.maskReads} frames.`
            : `Furthest point held for ${((b.end - b.start) / 1000).toFixed(1)} s, read from the hand landmarks.`,
          ...(tipsUnclear
            ? ["The fingertips could not be told apart from the feet. Keep the palms flat on the tape with the fingers straight, and reach along the tape rather than holding the feet."]
            : []),
          ...(bounced ? ["The hands went further for a moment without holding it; only the held point counts."] : []),
          ...(!options.heightCm && !usedMask ? ["Measure height first for a better fingertip estimate."] : []),
        ].join(" "),
        confidence: Math.round(clamp(score, 0, 100)),
        quality: qualityLabel(score),
        events,
        details: {
          holdMs: Math.round(b.end - b.start),
          maskFrames: b.maskReads,
          maskTries: b.maskTries,
          kneeMinDeg: b.kneeMin == null ? null : Math.round(b.kneeMin),
          peakCm: Number.isFinite(peakCm) ? Math.round(peakCm * 10) / 10 : null,
          spreadCm: b.spread == null ? null : Math.round(b.spread * 10) / 10,
        },
        modelVersion: REACH_MODEL,
        durationMs: Math.round(duration),
      };
    },
    draw(painter) {
      if (!scale) return;
      painter.line(scale.pointAt(0), scale.pointAt(53), "warn", 2, true);
      const heel = scale.pointAt(23);
      painter.line({ x: heel.x, y: heel.y - 18 }, { x: heel.x, y: heel.y + 18 }, "warn", 2);
      const tip = keyTip ?? lastTip;
      if (tip) {
        const on = scale.pointAt(scale.valueAt(tip));
        painter.line(tip, on, "good", 2, true);
        painter.ring(tip, 8, current && current.end - current.start >= REACH.holdMs ? "good" : "info");
        painter.label(on, `${(best && keyTip ? best.value : scale.valueAt(tip)).toFixed(1)} cm`, "good");
      }
    },
    keyFrameTime() {
      return keyAt;
    },
  };
}
