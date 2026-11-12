import { clamp, crossingTime, median } from "../vision/geometry";
import type { Pose, Vec } from "../vision/types";
import { seen } from "./body";
import type { Calibration } from "./calibration";
import { groundScale, heelBackFromMask, tapeWithZero, type GroundScale } from "./geom";
import { qualityLabel, recaptureOutcome, type Analyzer, type AnalyzerFrame, type Check, type Cue, type Outcome, type TestEvent } from "./types";

/**
 * Standing broad jump, SAI handbook Test 5: toes behind the take-off line, a two-foot jump
 * forward, measured from the take-off line to the nearest point of contact (normally the back of
 * the heels). Three attempts, all recorded, best counts.
 *
 * Camera: landscape side view, square to the tape, 3–4 m away at about knee to hip height, from
 * the take-off line to about 3 m beyond it. The coach taps the take-off line (both ends) and two
 * tape marks (default 100 and 200 cm). The line's crossing with the tape is the 0 cm point, so
 * three points give a perspective-correct scale along the tape. Points beside the tape (the
 * heels land a little to one side) are carried to it through the vanishing point of lines
 * parallel to the take-off line, which removes most of the side-offset error.
 *
 * Take-off and landing come from the lowest foot point leaving and returning to the floor line.
 * The floor line follows the standing feet with a short lag (floorLagMs), so the frames of the
 * take-off itself never move it, and a line first set while the athlete walked in corrects
 * itself. A jump the floor line misses (feet lost to motion blur in the air, a slow phone with two
 * frames of flight) is still seen from the feet themselves: standing at the line, then settled
 * again at least minJumpCm further along the tape soon after.
 *
 * After landing, the full model's person mask gives the rear edge of the feet on the ground in a
 * few frames; the nearest reading is the score. A hand or the seat touching down behind the heels
 * is the nearer contact and is measured instead, as the handbook says.
 */
export const BJUMP_MODEL = "bjump-side-1";

export const BJUMP = {
  /** Lowest foot point above the floor line (cm) that means airborne. */
  airCm: 3,
  minFlightMs: 180,
  maxFlightMs: 1500,
  /** Landing window in which the contact is read (ms after landing). */
  settleFromMs: 150,
  settleToMs: 900,
  preciseEveryMs: 110,
  toeToleranceCm: 2,
  toeWindowMs: 600,
  floorWindowMs: 1500,
  /** The floor line is set from frames at least this old, so a take-off does not lift it. */
  floorLagMs: 300,
  /** The standing feet are read from this window before now (ms), for the jump seen from the feet. */
  standFromMs: 1000,
  standToMs: 250,
  /** Feet that stay within this (cm) for settleMs have landed. */
  settleCm: 6,
  settleMs: 250,
  /** Standing within this of the take-off line (cm, rear of the feet) to count as at the line. */
  standBehindCm: 80,
  standAheadCm: 15,
  /** From leaving the standing spot to settling again: longer is a walk, not a jump (ms). */
  maxShiftMs: 1500,
  /** A wrist this close to the floor (cm) counts as a hand down. */
  handDownCm: 8,
  /** Hip this close to the floor (cm) counts as sitting back. */
  seatDownCm: 18,
  /** Seat contact behind the hip joint (cm). */
  seatBehindHipCm: 8,
  minJumpCm: 20,
} as const;

type Phase = "ready" | "air" | "landed";

interface Read {
  t: number;
  cm: number;
  p: Vec;
}

