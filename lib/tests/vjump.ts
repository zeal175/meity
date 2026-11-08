import { angleAt, clamp, crossingTime, median, parabolaVertex, solve3 } from "../vision/geometry";
import type { Keypoint, Pose, Vec } from "../vision/types";
import { headCentre, seen, sideOf, torsoLength } from "./body";
import { scaleFrom, type Calibration } from "./calibration";
import { fingertip, HAND_PER_STATURE, spread1090 } from "./geom";
import { qualityLabel, recaptureOutcome, type Analyzer, type AnalyzerFrame, type Check, type Cue, type Outcome, type TestEvent } from "./types";

/**
 * Vertical jump, SAI handbook Test 4 (wall reach). Side-on to the wall, the dominant arm reaches
 * up the wall with the heels down: the middle fingertip gives the standing reach. Then, from the
 * spot with no shuffle or approach step, the athlete jumps and touches the wall as high as
 * possible. Score = jump reach − standing reach (cm). Three attempts, best counts.
 *
 * Camera: portrait, level, 2.5–3.5 m back, facing the wall. The athlete is seen in profile and the
 * reaching hand moves up the wall plane, so it is read straight against two tape marks on the
 * wall (default 150 and 250 cm) without parallax.
 *
 * Each attempt:
 *  1. Standing reach: the highest hand above the head, elbow straight, heels flat, held still for
 *     1 s. The median of those frames.
 *  2. Take-off and landing: the lowest foot point leaving and returning to the floor line,
 *     interpolated between frames (the hips stand in when the feet are hidden).
 *  3. Jump reach: a least-squares parabola through the highest hand's readings around the top of
 *     the flight, so the apex falls between frames and landmark noise does not inflate it. Raw,
 *     unsmoothed landmarks are used here: smoothing flattens the apex by several centimetres.
 * The flight time gives an independent height, g·T²/8, which is reported as a cross-check.
 */
export const VJUMP_MODEL = "vjump-wall-1";

export const VJUMP = {
  standMs: 1000,
  /** Fingertip range (cm) allowed while the standing reach is held. */
  standBandCm: 2,
  elbowMinDeg: 150,
  /** Heel above the toe by more than this (cm) is up on the toes. */
  heelUpCm: 4,
  /**
   * The heel is judged only on a foot seen side-on: heel to toe across the picture at least this
   * share of the shank (knee to ankle). Side-on, MediaPipe's heel and toe points span about 0.44 of
   * the shank (0.41–0.48 on real profile clips).
   */
  sideOnFootPerShank: 0.36,
  /** Lowest foot point above the floor line (cm) that means airborne. */
  takeoffCm: 2.5,
  /** Hip rise (cm) above standing that means airborne when the feet are hidden. */
  hipAirCm: 12,
  minFlightMs: 150,
  maxFlightMs: 1100,
  settleMs: 450,
  /** Ankle movement (cm) in the last 1.5 s before take-off that counts as a step or shuffle. */
  shuffleCm: 20,
  shuffleWindowMs: 1500,
  oneFootMs: 120,
  fitWindowMs: 130,
  gCm: 981,
  floorWindowMs: 1500,
  /**
   * Lowest foot point held within this band (cm) for this long: standing there, whatever the level.
   * In flight the feet stay within 2.5 cm of the top for under 150 ms.
   */
  stillMs: 350,
  stillBandCm: 2.5,
} as const;

interface TipSample {
  t: number;
  cm: number;
  tip: Vec;
}

export interface Apex {
  t: number;
  cm: number;
  n: number;
  fitted: boolean;
}

/**
 * Apex of a ballistic track: least-squares parabola through the samples within `windowMs` of the
 * highest one. The fit must bend down with a believable curvature (gravity is −981 cm/s²; arm
 * movement near the top flattens it), otherwise the three-point vertex is used.
 */
