import { add, angleAt, clamp, dist, len, median, quantile, scale as scaleVec, sub, unit } from "../vision/geometry";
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
 * the hand-length guess. A hold is a 2-second stretch whose readings, after a quarter-second
 * running median, sit within 2 cm (10th–90th percentile) and drift less than 0.6 cm/s, with the
 * test still passing 0.3 s later; a slow creep forward does not qualify. The window is set by
 * time, not by frame count, so a slow phone still scores a hold. The score is the furthest such
 * hold. A reach that steadies for 1–2 s is shown with its value, marked not counting.
 */
export const REACH_MODEL = "reach-hold-4";

export const REACH = {
  holdMs: 2000,
  /**
   * A hold counts once the 2-second test has kept passing this long. Slowing into the hold and
   * easing out of it stay inside the band for a moment, so a single passing window can come
   * from a hold well short of 2 s; on a noisy, slow feed it can also come from a creep by chance.
   */
  confirmMs: 300,
  /** Windows may fail this long inside a hold (one bad frame on a slow phone) before it breaks. */
  breakMs: 250,
  /**
   * Fingertip range (cm) allowed within the hold: 10th–90th percentile of the readings after a
   * short running median. Hand landmarks from a webcam or phone jitter by about a centimetre.
   */
  holdBandCm: 2,
  /**
   * How fast the readings may move along the tape across a steady stretch (least-squares line):
   * 1.2 cm over a 2 s hold. A slow creep forward at 1.5 cm/s moves 3 cm in 2 s and is not a hold.
   */
  maxDriftCmPerS: 0.6,
  /** ...but a short stretch may always move this much (cm), so jitter does not flicker the gauge. */
  minDriftCm: 0.5,
  /** Running median over this much time (at least 3 readings) steadies the readings before the band test. */
  smoothMs: 250,
  /** A gap between readings longer than this (the hand was lost) breaks a hold. */
  maxGapMs: 700,
  /** Without a 2 s hold, the furthest steady stretch this long is reported as not counting. */
  partialMs: 1000,
  /** The live gauge starts filling once the hand has been steady this long. */
  gaugeFromMs: 400,
  /** Drop below the best hold (cm) that means the athlete is coming back. */
  returnCm: 3,
  kneeMinDeg: 160,
  preciseEveryMs: 220,
  /** Middle finger beyond the index knuckle as a share of hand length. */
  fingerShare: 0.54,
  /** A hold that lasts this long ends the attempt... */
  doneAfterMs: 3500,
  /** ...if it is this far past where the hands were at the start (not the athlete waiting to go). */
  minReachCm: 5,
} as const;

interface Sample {
  t: number;
  cm: number;
  /** Running median of the readings over the last smoothMs (at least 3 readings). */
  sm: number;
  knee: number | null;
}