export function createBroadJump(options: { calibration: Calibration }): Analyzer {
  const cal = options.calibration;
  const tape = tapeWithZero(cal, ["m1", "m2"], "line");
  const gs: GroundScale | null = tape ? groundScale(tape, cal.lines.line ?? null, cal.width) : null;
  let startT: number | null = null;
  let finished = false;
  let phase: Phase = "ready";
  let athlete: Pose | null = null;
  let frames = 0;
  let seenFrames = 0;
  let feetSeen = false;

  const floor: Array<{ t: number; x: number; y: number }> = [];
  let floorAt: Vec | null = null;
  /** Rear of the feet along the tape (cm), every frame they are seen. */
  const along: Array<{ t: number; cm: number }> = [];
  /** Where the feet stood when the jump began, for the landing seen from the feet. */
  let standAtTakeoff: number | null = null;
  /** The jump was seen from the feet moving along the tape, not from them leaving the floor. */
  let byShift = false;
  /** Time between frames (ms, median of the last few): a slow phone needs longer windows. */
  const gaps: number[] = [];
  let lastFrameT: number | null = null;
  const frameGap = () => (gaps.length ? median(gaps) : 33);
  const toes: Array<{ t: number; cm: number }> = [];
  let toeNow: number | null = null;
  let prev: { t: number; rise: number | null } | null = null;
  let candidate: { t: number; at: number } | null = null;
  let takeoff: { t: number } | null = null;
  let landCandidate: { t: number; at: number } | null = null;
  let landing: { t: number } | null = null;
  let toeOver = false;
  let toeCm: number | null = null;
  const lite: Read[] = [];
  const precise: Read[] = [];
  let lastPrecise = -Infinity;
  let hand: Read | null = null;
  let seat: Read | null = null;
  let lostInAir = false;
  let key: Read | null = null;
  let cue: Cue | null = null;
  const events: TestEvent[] = [];
  const pending: TestEvent[] = [];

  function say(text: string, tone: Cue["tone"], t: number) {
    cue = { text, tone, at: t };
  }

  function emit(t: number, kind: string, label: string, ok: boolean, value: number | null = null) {
    const ev: TestEvent = { t: Math.round(t - (startT ?? t)), kind, label, ok, value };
    events.push(ev);
    pending.push(ev);
  }

  /** Floor line through the standing contact, parallel to the tape in the image. */
  function floorYAt(x: number): number | null {
    if (!floorAt || !gs) return null;
    const d = gs.scale.dir;
    const slope = Math.abs(d.x) > 0.2 ? d.y / d.x : 0;
    return floorAt.y + (x - floorAt.x) * slope;
  }

  function ppcAt(p: Vec): number {
    if (!gs) return 1;
    return Math.max(0.2, gs.scale.pxPerUnit(gs.read(p)));
  }

  function riseOf(p: Vec): number | null {
    const fy = floorYAt(p.x);
    return fy == null ? null : (fy - p.y) / ppcAt(p);
  }

  /** Rear of the feet along the tape: the heels, or the ankles when the heels are not seen. */
  function feetAlong(pose: Pose): number | null {
    if (!gs) return null;
    const k = pose.kp;
    const heels = [k[29], k[30]].filter((p) => seen(p, 0.3));
    const pts = heels.length ? heels : [k[27], k[28]].filter((p) => seen(p, 0.3));
    if (!pts.length) return null;
    return Math.min(...pts.map((p) => gs.read(p)));
  }

  /** Where the feet stood a moment ago (median), or null without enough frames. */
  function standingCm(t: number): number | null {
    const window = along.filter((a) => t - a.t >= BJUMP.standToMs && t - a.t <= BJUMP.standFromMs);
    return window.length >= 2 ? median(window.map((a) => a.cm)) : null;
  }

  /**
   * The feet have stayed put for settleMs: when that began and where, or null. Needs at least
   * two frames, so it works on a phone that keeps up only a few frames a second.
   */
  function settled(t: number): { t: number; cm: number } | null {
    const gap = frameGap();
    const recent = along.filter((a) => t - a.t <= Math.max(BJUMP.settleMs, 2.2 * gap));
    const span = gap > BJUMP.settleMs * 0.4 ? gap * 0.9 : BJUMP.settleMs * 0.6;
    if (recent.length < 2 || t - recent[0].t < span) return null;
    const cms = recent.map((a) => a.cm);
    if (Math.max(...cms) - Math.min(...cms) > BJUMP.settleCm) return null;
    return { t: recent[0].t, cm: median(cms) };
  }

  /** The last time the feet were still at the standing spot `stand`. */
  function leftStandAt(stand: number, before: number): number | null {
    for (let i = along.length - 1; i >= 0; i--) {
      if (along[i].t < before && Math.abs(along[i].cm - stand) <= BJUMP.settleCm) return along[i].t;
    }
    return null;
  }

  /**
   * Landed at `at`. A "take-off" that came down where it left (a hop on the spot, the arm swing,
   * a floor line still settling) was not the jump: back to waiting for it, and false is returned.
   */
  function land(t: number, at: number, feetNow: number | null): boolean {
    if (standAtTakeoff != null && feetNow != null && feetNow - standAtTakeoff < BJUMP.minJumpCm / 2) {
      backToReady();
      return false;
    }
    landing = { t: at };
    landCandidate = null;
    phase = "landed";
    say("Hold the landing", "info", t);
    if (toeCm != null) {
      toeOver = toeCm > BJUMP.toeToleranceCm;
      if (toeOver) emit(t, "foul", "Toes over the take-off line", false, Math.round(toeCm));
    }
    return true;
  }

  function backToReady() {
    takeoff = null;
    landing = null;
    landCandidate = null;
    candidate = null;
    standAtTakeoff = null;
    toeCm = null;
    byShift = false;
    phase = "ready";
  }

  /** The reading taken as the contact: the middle of the nearest half, so one stray mask pixel cannot set it. */
  function nearest(reads: Read[]): Read | null {
    if (!reads.length) return null;
    const sorted = [...reads].sort((a, b) => a.cm - b.cm);
    const half = sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2)));
    return half[Math.floor((half.length - 1) / 2)];
  }

  function contact(): { read: Read; by: "heels" | "hand" | "seat"; fromMask: boolean } | null {
    const fromMask = precise.length >= 2;
    const heel = nearest(fromMask ? precise : lite);
    let best: { read: Read; by: "heels" | "hand" | "seat"; fromMask: boolean } | null = heel ? { read: heel, by: "heels", fromMask } : null;
    if (hand && (!best || hand.cm < best.read.cm - 2)) best = { read: hand, by: "hand", fromMask: false };
    if (seat && (!best || seat.cm < best.read.cm - 2)) best = { read: seat, by: "seat", fromMask: false };
    return best;
  }

  return {
    start(t) {
      startT = t;
      phase = "ready";
      say("Toes behind the line. Jump when ready", "info", t);
    },
    push(frame: AnalyzerFrame) {
      const t = frame.t;
      if (lastFrameT != null && t > lastFrameT) {
        gaps.push(t - lastFrameT);
        if (gaps.length > 10) gaps.shift();
      }
      lastFrameT = t;
      athlete = frame.athlete;
      const pose = frame.raw ?? frame.athlete;
      const running = startT != null && !finished;
      if (running) frames += 1;
      if (!pose || !gs) {
        prev = null;
        feetSeen = false;
        return;
      }
      if (running) seenFrames += 1;
      const k = pose.kp;
      const footPts = [k[29], k[30], k[31], k[32]].filter((p) => seen(p, 0.3));
      feetSeen = footPts.length > 0;
      const low = footPts.length ? footPts.reduce((a, p) => (p.y > a.y ? p : a), footPts[0]) : null;
      const toePts = [k[31], k[32]].filter((p) => seen(p, 0.35));
      toeNow = toePts.length ? Math.max(...toePts.map((p) => gs.read(p))) : null;

      // Floor line from the standing feet, before take-off: the median of frames between
      // floorLagMs and floorWindowMs old, so the take-off's own frames never lift it and a line
      // first set from feet walking in follows them once they stand still.
      if (phase === "ready" && low) {
        floor.push({ t, x: low.x, y: low.y });
        while (floor.length && t - floor[0].t > BJUMP.floorWindowMs) floor.shift();
        const settledFloor = floor.filter((f) => t - f.t >= BJUMP.floorLagMs);
        const use = settledFloor.length >= 2 ? settledFloor : floorAt ? [] : floor;
        if (use.length) floorAt = { x: median(use.map((f) => f.x)), y: median(use.map((f) => f.y)) };
      }
      const rise = low ? riseOf(low) : null;
      const alongNow = feetAlong(pose);
      if (alongNow != null) {
        along.push({ t, cm: alongNow });
        while (along.length && t - along[0].t > BJUMP.standFromMs + BJUMP.maxShiftMs) along.shift();
      }

      if (!running) {
        prev = { t, rise };
        return;
      }

      if (phase === "ready") {
        if (rise != null && rise < BJUMP.airCm && toeNow != null) {
          toes.push({ t, cm: toeNow });
          while (toes.length && t - toes[0].t > BJUMP.toeWindowMs) toes.shift();
        }
        // The jump seen from the feet: they stood at the line, and have settled again at least
        // minJumpCm further along the tape, soon after leaving their spot.
        const stand = standingCm(t);
        const rest = settled(t);
        if (stand != null && rest && stand >= -BJUMP.standBehindCm && stand <= BJUMP.standAheadCm && rest.cm - stand >= BJUMP.minJumpCm) {
          const left = leftStandAt(stand, rest.t);
          if (left != null && rest.t - left <= BJUMP.maxShiftMs && rest.t - left >= BJUMP.minFlightMs) {
            takeoff = { t: left };
            standAtTakeoff = stand;
            byShift = true;
            candidate = null;
            toeCm = toes.length >= 3 ? median(toes.map((s) => s.cm)) : null;
            land(t, rest.t, alongNow);
            prev = { t, rise };
            return;
          }
        }
        if (rise != null && rise > BJUMP.airCm) {
          // Only feet that were on the floor line the frame before can take off: standing feet
          // "above" a floor line still set from the walk-in are not a jump.
          const wasDown = prev != null && prev.rise != null && prev.rise <= BJUMP.airCm;
          if (!candidate && wasDown) candidate = { t, at: crossingTime(prev!.t, prev!.rise!, t, rise, BJUMP.airCm) };
          if (candidate && (t > candidate.t || (prev != null && t - prev.t >= 50))) {
            takeoff = { t: candidate.at };
            standAtTakeoff = standingCm(t);
            candidate = null;
            phase = "air";
            toeCm = toes.length >= 3 ? median(toes.map((s) => s.cm)) : null;
          }
        } else {
          candidate = null;
        }
        prev = { t, rise };
        return;
      }

      if (phase === "air" && takeoff) {
        if (rise != null && rise < BJUMP.airCm && t - takeoff.t >= BJUMP.minFlightMs) {
          if (!landCandidate) {
            const at = prev && prev.rise != null && prev.rise >= BJUMP.airCm ? crossingTime(prev.t, prev.rise, t, rise, BJUMP.airCm) : prev ? (prev.t + t) / 2 : t;
            landCandidate = { t, at };
          }
          if (t > landCandidate.t || (prev != null && t - prev.t >= 50)) land(t, landCandidate.at, alongNow);
        } else {
          landCandidate = null;
          // A floor line a little off along the tape can keep the landed feet "in the air": feet
          // settled well along the tape have landed all the same.
          const rest = settled(t);
          if (rest && standAtTakeoff != null && rest.cm - standAtTakeoff >= BJUMP.minJumpCm && rest.t - takeoff.t >= BJUMP.minFlightMs) {
            byShift = true;
            land(t, rest.t, alongNow);
            prev = { t, rise };
            return;
          }
          // Still on the spot it "left" from: no jump yet.
          if (rest && standAtTakeoff != null && Math.abs(rest.cm - standAtTakeoff) <= BJUMP.settleCm && t - takeoff.t > 600) {
            backToReady();
            prev = { t, rise };
            return;
          }
          if (t - takeoff.t > BJUMP.maxFlightMs) {
            lostInAir = true;
            finished = true;
          }
        }
        prev = { t, rise };
        return;
      }

      if (phase === "landed" && landing) {
        const since = t - landing.t;
        if (since >= BJUMP.settleFromMs && since <= BJUMP.settleToMs) {
          const heels = [k[29], k[30]].filter((p) => seen(p, 0.3));
          if (heels.length) {
            const back = heels.reduce((a, p) => (gs.read(p) < gs.read(a) ? p : a), heels[0]);
            lite.push({ t, cm: gs.read(back), p: { x: back.x, y: back.y } });
          }
          const p = frame.precise;
          if (p?.pose && p.mask) {
            lastPrecise = t;
            const pk = p.pose.kp;
            const pairs: Array<[Vec, Vec]> = [];
            if (seen(pk[29], 0.2) && seen(pk[31], 0.2)) pairs.push([pk[29], pk[31]]);
            if (seen(pk[30], 0.2) && seen(pk[32], 0.2)) pairs.push([pk[30], pk[32]]);
            const backDir = { x: -gs.scale.dir.x, y: -gs.scale.dir.y };
            const found = pairs
              .map(([heel, toe]) => heelBackFromMask(p.mask!, frame.width, frame.height, heel, toe, backDir))
              .filter((q): q is Vec => !!q);
            if (found.length) {
              const q = found.reduce((a, b) => (gs.read(b) < gs.read(a) ? b : a), found[0]);
              precise.push({ t, cm: gs.read(q), p: q });
            }
          }
          // A hand or the seat down behind the heels is the nearer contact.
          const heelNow = lite.length ? Math.min(...lite.map((r) => r.cm)) : null;
          for (const w of [k[15], k[16]]) {
            if (!seen(w, 0.4)) continue;
            const r = riseOf(w);
            const cm = gs.read(w);
            if (r != null && r < BJUMP.handDownCm && heelNow != null && cm < heelNow - 3 && (!hand || cm < hand.cm)) {
              hand = { t, cm, p: { x: w.x, y: w.y } };
            }
          }
          const hips = [k[23], k[24]].filter((h) => seen(h, 0.4));
          if (hips.length) {
            const h = { x: hips.reduce((s, q) => s + q.x, 0) / hips.length, y: hips.reduce((s, q) => s + q.y, 0) / hips.length };
            const r = riseOf(h);
            const cm = gs.read(h) - BJUMP.seatBehindHipCm;
            if (r != null && r < BJUMP.seatDownCm && heelNow != null && cm < heelNow - 3 && (!seat || cm < seat.cm)) {
              seat = { t, cm, p: h };
            }
          }
        }
        if (since > BJUMP.settleToMs) {
          finished = true;
          const c = contact();
          if (c) {
            key = c.read;
            emit(t, "landing", `Landed ${c.read.cm.toFixed(0)} cm`, !toeOver, Math.round(c.read.cm));
          }
        }
      }
      prev = { t, rise };
    },
    needsPrecise(t) {
      if (phase !== "landed" || !landing || finished) return false;
      const since = t - landing.t;
      return since >= BJUMP.settleFromMs && since <= BJUMP.settleToMs && t - lastPrecise >= BJUMP.preciseEveryMs;
    },
    view(t) {
      const checks: Check[] = [
        { id: "athlete", label: "Athlete in view", ok: !!athlete },
        { id: "feet", label: "Feet in view", ok: athlete ? feetSeen : null },
        { id: "line", label: "Behind the line", ok: athlete && phase === "ready" && toeNow != null ? toeNow <= BJUMP.toeToleranceCm : null },
      ];
      const c = phase === "landed" ? contact() : null;
      return {
        primary: c ? c.read.cm.toFixed(0) : "—",
        unit: "cm",
        caption: startT == null ? "Toes behind the line, side-on to the camera" : phase === "ready" ? "Jump when ready" : phase === "air" ? "In the air" : "Landing",
        status: finished ? "done" : startT != null ? "running" : "setup",
        gauge: null,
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
      if (!gs) return recaptureOutcome("The take-off line or tape marks are missing. Tap them again.", BJUMP_MODEL, duration);
      if (lostInAir) return recaptureOutcome("The landing was not seen. Keep the landing area in the picture.", BJUMP_MODEL, duration, events);
      if (!takeoff) {
        return recaptureOutcome(
          seenFrames < frames * 0.5 ? "The athlete was not seen clearly. Keep the whole body and the feet in view." : "No jump was seen.",
          BJUMP_MODEL,
          duration,
          events,
        );
      }
      if (!landing) return recaptureOutcome("The landing was not seen.", BJUMP_MODEL, duration, events);
      const c = contact();
      if (!c) return recaptureOutcome("The heels were not seen after landing. Keep the landing area in the picture.", BJUMP_MODEL, duration, events);
      key = c.read;
      if (c.read.cm < BJUMP.minJumpCm) {
        return recaptureOutcome(
          c.read.cm < 0 ? "The jump went the other way along the tape. Check the tape marks." : "The landing was too close to the line to be a jump.",
          BJUMP_MODEL,
          duration,
          events,
        );
      }
      const flightMs = landing.t - takeoff.t;
      const reads = c.fromMask ? precise : lite;
      const spread = reads.length >= 2 ? Math.max(...reads.map((r) => r.cm)) - Math.min(...reads.map((r) => r.cm)) : null;
      let score = 100;
      score *= clamp(seenFrames / Math.max(1, frames), 0.5, 1);
      if (!c.fromMask && c.by === "heels") score *= 0.75;
      if (c.by !== "heels") score *= 0.8;
      if (spread != null && spread > 6) score *= 0.85;
      if (gs.scale.kind !== "projective") score *= 0.9;
      if (toeCm == null) score *= 0.9;
      if (byShift) score *= 0.9;
      const notes: string[] = [];
      if (c.by === "hand") notes.push("A hand touched down behind the heels; measured to the hand.");
      if (c.by === "seat") notes.push("Sat back on landing; measured to the seat. Check on the mat.");
      if (!c.fromMask && c.by === "heels") notes.push("Read from the heel landmarks; the outline was not clear.");
      if (spread != null && spread > 6) notes.push("The feet slid after landing; the nearest point is used.");
      return {
        value: Math.round(c.read.cm * 10) / 10,
        validity: toeOver ? "invalid" : "valid",
        invalidReason: toeOver ? "Toes over the take-off line" : null,
        feedback: [
          c.by === "heels"
            ? `${c.read.cm.toFixed(0)} cm from the take-off line to the back of the heels.`
            : c.by === "hand"
              ? `${c.read.cm.toFixed(0)} cm from the take-off line to the hand.`
              : `${c.read.cm.toFixed(0)} cm from the take-off line to the seat.`,
          byShift ? "The take-off was seen from the feet moving, so the flight time is rough." : `Flight ${(flightMs / 1000).toFixed(2)} s.`,
          ...notes,
        ].join(" "),
        confidence: Math.round(clamp(score, 0, 100)),
        quality: qualityLabel(score),
        events,
        details: {
          contactBy: c.by,
          fromMask: c.fromMask,
          maskReads: precise.length,
          flightMs: Math.round(flightMs),
          seenBy: byShift ? "feet-moved" : "feet-left-floor",
          toeAtTakeoffCm: toeCm == null ? null : Math.round(toeCm * 10) / 10,
          slideCm: spread == null ? null : Math.round(spread),
          scale: gs.scale.kind,
        },
        modelVersion: BJUMP_MODEL,
        durationMs: duration,
      };
    },
    draw(painter) {
      if (!gs) return;
      const line = cal.lines.line;
      if (line) painter.line(line.a, line.b, "warn", 3);
      painter.line(gs.scale.pointAt(0), gs.scale.pointAt(300), "warn", 2, true);
      const c = phase === "landed" || finished ? contact() : null;
      if (c) {
        const foot = gs.foot(c.read.p);
        painter.line(c.read.p, foot, "good", 2, true);
        painter.dot(c.read.p, 5, "good");
        painter.label(foot, `${c.read.cm.toFixed(0)} cm`, "good");
      }
    },
    keyFrameTime() {
      return key?.t ?? landing?.t ?? null;
    },
  };
}
