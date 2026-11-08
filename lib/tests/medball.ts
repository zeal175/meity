import { clamp, dist, dot, len, median } from "../vision/geometry";
import { poseBox } from "../vision/filters";
import type { Pose, Vec } from "../vision/types";
import { headCentre, seen } from "./body";
import type { Calibration } from "./calibration";
import { groundScale, tapeWithZero, type GroundScale } from "./geom";
import { qualityLabel, recaptureOutcome, type Analyzer, type AnalyzerFrame, type Check, type Cue, type Outcome, type TestEvent } from "./types";

/**
 * Backward overhead medicine ball throw, SAI handbook Test 6: back to the throwing direction,
 * heels at the line, swing the ball down between the legs and throw it back over the head; the
 * athlete may fall back over the line after the release. Measured from the line under the
 * release to the nearest break the ball makes on the ground, in metres. Ball 2 kg male, 1 kg
 * female. Three attempts, best counts.
 *
 * Camera: landscape side view, square to the tape and far enough back to see the line and the
 * landing area. The coach taps the throw line (both ends) and two tape marks (default 3 m and
 * 6 m). Zero is where the line crosses the tape.
 *
 * The ball is too small and fast for a pose model. The release comes from the pose (the hands
 * swing below the hips, then go over the head). After it, the ball is a frame-difference blob
 * outside the athlete, about the size the ball weight implies, moving away from the line. It is
 * followed with a constant-gravity prediction; the first ground contact is where its descent
 * stops (bounce, stop, or roll). The contact is read through the same ground scale as the broad
 * jump. The review shows the landing frame so the coach can confirm it.
 */
export const MEDBALL_MODEL = "medball-track-1";

export const MEDBALL = {
  /** Frames without the ball before the track ends. */
  maxMisses: 3,
  minTrackPoints: 4,
  maxFlightMs: 3000,
  settleMs: 400,
  /** Nearest break sits behind the bottom of the ball by this share of its radius. */
  nearEdgeShare: 0.3,
  /** The ball must first be seen within this distance (cm) of the athlete's head. */
  pickupCm: 160,
  gCm: 981,
  minThrowCm: 50,
} as const;

/** Rubber medicine balls: about 17 cm across at 1 kg, 3 cm more per extra kilogram. */
export function ballDiameterCm(kg: number): number {
  return clamp(17 + 3 * (kg - 1), 14, 30);
}

interface BallPoint {
  t: number;
  x: number;
  y: number;
  /** Radius in pixels at this point. */
  r: number;
}

type Phase = "ready" | "flight" | "landed";