interface Stretch {
  start: number;
  end: number;
  value: number;
  kneeMin: number | null;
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

/** How far the smoothed readings move across a stretch: least-squares slope times its length, cm. */
function driftCm(run: Sample[]): number {
  const n = run.length;
  if (n < 2) return 0;
  let mt = 0;
  let mv = 0;
  for (const s of run) {
    mt += s.t;
    mv += s.sm;
  }
  mt /= n;
  mv /= n;
  let num = 0;
  let den = 0;
  for (const s of run) {
    num += (s.t - mt) * (s.sm - mv);
    den += (s.t - mt) ** 2;
  }
  return den > 0 ? (num / den) * (run[n - 1].t - run[0].t) : 0;
}

/** Steady: the smoothed readings sit inside the band and do not drift along the tape. */
function isSteady(run: Sample[]): boolean {
  if (run.length < 3) return false;
  if (spread1090(run.map((s) => s.sm)) > REACH.holdBandCm) return false;
  const seconds = (run[run.length - 1].t - run[0].t) / 1000;
  return Math.abs(driftCm(run)) <= Math.max(REACH.minDriftCm, REACH.maxDriftCmPerS * seconds);
}

function kneeOver(run: Sample[]): number | null {
  const knees = run.map((s) => s.knee).filter((k): k is number => k != null);
  // The knee over the stretch: its 10th percentile, so one bad frame does not void the attempt.
  return knees.length ? quantile(knees, 0.1) : null;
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
  /** The furthest steady stretch shorter than a hold, for when no 2 s hold is made. */
  let partial: Stretch | null = null;
  let peakCm = -Infinity;
  /** Furthest smoothed reading: a stretch well short of it was not the furthest point. */
  let peakSm = -Infinity;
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
  /** How long the reading has been steady, for the live hold gauge before a hold is complete. */
  let steadyMs = 0;
  /** Where the hands were just after start. */
  let startCm: number | null = null;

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

  /**
   * The readings from the last one at or before `ms` ago up to now, or null if the record is
   * shorter or the hand was lost in between. Starting at the reading before the window means a
   * slow phone (or one busy with the full model) that delivers a few frames a second still
   * spans the whole stretch.
   */
  function windowEnding(t: number, ms: number): Sample[] | null {
    const from = t - ms;
    let i = samples.length - 1;
    while (i > 0 && samples[i].t > from) i -= 1;
    if (i < 0 || samples[i].t > from || from - samples[i].t > REACH.maxGapMs) return null;
    const window = samples.slice(i);
    for (let j = 1; j < window.length; j++) if (window[j].t - window[j - 1].t > REACH.maxGapMs) return null;
    return window;
  }

  /** The 2-second window ending now, if the hand was steady over it. */
  function holdEndingNow(t: number): Hold | null {
    const window = windowEnding(t, REACH.holdMs);
    if (!window || window.length < 4 || !isSteady(window)) return null;
    const from = window[0].t;
    const masked = preciseReads.filter((r) => r.t >= from && r.t <= t);
    const tries = preciseTries.filter((at) => at >= from && at <= t).length;
    const lite = summarise(window.map((s) => s.cm))!;
    const fromMask = masked.length >= 3 ? summarise(masked.map((r) => r.cm)) : null;
    return {
      start: from,
      end: t,
      value: fromMask ? fromMask.median : lite.median,
      maskReads: masked.length,
      maskTries: tries,
      kneeMin: kneeOver(window),
      spread: fromMask ? fromMask.spread : lite.spread,
    };
  }

  /** The longest steady stretch ending now that is shorter than a hold, or null. */
  function steadyNow(t: number): Stretch | null {
    for (let ms = REACH.holdMs - 100; ms >= 300; ms -= 100) {
      const window = windowEnding(t, ms);
      if (!window || !isSteady(window)) continue;
      return { start: window[0].t, end: t, value: median(window.map((s) => s.cm)), kneeMin: kneeOver(window) };
    }
    return null;
  }

  return {
    start(t) {
      startT = t;
      cue = { text: "Reach slowly along the tape and hold", tone: "info", at: t };
    },
    push(frame: AnalyzerFrame) {
      athlete = frame.athlete;
      // Only the attempt counts towards "hands seen": not the setup before start.
      const running = startT != null && !finished;
      if (running) frames += 1;
      if (!athlete || !scale) return;
      const read = liteTip(athlete, frame.t);
      if (!read) return;
      if (running) seenFrames += 1;
      lastSeen = frame.t;
      kneeNow = read.knee;
      lastTip = read.tip;
      if (!running || startT == null) return;
      const cm = scale.valueAt(read.tip);
      // Running median of the last quarter second, and of at least 3 readings on a slow phone.
      const near = [cm];
      for (let k = samples.length - 1; k >= 0; k--) {
        const age = frame.t - samples[k].t;
        if (age > REACH.maxGapMs || (age > REACH.smoothMs && near.length >= 3)) break;
        near.push(samples[k].cm);
      }
      const sm = median(near);
      samples.push({ t: frame.t, cm, sm, knee: read.knee });
      if (startCm == null && frame.t - startT >= REACH.smoothMs) startCm = sm;
      while (samples.length && frame.t - samples[0].t > 6000) samples.shift();
      peakCm = Math.max(peakCm, cm);
      peakSm = Math.max(peakSm, sm);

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
      } else if (current && frame.t - current.end > REACH.breakMs) {
        current = null;
        announced = false;
      }
      if (h && current && current.end - current.start >= REACH.holdMs + REACH.confirmMs) {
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
        const reached = startCm == null || current.value >= startCm + REACH.minReachCm;
        if (current.end - current.start >= REACH.doneAfterMs && reached) finished = true;
      }
      // Steady, but not (yet) for 2 s: remember the furthest such stretch in case no hold comes.
      const steady = steadyNow(frame.t);
      steadyMs = steady ? steady.end - steady.start : 0;
      if (!best && steady && steadyMs >= REACH.partialMs) {
        // The same stretch, held longer, replaces itself; a separate one must reach further.
        const same = partial != null && steady.start <= partial.end;
        if (!partial || (same ? steadyMs >= partial.end - partial.start : steady.value > partial.value)) partial = steady;
      }
      // Coming back from the held point ends the attempt.
      if (best && !current && sm < best.value - REACH.returnCm) finished = true;
      // So does coming back from a reach that steadied without making 2 s (not the start position).
      if (!best && partial && !steady && sm < partial.value - REACH.returnCm && (startCm == null || partial.value >= startCm + REACH.minReachCm)) {
        finished = true;
      }
      if (read.knee != null && read.knee < REACH.kneeMinDeg) cue = { text: "Keep the knees flat", tone: "warn", at: frame.t };
    },
    needsPrecise(t) {
      if (startT == null || finished || samples.length < 4) return false;
      if (t - lastPrecise < REACH.preciseEveryMs) return false;
      // Only while the hand is steady: those are the frames a hold is scored from. On a slow
      // phone the last two readings stand in for the last half second.
      let recent = samples.filter((s) => s.t >= t - 450);
      if (recent.length < 2) recent = samples.slice(-2);
      if (recent[recent.length - 1].t - recent[0].t > REACH.maxGapMs) return false;
      const lo = Math.min(...recent.map((s) => s.sm));
      const hi = Math.max(...recent.map((s) => s.sm));
      return hi - lo <= REACH.holdBandCm;
    },
    view(t) {
      const live = samples.length ? samples[samples.length - 1].cm : lastTip && scale ? scale.valueAt(lastTip) : null;
      const checks: Check[] = [
        { id: "athlete", label: "Athlete in view", ok: !!athlete },
        { id: "hand", label: "Hands in view", ok: athlete ? t - lastSeen < 500 : null },
        { id: "knees", label: "Knees flat", ok: kneeNow == null ? null : kneeNow >= REACH.kneeMinDeg },
      ];
      // The gauge fills while the hand is steady, before the 2 s hold is complete.
      const held = current ? current.end - current.start : steadyMs >= REACH.gaugeFromMs ? steadyMs : 0;
      return {
        primary: best ? best.value.toFixed(1) : live != null ? live.toFixed(1) : "—",
        unit: "cm",
        caption: startT == null ? "Sit in a V, heels on the 23 cm line, palms down" : held > 0 ? "Holding {s} s" : best ? "Best hold" : "Reach slowly, then hold",
        captionParams: { s: (held / 1000).toFixed(1) },
        status: finished ? "done" : startT != null ? "running" : "setup",
        gauge: startT != null ? clamp(held / (REACH.holdMs + REACH.confirmMs), 0, 1) : null,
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
        // Reached and steadied, but never for the full 2 s: show the reach, but it does not count.
        // A pause well short of where the hands went (the start position, a stop on the way) is not it.
        if (partial && partial.value >= peakSm - REACH.returnCm) {
          const p: Stretch = partial;
          const heldMs = p.end - p.start;
          return {
            value: Math.round(p.value * 10) / 10,
            validity: "invalid",
            invalidReason: "Furthest point not held for 2 seconds",
            feedback: `Reached ${p.value.toFixed(1)} cm but held it for ${(heldMs / 1000).toFixed(1)} s. Hold the furthest point still for 2 seconds.`,
            confidence: Math.round(40 * clamp(seenFrames / Math.max(1, frames), 0.4, 1)),
            quality: "low",
            events,
            details: {
              holdMs: Math.round(heldMs),
              maskFrames: 0,
              maskTries: 0,
              kneeMinDeg: p.kneeMin == null ? null : Math.round(p.kneeMin),
              peakCm: Number.isFinite(peakCm) ? Math.round(peakCm * 10) / 10 : null,
              spreadCm: null,
            },
            modelVersion: REACH_MODEL,
            durationMs: Math.round(duration),
          };
        }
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
        painter.ring(tip, 8, current && current.end - current.start >= REACH.holdMs + REACH.confirmMs ? "good" : "info");
        painter.label(on, `${(best && keyTip ? best.value : scale.valueAt(tip)).toFixed(1)} cm`, "good");
      }
    },
    keyFrameTime() {
      return keyAt;
    },
  };
}