export function fitApex(samples: Array<{ t: number; cm: number }>, windowMs: number = VJUMP.fitWindowMs): Apex | null {
  if (!samples.length) return null;
  let top = samples[0];
  for (const s of samples) if (s.cm > top.cm) top = s;
  const win = samples.filter((s) => Math.abs(s.t - top.t) <= windowMs);
  if (win.length >= 4) {
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, y0 = 0, y1 = 0, y2 = 0;
    for (const s of win) {
      const x = (s.t - top.t) / 1000;
      const x2 = x * x;
      s0 += 1;
      s1 += x;
      s2 += x2;
      s3 += x2 * x;
      s4 += x2 * x2;
      y0 += s.cm;
      y1 += s.cm * x;
      y2 += s.cm * x2;
    }
    const sol = solve3([
      [s4, s3, s2, y2],
      [s3, s2, s1, y1],
      [s2, s1, s0, y0],
    ]);
    if (sol) {
      const [a, b, c] = sol;
      const curvature = 2 * a;
      if (curvature < -200 && curvature > -4000) {
        const tv = -b / (2 * a);
        if (Math.abs(tv) * 1000 <= windowMs) return { t: top.t + tv * 1000, cm: c - (b * b) / (4 * a), n: win.length, fitted: true };
      }
    }
  }
  const i = samples.indexOf(top);
  if (i > 0 && i < samples.length - 1) {
    const v = parabolaVertex(samples[i - 1].t, samples[i - 1].cm, top.t, top.cm, samples[i + 1].t, samples[i + 1].cm);
    return { t: v.t, cm: v.y, n: 3, fitted: false };
  }
  return { t: top.t, cm: top.cm, n: 1, fitted: false };
}

/**
 * Up on the toes: the heel clearly above the toe. Null unless the foot is seen side-on: a foot
 * turned towards the camera is foreshortened, and its toe sits lower in the picture than its heel
 * even when flat, because the floor rises away from the camera.
 */
export function heelUp(s: ReturnType<typeof sideOf>, pxPerCm: number): boolean | null {
  if (!seen(s.heel, 0.45) || !seen(s.foot, 0.45) || !seen(s.knee, 0.3) || !seen(s.ankle, 0.3)) return null;
  const shank = Math.hypot(s.knee.x - s.ankle.x, s.knee.y - s.ankle.y);
  if (Math.abs(s.foot.x - s.heel.x) < VJUMP.sideOnFootPerShank * shank) return null;
  return (s.foot.y - s.heel.y) / pxPerCm > VJUMP.heelUpCm;
}

type Phase = "reach" | "ready" | "air" | "landed";