export function createMedicineBall(options: { calibration: Calibration; ballKg: number | null }): Analyzer {
  const cal = options.calibration;
  const tape = tapeWithZero(cal, ["m1", "m2"], "line");
  const gs: GroundScale | null = tape ? groundScale(tape, cal.lines.line ?? null, cal.width) : null;
  const diameterCm = ballDiameterCm(options.ballKg ?? 2);
  let startT: number | null = null;
  let finished = false;
  let phase: Phase = "ready";
  let athlete: Pose | null = null;
  let frames = 0;
  let seenFrames = 0;
  let lastFrameT: number | null = null;
  let frameW = 0;

  let swung = false;
  let releaseT: number | null = null;
  let heelAtRelease: number | null = null;
  const heelReads: number[] = [];
  let track: BallPoint[] = [];
  let misses = 0;
  let descending = false;
  /** Fastest descent seen (px/ms); the contact is where the descent stops. */
  let maxFall = 0;
  let landing: { t: number; at: Vec; cm: number; how: "bounce" | "stopped" } | null = null;
  let leftFrame = false;
  let tracksDropped = 0;
  let fullTrack: BallPoint[] = [];
  const floor: Array<{ x: number; y: number }> = [];
  let floorAt: Vec | null = null;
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

  function ppcAt(p: Vec): number {
    if (!gs) return 1;
    return Math.max(0.2, gs.scale.pxPerUnit(clamp(gs.read(p), -200, 2500)));
  }

  /** Moving blobs that could be the ball: outside the athlete and about the right size. */
  function candidates(frame: AnalyzerFrame): BallPoint[] {
    const m = frame.motion;
    if (!m || !gs || lastFrameT == null) return [];
    const box = frame.athlete ? poseBox(frame.athlete) : null;
    const pad = box ? Math.max(16, 0.12 * Math.max(box.x1 - box.x0, box.y1 - box.y0)) : 0;
    // A difference blob spans the ball's previous and current positions: date it between the frames.
    const t = (lastFrameT + frame.t) / 2;
    const out: BallPoint[] = [];
    for (const b of m.blobs.slice(0, 12)) {
      if (box && b.x1 >= box.x0 - pad && b.x0 <= box.x1 + pad && b.y1 >= box.y0 - pad && b.y0 <= box.y1 + pad) continue;
      const c = { x: b.cx, y: b.cy };
      const D = diameterCm * ppcAt(c);
      const w = b.x1 - b.x0;
      const h = b.y1 - b.y0;
      if (Math.max(w, h) < 0.4 * D || Math.max(w, h) > 4 * D || Math.min(w, h) > 2.5 * D) continue;
      out.push({ t, x: c.x, y: c.y, r: D / 2 });
    }
    return out;
  }

  function velocity(): Vec | null {
    if (track.length < 2) return null;
    const a = track[track.length - 2];
    const b = track[track.length - 1];
    const dt = Math.max(1, b.t - a.t);
    return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
  }

  function pick(cands: BallPoint[], t: number): BallPoint | null {
    if (!cands.length) return null;
    const last = track[track.length - 1];
    const v = velocity();
    if (!last || !v) {
      // Second point: the nearest blob that moves away from the line.
      let best: BallPoint | null = null;
      for (const c of cands) {
        const d = dist(c, last);
        if (d < 0.3 * last.r * 2) continue;
        if (d > 8 * last.r * 2) continue;
        if (!best || d < dist(best, last)) best = c;
      }
      return best;
    }
    const dt = t - last.t;
    const g = MEDBALL.gCm * ppcAt(last) * 1e-6;
    const guess = { x: last.x + v.x * dt, y: last.y + v.y * dt + 0.5 * g * dt * dt };
    const step = len(v) * dt;
    const gate = Math.max(4 * last.r, 0.6 * step);
    let best: BallPoint | null = null;
    let bestD = Infinity;
    for (const c of cands) {
      // The trailing half of a difference pair sits on the last position.
      if (step > 2 * last.r && dist(c, last) < 1.2 * last.r) continue;
      const d = dist(c, guess);
      if (d <= gate && d < bestD) {
        best = c;
        bestD = d;
      }
    }
    return best;
  }

  /** Floor line through the athlete's standing feet, parallel to the tape in the image. */
  function floorYAt(x: number): number | null {
    if (!floorAt || !gs) return null;
    const d = gs.scale.dir;
    const slope = Math.abs(d.x) > 0.2 ? d.y / d.x : 0;
    return floorAt.y + (x - floorAt.x) * slope;
  }

  /**
   * Ends the flight at `last`, the final point of the descent. The contact is where the falling
   * path (straight across, gravity down) meets the ground: the floor line through the athlete's
   * feet, or lower if the ball was seen below it (it landed nearer the camera). The final sample
   * is left out of the fit, since it can already include the bounce or the stop.
   */
  function endTrack(t: number, last: number, how: "bounce" | "stopped"): void {
    if (!gs) return;
    const pts = track.slice(0, last + 1);
    let apex = 0;
    for (let i = 1; i < pts.length; i++) if (pts[i].y < pts[apex].y) apex = i;
    const falling = pts.slice(apex);
    const fit = falling.length >= 4 ? falling.slice(0, -1) : falling;
    const low = pts[pts.length - 1];
    const ref = fit[fit.length - 1];
    const r = low.r;
    const floorY = floorYAt(low.x);
    const ground = Math.max(floorY ?? low.y + r, low.y + r);
    let at: Vec = { x: low.x, y: low.y + r };
    let atT = low.t;
    if (fit.length >= 3) {
      // x = a + b·tau, y - g·tau²/2 = c + d·tau, tau in ms from the reference point.
      const g = MEDBALL.gCm * ppcAt(ref) * 1e-6;
      let n = 0;
      let st = 0;
      let stt = 0;
      let sx = 0;
      let stx = 0;
      let sy = 0;
      let sty = 0;
      for (const p of fit) {
        const tau = p.t - ref.t;
        const yy = p.y - 0.5 * g * tau * tau;
        n += 1;
        st += tau;
        stt += tau * tau;
        sx += p.x;
        stx += tau * p.x;
        sy += yy;
        sty += tau * yy;
      }
      const den = n * stt - st * st;
      if (Math.abs(den) > 1e-9) {
        const b = (n * stx - st * sx) / den;
        const a = (sx - b * st) / n;
        const d = (n * sty - st * sy) / den;
        const c = (sy - d * st) / n;
        // Bottom of the ball reaches the ground: g·tau²/2 + d·tau + (c + r - ground) = 0.
        const k = c + r - ground;
        const disc = d * d - 2 * g * k;
        if (disc >= 0 && g > 0) {
          const span = Math.max(1, low.t - ref.t);
          const tau = clamp((-d + Math.sqrt(disc)) / g, 0, 3 * span);
          at = { x: a + b * tau, y: ground };
          atT = ref.t + tau;
        }
      }
    }
    const cm = gs.read(at) - MEDBALL.nearEdgeShare * (diameterCm / 2);
    landing = { t: atT, at, cm, how };
    fullTrack = pts;
    phase = "landed";
    emit(t, "landing", `Landed ${(cm / 100).toFixed(2)} m`, true, Math.round(cm) / 100);
  }

  return {
    start(t) {
      startT = t;
      phase = "ready";
      say("Swing down, then throw back over the head", "info", t);
    },
    push(frame: AnalyzerFrame) {
      const t = frame.t;
      frameW = frame.width;
      athlete = frame.athlete;
      const running = startT != null && !finished;
      if (running) frames += 1;
      if (athlete) {
        if (running) seenFrames += 1;
        const k = athlete.kp;
        const hips = [k[23], k[24]].filter((p) => seen(p, 0.3));
        const hipY = hips.length ? hips.reduce((s, p) => s + p.y, 0) / hips.length : null;
        const wrists = [k[15], k[16]].filter((p) => seen(p, 0.3));
        const wristY = wrists.length ? wrists.reduce((s, p) => s + p.y, 0) / wrists.length : null;
        const head = headCentre(athlete);
        if (gs && phase === "ready" && releaseT == null) {
          const heels = [k[29], k[30]].filter((p) => seen(p, 0.35));
          if (heels.length && running) {
            heelReads.push(Math.max(...heels.map((p) => gs.read(p))));
            if (heelReads.length > 20) heelReads.shift();
          }
          // Floor line from the standing feet: the ground level where the ball comes down in line.
          const feet = [k[29], k[30], k[31], k[32]].filter((p) => seen(p, 0.35));
          if (feet.length) {
            const lowest = feet.reduce((a, p) => (p.y > a.y ? p : a), feet[0]);
            floor.push({ x: lowest.x, y: lowest.y });
            if (floor.length > 45) floor.shift();
            floorAt = { x: median(floor.map((f) => f.x)), y: median(floor.map((f) => f.y)) };
          }
        }
        if (running && phase === "ready" && wristY != null && hipY != null) {
          if (wristY > hipY) swung = true;
          if (swung && releaseT == null && seen(head, 0.3) && wristY < head.y) {
            releaseT = t;
            heelAtRelease = heelReads.length ? median(heelReads) : null;
            emit(t, "release", "Release", true);
          }
        }
      }

      if (!running || !gs) {
        lastFrameT = t;
        return;
      }

      if (phase === "ready") {
        // Pick up the ball rising over the athlete after the swing (or at any time if the swing was missed).
        const cands = candidates(frame);
        if (track.length === 0) {
          const head = athlete ? headCentre(athlete) : null;
          const shoulderY = athlete ? Math.min(athlete.kp[11].y, athlete.kp[12].y) : null;
          const near = cands.filter((c) => {
            if (!head || shoulderY == null) return releaseT != null;
            const reach = MEDBALL.pickupCm * ppcAt(head);
            return c.y < shoulderY && dist(c, head) < reach;
          });
          if (near.length && (releaseT != null || swung)) {
            track = [near.reduce((a, c) => (c.y < a.y ? c : a), near[0])];
            misses = 0;
          }
        } else {
          const next = pick(cands, (lastFrameT! + t) / 2);
          if (next) {
            track.push(next);
            const v = velocity()!;
            // Must move away from the line along the tape.
            if (dot(v, gs.scale.dir) <= 0 && track.length >= 3) {
              track = [];
              tracksDropped += 1;
            } else if (track.length >= 3) {
              phase = "flight";
            }
          } else if (++misses > MEDBALL.maxMisses) {
            track = [];
          }
        }
        lastFrameT = t;
        return;
      }

      if (phase === "flight") {
        const next = pick(candidates(frame), (lastFrameT! + t) / 2);
        if (next) {
          misses = 0;
          const prevPt = track[track.length - 1];
          if (next.x < frameW * 0.01 || next.x > frameW * 0.99) leftFrame = true;
          const fall = (next.y - prevPt.y) / Math.max(1, next.t - prevPt.t);
          const apexY = Math.min(...track.map((p) => p.y));
          // Descending for real: well below the top of the flight and still falling.
          if (!descending && prevPt.y - apexY > 3 * prevPt.r && fall > 0) descending = true;
          if (descending && (next.y < prevPt.y - 0.3 * next.r || fall < 0.15 * maxFall)) {
            // Rising again (bounce) or no longer falling (stuck, rolling): the previous point was the last of the descent.
            endTrack(t, track.length - 1, "bounce");
          } else {
            track.push(next);
            if (descending) maxFall = Math.max(maxFall, fall);
          }
        } else if (++misses > MEDBALL.maxMisses) {
          if (descending && track.length >= MEDBALL.minTrackPoints) {
            const last = track[track.length - 1];
            if (last.x < frameW * 0.03 || last.x > frameW * 0.97) {
              leftFrame = true;
              finished = true;
            } else {
              // No more motion: the ball stopped where it landed.
              endTrack(t, track.length - 1, "stopped");
            }
          } else {
            // Lost it on the way up: start looking again.
            tracksDropped += 1;
            track = [];
            descending = false;
            maxFall = 0;
            phase = "ready";
          }
        }
        if (phase === "flight" && track.length && t - track[0].t > MEDBALL.maxFlightMs) finished = true;
        lastFrameT = t;
        return;
      }

      if (phase === "landed" && landing && t - landing.t >= MEDBALL.settleMs) finished = true;
      lastFrameT = t;
    },
    view(t) {
      const checks: Check[] = [
        { id: "athlete", label: "Athlete in view", ok: !!athlete },
        { id: "swing", label: "Swing seen", ok: startT != null ? swung : null },
        { id: "ball", label: "Ball tracked", ok: startT != null && (phase !== "ready" || track.length > 0) ? true : null },
      ];
      return {
        primary: landing ? (landing.cm / 100).toFixed(2) : "—",
        unit: "m",
        caption:
          startT == null ? "Back to the throw, heels at the line" : phase === "ready" ? "Throw when ready" : phase === "flight" ? "Following the ball" : "Landed",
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
      if (!gs) return recaptureOutcome("The throw line or tape marks are missing. Tap them again.", MEDBALL_MODEL, duration);
      if (leftFrame && !landing) {
        return recaptureOutcome("The ball landed outside the picture. Move the phone back, or enter the distance by hand.", MEDBALL_MODEL, duration, events);
      }
      if (!landing) {
        return recaptureOutcome(
          releaseT == null
            ? "No throw was seen. Keep the athlete and the landing area in the picture."
            : "The ball was lost before it landed. Move the phone back so the whole flight is in the picture, against a plain background if possible, or enter the distance by hand.",
          MEDBALL_MODEL,
          duration,
          events,
        );
      }
      if (landing.cm < MEDBALL.minThrowCm) {
        return recaptureOutcome("The landing was read too close to the line. Check the tape marks, or enter the distance by hand.", MEDBALL_MODEL, duration, events);
      }
      const pts = fullTrack.length;
      const span = pts > 1 ? fullTrack[pts - 1].t - fullTrack[0].t : 0;
      const rate = span > 0 ? ((pts - 1) * 1000) / span : 0;
      let score = 100;
      score *= clamp(pts / 10, 0.5, 1);
      score *= clamp(rate / 24, 0.5, 1);
      if (landing.how === "stopped") score *= 0.85;
      if (releaseT == null) score *= 0.85;
      if (gs.scale.kind !== "projective") score *= 0.9;
      if (tracksDropped > 1) score *= 0.9;
      const overLine = heelAtRelease != null && heelAtRelease > 5;
      const notes: string[] = [];
      if (landing.how === "stopped") notes.push("The ball did not bounce; the contact is where it stopped falling.");
      if (overLine) notes.push("The heels looked over the line before the release.");
      notes.push("Check the landing frame against the mark on the ground.");
      return {
        value: Math.round(landing.cm) / 100,
        validity: "valid",
        invalidReason: null,
        feedback: `${(landing.cm / 100).toFixed(2)} m from the line to the first contact, followed over ${pts} frames.${notes.length ? ` ${notes.join(" ")}` : ""}`,
        confidence: Math.round(clamp(score, 0, 100)),
        quality: qualityLabel(score),
        events,
        details: {
          trackPoints: pts,
          trackFps: Math.round(rate),
          contact: landing.how,
          ballDiameterCm: diameterCm,
          heelAtReleaseCm: heelAtRelease == null ? null : Math.round(heelAtRelease),
          releaseSeen: releaseT != null,
          scale: gs.scale.kind,
        },
        modelVersion: MEDBALL_MODEL,
        durationMs: duration,
      };
    },
    draw(painter) {
      if (!gs) return;
      const line = cal.lines.line;
      if (line) painter.line(line.a, line.b, "warn", 3);
      painter.line(gs.scale.pointAt(0), gs.scale.pointAt(1000), "warn", 2, true);
      const pts = fullTrack.length ? fullTrack : track;
      for (const p of pts) painter.dot(p, 3, "info");
      if (landing) {
        const foot = gs.foot(landing.at);
        painter.ring(landing.at, 10, "good");
        painter.line(landing.at, foot, "good", 2, true);
        painter.label(foot, `${(landing.cm / 100).toFixed(2)} m`, "good");
      }
    },
    keyFrameTime() {
      return landing?.t ?? null;
    },
  };
}

