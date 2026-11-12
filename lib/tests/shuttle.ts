import { clamp, crossingTime, lineXAtY, mid } from "../vision/geometry";
import type { Pose, Vec } from "../vision/types";
import { seen } from "./body";
import type { Calibration, LinePoints } from "./calibration";
import { qualityLabel, recaptureOutcome, type Analyzer, type AnalyzerFrame, type Check, type Cue, type Outcome, type TestEvent } from "./types";

/**
 * 4 × 10 m shuttle run, SAI handbook Test 8: two lines 10 m apart. From behind the start line,
 * on GO, run to the far line and touch it with one hand, back to the start line and touch it,
 * to the far line and touch it (three touches), then run over the start line: 40 m. One attempt,
 * to 0.01 s.
 *
 * Camera: side-on, landscape, both lines in view (about 9 m back with a normal lens). The coach
 * taps both ends of each line. Progress along the lane is s = 0 at the start line and 1 at the
 * far line, worked out at the runner's own feet row so the lane depth does not matter.
 *
 * A turn is a reversal of s near a line. Each turn needs a hand touch: a wrist low to the ground
 * (below half of the way from hip to ankle) at or past that line within 0.8 s of the turn. The
 * finish is the chest crossing the start line's plane on the fourth leg, interpolated between
 * frames. The clock runs from GO on the app's countdown.
 *
 * A runner 9 m away is small, and on a slow phone a turn is two or three frames: the model loses
 * them for a moment, often at the turn itself. A short loss does not end the run (lostMs). A
 * runner who comes back heading the other way turned out of view: the turn counts, and its touch
 * is reported as not seen (for the coach to confirm) rather than as missed.
 */
export const SHUTTLE_MODEL = "shuttle-touch-1";

export const SHUTTLE = {
  legs: 4,
  /** A turn is only taken near a line (share of the 10 m). */
  turnZone: 0.15,
  /** Distance back from the extreme (share) that confirms a turn. */
  turnBack: 0.08,
  touchWindowMs: 800,
  /**
   * How far short of the line (share of 10 m, 0.05 = 50 cm) a low wrist still counts as touching
   * it: the wrist is a hand's length behind the fingers, and a runner 9 m away has landmarks that
   * move ±20 cm on their own.
   */
  touchTolerance: 0.05,
  /** A torso that went past the line, and a low wrist this near it (share): touched. */
  pastLineTolerance: 0.1,
  lowShare: 0.5,
  chestLead: 0.18,
  /** Out of view this long (ms) and this many frames ends the attempt. */
  lostMs: 3000,
  lostFrames: 12,
  /** No frames of the runner for this long (ms, or 2.5 frame gaps on a slow phone) after the furthest point: the turn was out of view. */
  gapMs: 400,
  falseStartShare: 0.08,
  minSeconds: 6,
} as const;

interface Sample {
  t: number;
  s: number;
  front: number;
  /** Lowest wrist's progress along the lane when it is near the ground, else null. */
  lowWrist: number | null;
}

interface Leg {
  to: "far" | "start";
  turnT: number | null;
  /** Null until the turn; null after it when the turn was out of view (not seen, not missed). */
  touched: boolean | null;
  unseen: boolean;
}