export function createVerticalJump(options: { calibration: Calibration; heightCm: number | null }): Analyzer {
  const scale = scaleFrom(options.calibration, ["low", "high"]);
  let startT: number | null = null;
  let finished = false;
  let phase: Phase = "reach";
  let athlete: Pose | null = null;
  let frames = 0;
  let seenFrames = 0;

  const hold: TipSample[] = [];
  const hipHold: number[] = [];
  let standing: { cm: number; t: number; tip: Vec; spread: number; heelsKnown: boolean; torso: number } | null = null;
  let heelsKnownInHold = true;

  const floor: Array<{ t: number; y: number }> = [];
  let floorY: number | null = null;
  /** Lowest foot point over the last stillMs. */
  const still: Array<{ t: number; y: number }> = [];
  let hipY: number | null = null;
  const ankles: Array<{ t: number; x: number }> = [];
  const sideHistory: Record<"left" | "right", Array<{ t: number; rise: number }>> = { left: [], right: [] };
  let prev: { t: number; feetRise: number | null } | null = null;
  let candidate: { t: number; at: number; byFeet: boolean } | null = null;
  let takeoff: { t: number; byFeet: boolean; torso: number | null } | null = null;
  let landCandidate: { t: number; at: number } | null = null;
  let landing: { t: number; byFeet: boolean } | null = null;
  const tips: TipSample[] = [];
  let liveTip: Vec | null = null;
  let liveCm: number | null = null;
  let feetSeen = false;
  let heelsFlat: boolean | null = null;
  let armUp: boolean | null = null;
  let cue: Cue | null = null;
  const events: TestEvent[] = [];
  const pending: TestEvent[] = [];
  let shuffleCm = 0;
  let oneFootMs: number | null = null;
  let apex: Apex | null = null;
  let apexTip: Vec | null = null;
  let lostInAir = false;
  let falseStarts = 0;

  function say(text: string, tone: Cue["tone"], t: number) {
    cue = { text, tone, at: t };
  }

  function emit(t: number, kind: string, label: string, ok: boolean, value: number | null = null) {
    const ev: TestEvent = { t: Math.round(t - (startT ?? t)), kind, label, ok, value };
    events.push(ev);
    pending.push(ev);
  }

  function pxPerCm(): number {
    return scale ? scale.pxPerUnit(200) : 1;
  }

  /** The level the feet have stood still at for the last stillMs, or null while they move. */
  function feetStill(t: number, lowY: number | null, ppc: number): number | null {
    if (lowY == null) {
      still.length = 0;
      return null;
    }
    still.push({ t, y: lowY });
    while (still.length && t - still[0].t > VJUMP.stillMs) still.shift();
    if (still.length < 4 || t - still[0].t < VJUMP.stillMs * 0.85) return null;
    const ys = still.map((s) => s.y);
    return Math.max(...ys) - Math.min(...ys) <= VJUMP.stillBandCm * ppc ? median(ys) : null;
  }

  /** Floor line learned again from the still feet (they were turned or moved). */
  function floorFromStill(level: number): void {
    floor.length = 0;
    floor.push(...still);
    floorY = level;
  }

  /** The higher of the two hands' fingertips. Label swaps in a side view do not matter. */
  function highestTip(pose: Pose): { tip: Vec; wrist: Keypoint; elbow: Keypoint; shoulder: Keypoint } | null {
    const hand = options.heightCm ? HAND_PER_STATURE * options.heightCm * pxPerCm() : null;
    let best: { tip: Vec; wrist: Keypoint; elbow: Keypoint; shoulder: Keypoint } | null = null;
    for (const side of ["left", "right"] as const) {
      const s = sideOf(pose, side);
      if (!seen(s.wrist, 0.3) || !seen(s.index, 0.25)) continue;
      const tip = fingertip(seen(s.elbow, 0.3) ? s.elbow : null, s.wrist, s.index, hand);
      if (!best || tip.y < best.tip.y) best = { tip, wrist: s.wrist, elbow: s.elbow, shoulder: s.shoulder };
    }
    return best;
  }

  function apexNow(): void {
    if (!takeoff || !landing) return;
    const flight = tips.filter((s) => s.t >= takeoff!.t - 60 && s.t <= landing!.t + 60);
    apex = fitApex(flight);
    if (apex) {
      const near = flight.reduce((a, s) => (Math.abs(s.t - apex!.t) < Math.abs(a.t - apex!.t) ? s : a), flight[0]);
      apexTip = near?.tip ?? null;
    }
  }

  return {
    start(t) {
      startT = t;
      phase = "reach";
      say("Reach up the wall, heels down, and hold still", "info", t);
    },
    push(frame: AnalyzerFrame) {
      const t = frame.t;
      athlete = frame.athlete;
      const pose = frame.raw ?? frame.athlete;
      const running = startT != null && !finished;
      if (running) frames += 1;
      if (!pose || !scale) {
        liveTip = null;
        liveCm = null;
        prev = null;
        return;
      }
      if (running) seenFrames += 1;
      const ppc = pxPerCm();
      const k = pose.kp;

      // ---- feet, hips, hand ----
      const feet = [k[29], k[30], k[31], k[32]].filter((p) => seen(p, 0.3));
      feetSeen = feet.length > 0;
      const lowY = feet.length ? Math.max(...feet.map((p) => p.y)) : null;
      const hipPts = [k[23], k[24]].filter((p) => seen(p, 0.3));
      const hipNow = hipPts.length ? hipPts.reduce((s, p) => s + p.y, 0) / hipPts.length : null;
      const anklePts = [k[27], k[28]].filter((p) => seen(p, 0.3));
      const ankleX = anklePts.length ? anklePts.reduce((s, p) => s + p.x, 0) / anklePts.length : null;
      const level = phase === "landed" ? null : feetStill(t, lowY, ppc);
      let feetRise = floorY != null && lowY != null ? (floorY - lowY) / ppc : null;
      const hipRise = hipY != null && hipNow != null ? (hipY - hipNow) / ppc : null;
      // Raw landmarks time the flight and find the apex; the smoothed ones read the still standing reach.
      const hand = highestTip(pose);
      const steady = frame.athlete ? highestTip(frame.athlete) : hand;
      liveTip = hand?.tip ?? null;
      liveCm = hand ? scale.valueAt(hand.tip) : null;

      // Floor line: lowest foot point while on the ground, before the jump. Feet standing still at
      // another level were turned or moved (after the standing reach, say): learn it again there.
      if (phase === "reach" || phase === "ready") {
        if (level != null && floorY != null && Math.abs(level - floorY) > VJUMP.takeoffCm * 0.6 * ppc) {
          floorFromStill(level);
          feetRise = lowY != null ? (level - lowY) / ppc : null;
        } else if (lowY != null && (feetRise == null || Math.abs(feetRise) < VJUMP.takeoffCm * 0.6)) {
          floor.push({ t, y: lowY });
          while (floor.length && t - floor[0].t > VJUMP.floorWindowMs) floor.shift();
          if (floor.length >= 5) floorY = median(floor.map((f) => f.y));
          else if (floorY == null) floorY = lowY;
        }
      }

      // Heels: up on the toes if the heel sits clearly above the toe of a foot seen side-on.
      const verdicts = (["left", "right"] as const)
        .map((side) => heelUp(sideOf(pose, side), ppc))
        .filter((up): up is boolean => up != null);
      heelsFlat = verdicts.length ? verdicts.every((up) => !up) : null;

      if (!running) {
        prev = { t, feetRise };
        return;
      }

      if (phase === "reach") {
        const body = frame.athlete ?? pose;
        const head = headCentre(body);
        const torso = torsoLength(body);
        const above = !!steady && seen(head, 0.3) && steady.wrist.y < head.y - 0.2 * torso;
        const straight =
          !steady || !seen(steady.elbow, 0.3) || !seen(steady.shoulder, 0.3) || angleAt(steady.shoulder, steady.elbow, steady.wrist) >= VJUMP.elbowMinDeg;
        armUp = above && straight;
        const grounded = feetRise == null || feetRise < VJUMP.takeoffCm;
        if (steady && armUp && heelsFlat !== false && grounded) {
          if (heelsFlat == null) heelsKnownInHold = false;
          hold.push({ t, cm: scale.valueAt(steady.tip), tip: steady.tip });
          if (hipNow != null) hipHold.push(hipNow);
          // Slide: drop the oldest readings until the window sits inside the band.
          while (hold.length > 3 && spread1090(hold.map((h) => h.cm)) > VJUMP.standBandCm) {
            hold.shift();
            hipHold.shift();
          }
          if (hold.length >= 5 && hold[hold.length - 1].t - hold[0].t >= VJUMP.standMs) {
            const values = hold.map((h) => h.cm);
            const cm = median(values);
            const mid = hold[Math.floor(hold.length / 2)];
            standing = {
              cm,
              t,
              tip: mid.tip,
              spread: spread1090(values),
              heelsKnown: heelsKnownInHold,
              torso,
            };
            hipY = hipHold.length ? median(hipHold) : hipNow;
            phase = "ready";
            emit(t, "reach", `Standing reach ${cm.toFixed(1)} cm`, true, Math.round(cm * 10) / 10);
            say("Standing reach taken. Now jump and touch high", "good", t);
          }
        } else {
          hold.length = 0;
          hipHold.length = 0;
          heelsKnownInHold = true;
          if (feetRise != null && feetRise > VJUMP.takeoffCm * 2 && (!cue || t - cue.at > 2000)) {
            say("First reach up the wall with heels down and hold still", "warn", t);
          } else if (steady && armUp && heelsFlat === false && (!cue || t - cue.at > 1500)) {
            say("Heels down for the standing reach", "warn", t);
          }
        }
        prev = { t, feetRise };
        return;
      }

      if (hand && (phase === "ready" || phase === "air")) {
        tips.push({ t, cm: liveCm!, tip: hand.tip });
        while (tips.length && t - tips[0].t > 4000) tips.shift();
      }

      if (phase === "ready") {
        const grounded = feetRise != null ? feetRise < VJUMP.takeoffCm : hipRise == null || hipRise < VJUMP.hipAirCm;
        if (grounded && ankleX != null) {
          ankles.push({ t, x: ankleX });
          while (ankles.length && t - ankles[0].t > VJUMP.shuffleWindowMs) ankles.shift();
        }
        for (const side of ["left", "right"] as const) {
          const s = sideOf(pose, side);
          const pts = [s.heel, s.foot].filter((p) => seen(p, 0.6));
          if (floorY != null && pts.length) {
            sideHistory[side].push({ t, rise: (floorY - Math.max(...pts.map((p) => p.y))) / ppc });
            while (sideHistory[side].length && t - sideHistory[side][0].t > 800) sideHistory[side].shift();
          }
        }
        const byFeet = feetRise != null && feetRise > VJUMP.takeoffCm && (hipRise == null || hipRise > 0);
        const byHip = feetRise == null && hipRise != null && hipRise > VJUMP.hipAirCm;
        if (byFeet || byHip) {
          if (!candidate) {
            const at =
              byFeet && prev && prev.feetRise != null && prev.feetRise <= VJUMP.takeoffCm
                ? crossingTime(prev.t, prev.feetRise, t, feetRise!, VJUMP.takeoffCm)
                : prev
                  ? (prev.t + t) / 2
                  : t;
            candidate = { t, at, byFeet };
          }
          const confirmed = t > candidate.t || (prev != null && t - prev.t >= 50);
          if (confirmed) {
            takeoff = { t: candidate.at, byFeet: candidate.byFeet, torso: torsoLength(pose) };
            candidate = null;
            phase = "air";
            if (ankles.length >= 3) {
              const xs = ankles.map((a) => a.x);
              shuffleCm = (Math.max(...xs) - Math.min(...xs)) / ppc;
            }
            // One foot leaving well before the other (both feet clearly seen).
            const leave = (["left", "right"] as const).map((side) => {
              const h = sideHistory[side];
              for (let i = 1; i < h.length; i++) {
                if (h[i - 1].rise <= VJUMP.takeoffCm && h[i].rise > VJUMP.takeoffCm) return crossingTime(h[i - 1].t, h[i - 1].rise, h[i].t, h[i].rise, VJUMP.takeoffCm);
              }
              return null;
            });
            if (leave[0] != null && leave[1] != null) oneFootMs = Math.abs(leave[0] - leave[1]);
          }
        } else {
          candidate = null;
        }
        prev = { t, feetRise };
        return;
      }

      if (phase === "air" && takeoff && level != null) {
        // Feet still for a third of a second: standing at a new level, not flying.
        falseStarts += 1;
        phase = "ready";
        takeoff = null;
        landCandidate = null;
        floorFromStill(level);
        prev = { t, feetRise: lowY != null ? (level - lowY) / ppc : null };
        return;
      }

      if (phase === "air" && takeoff) {
        const down =
          feetRise != null ? feetRise < VJUMP.takeoffCm : hipRise != null ? hipRise < VJUMP.hipAirCm * 0.4 : false;
        if (down) {
          if (!landCandidate) {
            const at =
              feetRise != null && prev && prev.feetRise != null && prev.feetRise >= VJUMP.takeoffCm
                ? crossingTime(prev.t, prev.feetRise, t, feetRise, VJUMP.takeoffCm)
                : prev
                  ? (prev.t + t) / 2
                  : t;
            landCandidate = { t, at };
          }
          if (t > landCandidate.t || (prev != null && t - prev.t >= 50)) {
            const flightMs = landCandidate.at - takeoff.t;
            if (flightMs < VJUMP.minFlightMs) {
              // A hop or a landmark glitch: not a jump. Keep waiting.
              falseStarts += 1;
              phase = "ready";
              takeoff = null;
            } else {
              landing = { t: landCandidate.at, byFeet: feetRise != null && takeoff.byFeet };
              phase = "landed";
              apexNow();
              if (apex && standing) {
                const jump = apex.cm - standing.cm;
                emit(t, "jump", `Jump ${jump.toFixed(1)} cm`, jump > 0, Math.round(jump * 10) / 10);
              }
            }
            landCandidate = null;
          }
        } else {
          landCandidate = null;
          if (t - takeoff.t > VJUMP.maxFlightMs) {
            lostInAir = true;
            finished = true;
          }
        }
        prev = { t, feetRise };
        return;
      }

      if (phase === "landed" && landing && t - landing.t >= VJUMP.settleMs) finished = true;
      prev = { t, feetRise };
    },
    view(t) {
      const checks: Check[] = [
        { id: "athlete", label: "Athlete in view", ok: !!athlete },
        { id: "feet", label: "Feet in view", ok: athlete ? feetSeen : null },
        { id: "arm", label: "Arm straight up", ok: athlete && phase === "reach" && startT != null ? armUp : null },
        { id: "heels", label: "Heels down", ok: athlete && phase === "reach" && startT != null ? heelsFlat : null },
      ];
      const held = hold.length > 1 ? hold[hold.length - 1].t - hold[0].t : 0;
      let primary = "—";
      let caption = "Side-on to the wall, beside the marks";
      const captionParams: Record<string, string | number> = {};
      if (startT != null) {
        if (phase === "reach") {
          primary = liveCm != null ? liveCm.toFixed(0) : "—";
          caption = "Reach up, heels down, hold still";
        } else if (standing && (phase === "ready" || phase === "air")) {
          primary = liveCm != null ? Math.max(0, liveCm - standing.cm).toFixed(0) : "0";
          caption = "Standing reach {cm} cm. Jump!";
          captionParams.cm = standing.cm.toFixed(1);
        } else if (standing && apex) {
          primary = (apex.cm - standing.cm).toFixed(1);
          caption = "Jump reach {cm} cm";
          captionParams.cm = apex.cm.toFixed(1);
        }
      }
      return {
        primary,
        unit: "cm",
        caption,
        captionParams,
        status: finished ? "done" : startT != null ? "running" : "setup",
        gauge: phase === "reach" && startT != null ? clamp(held / VJUMP.standMs, 0, 1) : null,
        cue: cue && t - cue.at < 1800 ? cue : null,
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
      finished = true;
      const duration = startT == null ? 0 : Math.round(t - startT);
      if (!scale) return recaptureOutcome("The wall marks are missing. Tap both marks again.", VJUMP_MODEL, duration);
      if (!standing) {
        return recaptureOutcome(
          seenFrames < frames * 0.5
            ? "The athlete was not seen clearly. Stand back so the whole body and the raised hand are in view."
            : "No standing reach was taken. Reach up the wall with the heels down and hold still for a second.",
          VJUMP_MODEL,
          duration,
          events,
        );
      }
      if (lostInAir) {
        return recaptureOutcome("The landing was not seen. Keep the feet in the picture.", VJUMP_MODEL, duration, events);
      }
      if (!takeoff || !landing) return recaptureOutcome("No jump was seen.", VJUMP_MODEL, duration, events);
      if (!apex) return recaptureOutcome("The hand was not seen at the top of the jump.", VJUMP_MODEL, duration, events);
      const flightTips = tips.filter((s) => s.t >= takeoff!.t && s.t <= landing!.t);
      if (apexTip && apexTip.y < 6) {
        return recaptureOutcome("The hand went out of the top of the picture. Move the phone back or lower it.", VJUMP_MODEL, duration, events);
      }
      const jump = apex.cm - standing.cm;
      if (jump <= 0) {
        return recaptureOutcome(
          "The hand at the top of the jump was not above the standing reach. Reach up the wall at the top of the jump.",
          VJUMP_MODEL,
          duration,
          events,
        );
      }

      const flightMs = landing.t - takeoff.t;
      const feetTimed = takeoff.byFeet && landing.byFeet;
      // Thresholds are crossed a little after leaving and before touching the floor.
      const v0 = (VJUMP.gCm * (flightMs / 1000)) / 2;
      const T = feetTimed && v0 > 0 ? flightMs / 1000 + (2 * VJUMP.takeoffCm) / v0 : flightMs / 1000;
      const flightCm = feetTimed ? (VJUMP.gCm * T * T) / 8 : null;
      const fps = flightMs > 0 ? (flightTips.length * 1000) / flightMs : 0;
      const shuffled = shuffleCm > VJUMP.shuffleCm;
      const oneFoot = oneFootMs != null && oneFootMs > VJUMP.oneFootMs;
      const moved = standing.torso > 0 && takeoff.torso != null ? Math.abs(takeoff.torso / standing.torso - 1) : 0;

      let score = 100;
      score *= clamp(seenFrames / Math.max(1, frames), 0.5, 1);
      score *= clamp(fps / 24, 0.45, 1);
      if (!apex.fitted) score *= 0.82;
      if (!standing.heelsKnown) score *= 0.85;
      if (standing.spread > 1.5) score *= 0.9;
      const notes: string[] = [];
      if (flightCm != null) {
        // The wall reach also counts the rise onto the toes, so it normally exceeds the flight height.
        if (jump < flightCm - 8 || jump > flightCm + 30) {
          score *= 0.75;
          notes.push(`The flight time suggests about ${Math.round(flightCm)} cm; check the reach at the top.`);
        }
      } else {
        score *= 0.9;
      }
      if (moved > 0.08) {
        score *= 0.85;
        notes.push("The athlete moved towards or away from the camera before jumping.");
      }
      if (oneFoot) notes.push("One foot left the floor before the other.");
      if (falseStarts) score *= 0.95;

      return {
        value: Math.round(jump * 10) / 10,
        validity: shuffled ? "invalid" : "valid",
        invalidReason: shuffled ? "Stepped or shuffled before the jump" : null,
        feedback:
          `Standing reach ${standing.cm.toFixed(1)} cm, jump reach ${apex.cm.toFixed(1)} cm: ${jump.toFixed(1)} cm.` +
          (flightCm != null
            ? ` Flight ${(flightMs / 1000).toFixed(2)} s (about ${Math.round(flightCm)} cm by flight time).`
            : ` Flight ${(flightMs / 1000).toFixed(2)} s.`) +
          (notes.length ? ` ${notes.join(" ")}` : ""),
        confidence: Math.round(clamp(score, 0, 100)),
        quality: qualityLabel(score),
        events,
        details: {
          standingReachCm: Math.round(standing.cm * 10) / 10,
          jumpReachCm: Math.round(apex.cm * 10) / 10,
          flightMs: Math.round(flightMs),
          flightHeightCm: flightCm == null ? null : Math.round(flightCm * 10) / 10,
          apexFitted: apex.fitted,
          apexSamples: apex.n,
          shuffleCm: Math.round(shuffleCm),
          oneFootMs: oneFootMs == null ? null : Math.round(oneFootMs),
          fps: Math.round(fps),
        },
        modelVersion: VJUMP_MODEL,
        durationMs: duration,
      };
    },
    draw(painter) {
      if (!scale) return;
      const low = options.calibration.marks.low;
      const high = options.calibration.marks.high;
      if (low && high) painter.line(low, high, "warn", 2, true);
      if (standing) {
        const on = scale.pointAt(standing.cm);
        painter.line({ x: standing.tip.x - 30, y: standing.tip.y }, { x: on.x + 30, y: on.y }, "info", 2, true);
        painter.label(on, `${standing.cm.toFixed(1)}`, "info");
      }
      if (apex && apexTip) {
        const on = scale.pointAt(apex.cm);
        painter.line({ x: apexTip.x - 30, y: on.y }, { x: on.x + 30, y: on.y }, "good", 3);
        painter.dot(apexTip, 6, "good");
        if (standing) painter.label({ x: apexTip.x, y: on.y }, `+${(apex.cm - standing.cm).toFixed(1)} cm`, "good");
      } else if (liveTip) {
        painter.ring(liveTip, 9, phase === "reach" ? "info" : "good");
      }
    },
    keyFrameTime() {
      return apex?.t ?? standing?.t ?? null;
    },
  };
}