export function createShuttle(options: { calibration: Calibration }): Analyzer {
  const a: LinePoints | undefined = options.calibration.lines.a;
  const b: LinePoints | undefined = options.calibration.lines.b;
  const ok = !!a && !!b;
  let startT: number | null = null;
  let finished = false;
  let athlete: Pose | null = null;
  let frames = 0;
  let seenFrames = 0;
  let lastSeen: number | null = null;
  const samples: Sample[] = [];
  const legs: Leg[] = [
    { to: "far", turnT: null, touched: null, unseen: false },
    { to: "start", turnT: null, touched: null, unseen: false },
    { to: "far", turnT: null, touched: null, unseen: false },
    { to: "start", turnT: null, touched: null, unseen: false },
  ];
  let leg = 0;
  /** The furthest point on this leg, and the longest gap in the runner's frames since it. */
  let extreme: { t: number; s: number; gap: { from: number; to: number } | null } | null = null;
  let missFrames = 0;
  let lastSampleT: number | null = null;
  const gaps: number[] = [];
  let lastFrameT: number | null = null;
  /** The finish was crossed out of view: the time between the frames either side is a guess. */
  let finishGapMs = 0;
  let finishT: number | null = null;
  let falseStart = false;
  let sAtGo: number | null = null;
  let lost = false;
  let sNow: number | null = null;
  let cue: Cue | null = null;
  const events: TestEvent[] = [];
  const pending: TestEvent[] = [];
  let lastFeet: Vec | null = null;

  function say(text: string, tone: Cue["tone"], t: number) {
    cue = { text, tone, at: t };
  }

  function emit(t: number, kind: string, label: string, okEv: boolean, value: number | null = null) {
    const ev: TestEvent = { t: Math.round(t - (startT ?? t)), kind, label, ok: okEv, value };
    events.push(ev);
    pending.push(ev);
  }

  /** Progress along the lane at a row: 0 on the start line, 1 on the far line. */
  function progress(x: number, row: number): number {
    const xa = lineXAtY(a!.a, a!.b, row);
    const xb = lineXAtY(b!.a, b!.b, row);
    return Math.abs(xb - xa) < 1 ? 0 : (x - xa) / (xb - xa);
  }

  function measure(pose: Pose): { s: number; front: number; lowWrist: number | null; feet: Vec } | null {
    const k = pose.kp;
    const sh = [k[11], k[12]].filter((p) => seen(p, 0.3));
    const hp = [k[23], k[24]].filter((p) => seen(p, 0.3));
    if (!sh.length || !hp.length) return null;
    const sc = { x: sh.reduce((s, p) => s + p.x, 0) / sh.length, y: sh.reduce((s, p) => s + p.y, 0) / sh.length };
    const hc = { x: hp.reduce((s, p) => s + p.x, 0) / hp.length, y: hp.reduce((s, p) => s + p.y, 0) / hp.length };
    const torso = mid(sc, hc);
    const torsoLen = Math.hypot(sc.x - hc.x, sc.y - hc.y);
    const feetPts = [k[27], k[28], k[29], k[30], k[31], k[32]].filter((p) => seen(p, 0.3));
    const feetY = feetPts.length ? Math.max(...feetPts.map((p) => p.y)) : hc.y + torsoLen * 1.9;
    const feetX = feetPts.length ? feetPts.reduce((s, p) => s + p.x, 0) / feetPts.length : hc.x;
    const s = progress(torso.x, feetY);
    // Chest ahead of the torso centre, towards the line being run to.
    const heading = legs[Math.min(leg, legs.length - 1)].to === "far" ? 1 : -1;
    const xa = lineXAtY(a!.a, a!.b, feetY);
    const xb = lineXAtY(b!.a, b!.b, feetY);
    const leadShare = Math.abs(xb - xa) > 1 ? (SHUTTLE.chestLead * torsoLen) / Math.abs(xb - xa) : 0;
    const front = s + heading * leadShare;
    const ankles = [k[27], k[28]].filter((p) => seen(p, 0.3));
    const ankleY = ankles.length ? Math.max(...ankles.map((p) => p.y)) : feetY;
    const lowY = hc.y + SHUTTLE.lowShare * (ankleY - hc.y);
    let lowWrist: number | null = null;
    for (const w of [k[15], k[16], k[19], k[20]]) {
      if (!seen(w, 0.2) || w.y < lowY) continue;
      const ws = progress(w.x, feetY);
      if (lowWrist == null) lowWrist = ws;
      else lowWrist = heading === 1 ? Math.max(lowWrist, ws) : Math.min(lowWrist, ws);
    }
    return { s, front, lowWrist, feet: { x: feetX, y: feetY } };
  }

  const frameGap = () => (gaps.length ? [...gaps].sort((x, y) => x - y)[Math.floor(gaps.length / 2)] : 33);
  const gapLimit = () => Math.max(SHUTTLE.gapMs, 2.5 * frameGap());

  /** Was a hand down at the line within the window around the turn? */
  function touchedAt(turnT: number, line: "far" | "start", pastLine: boolean): boolean {
    const tol = pastLine ? SHUTTLE.pastLineTolerance : SHUTTLE.touchTolerance;
    return samples.some(
      (x) =>
        Math.abs(x.t - turnT) <= SHUTTLE.touchWindowMs &&
        x.lowWrist != null &&
        (line === "far" ? x.lowWrist >= 1 - tol : x.lowWrist <= tol),
    );
  }

  return {
    start(t) {
      startT = t;
      say("Go!", "good", t);
    },
    push(frame: AnalyzerFrame) {
      const t = frame.t;
      if (lastFrameT != null && t > lastFrameT) {
        gaps.push(t - lastFrameT);
        if (gaps.length > 15) gaps.shift();
      }
      lastFrameT = t;
      athlete = frame.athlete;
      const running = startT != null && !finished;
      if (running) frames += 1;
      const pose = frame.raw ?? frame.athlete;
      const m = ok && pose ? measure(pose) : null;
      if (!m) {
        if (running) missFrames += 1;
        if (running && lastSeen != null && t - lastSeen > SHUTTLE.lostMs && missFrames >= SHUTTLE.lostFrames && leg > 0) {
          lost = true;
          finished = true;
        }
        return;
      }
      missFrames = 0;
      sNow = m.s;
      lastFeet = m.feet;
      if (!running) return;
      seenFrames += 1;
      lastSeen = t;
      if (sAtGo == null) {
        sAtGo = m.s;
        if (m.s > SHUTTLE.falseStartShare) falseStart = true;
      }
      samples.push({ t, s: m.s, front: m.front, lowWrist: m.lowWrist });
      while (samples.length && t - samples[0].t > 3000) samples.shift();
      // A gap in the runner's frames since the furthest point: they may have turned in it.
      if (extreme && lastSampleT != null && lastSampleT >= extreme.t && t - lastSampleT >= gapLimit()) {
        if (!extreme.gap || t - lastSampleT > extreme.gap.to - extreme.gap.from) extreme.gap = { from: lastSampleT, to: t };
      }
      const sampleGap = lastSampleT == null ? 0 : t - lastSampleT;
      lastSampleT = t;

      const current = legs[leg];
      if (leg < 3) {
        // Turns: furthest point reached near the target line, then clearly heading back.
        const far = current.to === "far";
        if (!extreme || (far ? m.s > extreme.s : m.s < extreme.s)) extreme = { t, s: m.s, gap: null };
        const nearLine = far ? extreme.s >= 1 - SHUTTLE.turnZone : extreme.s <= SHUTTLE.turnZone;
        const back = far ? extreme.s - m.s : m.s - extreme.s;
        if (back >= SHUTTLE.turnBack) {
          const where = far ? "far line" : "start line";
          const n = leg + 1;
          const pastLine = far ? extreme.s >= 1 : extreme.s <= 0;
          const seenTouch = touchedAt(extreme.t, current.to, pastLine);
          if (extreme.gap && !seenTouch) {
            // Out of view at the turn: it counts, and its touch is for the coach to confirm.
            current.turnT = (extreme.gap.from + extreme.gap.to) / 2;
            current.touched = null;
            current.unseen = true;
            emit(t, "turn", `Turn ${n} at the ${where} out of view`, true);
          } else {
            current.turnT = extreme.t;
            current.touched = nearLine && seenTouch;
            if (!nearLine) emit(t, "foul", `Turned short of the ${where} (turn ${n})`, false);
            else if (current.touched) emit(t, "touch", `Touch ${n} at the ${where}`, true);
            else emit(t, "foul", `No hand touch at the ${where} (turn ${n})`, false);
          }
          leg += 1;
          extreme = null;
        }
      } else if (leg === 3 && finishT == null) {
        // Fourth leg: the chest crossing the start line ends the run.
        const prev = samples[samples.length - 2];
        if (prev && prev.front > 0 && m.front <= 0) {
          finishT = crossingTime(prev.t, prev.front, t, m.front, 0);
          if (sampleGap >= gapLimit()) finishGapMs = sampleGap;
          legs[3].turnT = finishT;
          finished = true;
          emit(t, "finish", `Finish ${((finishT - startT!) / 1000).toFixed(2)} s`, true, Math.round(finishT - startT!) / 1000);
        }
      }
    },
    view(t) {
      const touches = legs.slice(0, 3).filter((l) => l.touched || l.unseen).length;
      const checks: Check[] = [
        { id: "lines", label: "Lines marked", ok },
        { id: "athlete", label: "Athlete in view", ok: !!athlete },
        { id: "behind", label: "Behind the start line", ok: startT == null && athlete && sNow != null ? sNow <= 0.02 : null },
      ];
      const elapsed = startT != null ? ((finishT ?? t) - startT) / 1000 : 0;
      return {
        primary: Math.max(0, elapsed).toFixed(2),
        unit: "s",
        caption: startT == null ? "Behind the start line, both lines in view" : finished ? "Finish" : "Leg {n} of 4 · {touches} touches",
        captionParams: { n: Math.min(leg + 1, 4), touches },
        status: finished ? "done" : startT != null ? "running" : "setup",
        gauge: sNow != null ? clamp(sNow, 0, 1) : null,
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
      finished = true;
      const duration = startT == null ? 0 : Math.round(t - startT);
      if (!ok) return recaptureOutcome("The two lines are missing. Tap both ends of each line.", SHUTTLE_MODEL, duration);
      if (startT == null) return recaptureOutcome("The run did not start.", SHUTTLE_MODEL, duration);
      if (lost) return recaptureOutcome("The athlete was lost from view. Keep both lines and the whole lane in the picture.", SHUTTLE_MODEL, duration, events);
      if (finishT == null) {
        return recaptureOutcome(
          leg < 3 ? `Only ${leg} of 3 turns were seen.` : "The finish over the start line was not seen.",
          SHUTTLE_MODEL,
          duration,
          events,
        );
      }
      const seconds = (finishT - startT) / 1000;
      if (seconds < SHUTTLE.minSeconds) return recaptureOutcome("The time is too short for 40 m. Check the line taps.", SHUTTLE_MODEL, duration, events);
      const missed = legs.slice(0, 3).findIndex((l) => !l.touched && !l.unseen);
      const unseen = legs.slice(0, 3).flatMap((l, i) => (l.unseen ? [i + 1] : []));
      const splits: number[] = [];
      let prevT = startT;
      for (const l of legs) {
        if (l.turnT == null) break;
        splits.push(Math.round(l.turnT - prevT) / 1000);
        prevT = l.turnT;
      }
      const coverage = seenFrames / Math.max(1, frames);
      const fps = (frames * 1000) / Math.max(1, duration);
      let score = 100;
      score *= clamp(coverage, 0.5, 1);
      score *= clamp(fps / 25, 0.6, 1);
      if (unseen.length) score *= 0.8;
      if (finishGapMs) score *= 0.75;
      const notes: string[] = [];
      if (falseStart) notes.push("The athlete was already over the start line at GO.");
      if (unseen.length) notes.push(`Turn ${unseen.join(" and ")} was out of view, so the hand touch there was not checked: confirm it.`);
      if (finishGapMs) notes.push(`The finish was crossed out of view; the time is estimated from the frames ${(finishGapMs / 1000).toFixed(2)} s apart.`);
      if (fps < 20) notes.push(`Tracking ran at ${Math.round(fps)} frames a second.`);
      const invalidReason =
        missed >= 0
          ? legs[missed].to === "far"
            ? `No hand touch at the far line on turn ${missed + 1}`
            : `No hand touch at the start line on turn ${missed + 1}`
          : falseStart
            ? "Started before GO or over the start line"
            : null;
      return {
        value: Math.round(seconds * 100) / 100,
        validity: invalidReason ? "invalid" : "valid",
        invalidReason,
        feedback: `${seconds.toFixed(2)} s for 4 × 10 m. Legs: ${splits.map((s) => s.toFixed(2)).join(" · ")} s.${notes.length ? ` ${notes.join(" ")}` : ""}`,
        confidence: Math.round(clamp(score, 0, 100)),
        quality: qualityLabel(score),
        events,
        details: {
          leg1: splits[0] ?? null,
          leg2: splits[1] ?? null,
          leg3: splits[2] ?? null,
          leg4: splits[3] ?? null,
          touches: legs.slice(0, 3).filter((l) => l.touched).length,
          coverage: Math.round(coverage * 100) / 100,
          fps: Math.round(fps),
        },
        modelVersion: SHUTTLE_MODEL,
        durationMs: duration,
      };
    },
    draw(painter) {
      if (!ok) return;
      painter.line(a!.a, a!.b, "warn", 3);
      painter.line(b!.a, b!.b, "warn", 3);
      if (lastFeet && sNow != null) {
        const xa = lineXAtY(a!.a, a!.b, lastFeet.y);
        const xb = lineXAtY(b!.a, b!.b, lastFeet.y);
        painter.line({ x: xa, y: lastFeet.y }, { x: xb, y: lastFeet.y }, "guide", 1, true);
        painter.dot({ x: xa + (xb - xa) * clamp(sNow, -0.1, 1.1), y: lastFeet.y }, 6, "info");
      }
    },
    keyFrameTime() {
      return finishT;
    },
  };
}
