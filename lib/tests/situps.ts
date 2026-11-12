import { angleAt, clamp, dist, dot, len, median, sub, unit } from "../vision/geometry";
import { poseBox } from "../vision/filters";
import type { Keypoint, Pose, Vec } from "../vision/types";
import { headCentre, seen, sideOf, sideScore, SideLock } from "./body";
import {
  qualityLabel,
  recaptureOutcome,
  type Analyzer,
  type AnalyzerFrame,
  type Check,
  type Cue,
  type LiveView,
  type Outcome,
  type TestEvent,
} from "./types";

/**
 * Sit-ups, SAI Talent Hunt handbook (Test 9): lie back, knees bent under 90°, fingers clasped
 * behind the neck, elbows on the mat; curl up until the elbows touch the knees; return with
 * the elbows flat on the surface. 45 s. A foul nullifies that sit-up only:
 *   (a) fingers not clasped behind the neck,
 *   (b) pushing off the floor with an elbow,
 *   (c) not returning with the elbows on the surface before sitting up again.
 *
 * Camera: side view at mat height, 2–3 m away, landscape. Only the near side is measured.
 * All geometry is in pixels against a floor axis learnt while the athlete lies in the start
 * position, so camera roll and aspect ratio do not bend the angles.
 */
export const SITUP_MODEL = "situp-side-3";

export const SITUP = {
  /** Torso elevation (degrees from the mat) at or below which the back is down. */
  downDeg: 20,
  /** Elevation that starts a new sit-up from the mat. */
  riseDeg: 30,
  /**
   * The back must be seen down in at least two frames this far apart before a sit-up can start,
   * so one or two stray frames (a model glitch, a handover between people) cannot count as the
   * start position. A real bottom lasts well over 150 ms even in fast sit-ups.
   */
  downHoldMs: 60,
  /**
   * Torso elevations a body doing sit-ups can have. Outside this (a torso pointing at the feet)
   * the model has swapped head and feet, and the frame is not measured.
   */
  minThetaDeg: -60,
  maxThetaDeg: 150,
  /** The elbow–knee touch only counts with the torso at least this far up. */
  topMinDeg: 45,
  /** Elbow–knee distance, in torso lengths, that counts as touching. */
  reachRatio: 0.4,
  /** Elbow ahead of the knee towards the feet by this much (torso lengths) also counts. */
  passMargin: 0.05,
  /** Elbow height above the hip, in torso lengths, that counts as on the mat. */
  elbowMatRatio: 0.12,
  /**
   * Rule (b): with the hands at the neck, the forearm cannot reach the floor once the torso is
   * past ~40° (the neck is then ~0.8 torso lengths up). An elbow still on the floor there is
   * levering the athlete up.
   */
  pushOffDeg: 40,
  pushOffElbowRatio: 0.08,
  pushOffMs: 50,
  /** Rule (a): a clearly seen wrist this far from the head (torso lengths) is not clasped. */
  handOffRatio: 0.75,
  handOffMs: 250,
  handOffFraction: 0.35,
  /** Lost the athlete for this long in the middle of a sit-up: that sit-up is not judged. */
  /** Unseen this long (ms, or six frame gaps on a slow phone) drops the rep under way. */
  lostMs: 700,
  /** Knee angle above this at the start is flagged (handbook: under 90°). */
  kneeMaxDeg: 100,
  /** Hip angle (shoulder–hip–knee) above this looks like lying in the start position. */
  lyingHipDeg: 108,
  /** …with the torso within ~37° of level in the picture (horizontal share of its length). */
  lyingLevel: 0.8,
  /** The same foul this many times in a row keeps its correction on screen. */
  hintAfter: 2,
} as const;

/** What to tell the athlete when a foul keeps happening. */
export const SITUP_FIX: Readonly<Record<string, string>> = {
  "Elbows not back on the mat first": "Put the elbows flat on the mat before each sit-up",
  "Elbows did not reach the knees": "Curl up until the elbows touch the knees",
  "Fingers not clasped behind the neck": "Keep the fingers clasped behind the neck",
  "Pushed off the floor with an elbow": "Do not push off the floor with an elbow",
};

export interface SitUpOptions {
  windowMs: number;
}

interface Refs {
  /** Along the mat, from hip towards shoulder. */
  u: Vec;
  /** Up from the mat (the side the bent knees are on). */
  n: Vec;
  /** Torso length in pixels, shoulder to hip, lying flat. */
  L: number;
}

export interface SitUpMetrics {
  theta: number;
  /** Elbow–knee distance / L. */
  ek: number;
  passed: boolean;
  /** true = hands clearly off the neck, false = on, null = wrist hidden (treated as on). */
  handOff: boolean | null;
  /** Elbow height above the hip / L, null when the elbow is hidden. */
  elbowH: number | null;
  knee: number | null;
  hip: number;
  /** Looks like the start position: hip open and torso near level. */
  lying: boolean;
  vis: number;
  /** Shoulder separation / L when both shoulders are clear (large = not a side view). */
  spread: number | null;
}

interface Rep {
  start: number;
  peak: number;
  lastT: number;
  reachFrames: number;
  risingMs: number;
  handOffMs: number;
  handOffRun: number;
  handsFoul: boolean;
  pushOffRun: number;
  pushedOff: boolean;
  fromValidBottom: boolean;
  judged: boolean;
}

/** How flat the torso lies in the picture: 0 upright … 1 lying (its horizontal share). */
export function lyingScore(pose: Pose): number {
  const k = pose.kp;
  const s = { x: (k[11].x + k[12].x) / 2, y: (k[11].y + k[12].y) / 2 };
  const h = { x: (k[23].x + k[24].x) / 2, y: (k[23].y + k[24].y) / 2 };
  const t = sub(s, h);
  return len(t) > 0 ? Math.abs(t.x) / len(t) : 0;
}

/** Among several people, the athlete is the one lying down (the partner kneels upright). */
export function chooseLyingPerson(poses: Pose[]): number {
  let best = 0;
  let bestScore = -Infinity;
  poses.forEach((pose, i) => {
    const horizontal = lyingScore(pose);
    const box = poseBox(pose);
    const size = Math.hypot(box.x1 - box.x0, box.y1 - box.y0);
    const score = horizontal * 2 + Math.log(Math.max(1, size)) * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  return best;
}

export function createSitUps(options: SitUpOptions): Analyzer & { metrics(): SitUpMetrics | null } {
  const lock = new SideLock();
  const refSamples: Array<{ u: Vec; L: number; kneeUp: Vec }> = [];
  let refs: Refs | null = null;
  let frozen = false;

  let startT: number | null = null;
  let endT = Infinity;
  let finished = false;
  let phase: "wait" | "down" | "up" = "wait";
  let rep: Rep | null = null;
  let bottomElbowOnMat = true;
  /** Before GO: the elbows were on the mat while lying in the start position. */
  let preElbowOnMat = false;
  let count = 0;
  let notCounted = 0;
  let lostRun = 0;
  let lastFrameT: number | null = null;
  /** Time between frames (ms), the last few. */
  const gaps: number[] = [];
  const lostLimit = () => Math.max(SITUP.lostMs, 6 * (gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : 33));
  let last: SitUpMetrics | null = null;
  let joints: { S: Vec; H: Vec; K: Vec; E: Vec | null } | null = null;
  let lastTracked = false;
  let athleteId: number | null = null;
  /** The athlete reached the start position (back down) at least once during the attempt. */
  let downSeen = false;
  /** Frames with the back down in the current stretch at the bottom, and their time span. */
  let lowFrames = 0;
  let lowFirst = 0;
  let lowLast = 0;
  let cue: Cue | null = null;
  /** A correction kept on screen while the same foul repeats; cleared by a counted sit-up. */
  let hint: Cue | null = null;
  let streakLabel: string | null = null;
  let streak = 0;
  const events: TestEvent[] = [];
  const pending: TestEvent[] = [];
  const kneeAtBottom: number[] = [];
  const fouls: Record<string, number> = {};

  let totalFrames = 0;
  let trackedFrames = 0;
  let visSum = 0;
  let spreadBad = 0;
  let spreadSeen = 0;

  function emit(t: number, kind: string, label: string, ok: boolean) {
    const event: TestEvent = { t: Math.round(t - (startT ?? t)), kind, label, ok };
    events.push(event);
    pending.push(event);
    cue = { text: ok ? `+1  ·  ${label}` : label, tone: ok ? "good" : "bad", at: t };
    if (ok) {
      streakLabel = null;
      streak = 0;
      hint = null;
      return;
    }
    fouls[label] = (fouls[label] ?? 0) + 1;
    notCounted += 1;
    const fix = SITUP_FIX[label];
    // Losing sight of the athlete says nothing about their form: leave the streak alone.
    if (!fix) return;
    streak = label === streakLabel ? streak + 1 : 1;
    streakLabel = label;
    hint = streak >= SITUP.hintAfter ? { text: fix, tone: "warn", at: t } : null;
  }

  /** Elbow on the mat, or hidden (a side view often hides it; not counted against the athlete). */
  function elbowDown(m: SitUpMetrics): boolean {
    return m.elbowH == null || m.elbowH <= SITUP.elbowMatRatio;
  }

  function refsFrom(u: Vec, L: number, kneeUp: Vec): Refs {
    const a: Vec = { x: -u.y, y: u.x };
    const b: Vec = { x: u.y, y: -u.x };
    // "Up" is the side the bent knees are on; image-up breaks a tie.
    let n = dot(kneeUp, a) >= dot(kneeUp, b) ? a : b;
    if (len(kneeUp) < 1e-6) n = a.y < b.y ? a : b;
    return { u, n, L };
  }

  function buildRefs(): Refs | null {
    if (!refSamples.length) return null;
    const recent = refSamples.slice(-24);
    const u = unit({ x: median(recent.map((s) => s.u.x)), y: median(recent.map((s) => s.u.y)) });
    const L = median(recent.map((s) => s.L));
    const kneeUp = { x: median(recent.map((s) => s.kneeUp.x)), y: median(recent.map((s) => s.kneeUp.y)) };
    if (L < 8 || len(u) < 0.5) return null;
    return refsFrom(u, L, kneeUp);
  }

  function measure(pose: Pose, t: number): { m: SitUpMetrics; S: Keypoint; H: Keypoint; K: Keypoint } | null {
    let side = lock.update(pose, t);
    const other = side === "left" ? "right" : "left";
    // Label flips happen in side views; use the clearer side for this frame without re-locking.
    if (sideScore(pose, side) < sideScore(pose, other) - 0.3) side = other;
    const j = sideOf(pose, side);
    const S = j.shoulder;
    const H = j.hip;
    const K = j.knee;
    if (!seen(S, 0.35) || !seen(H, 0.35) || !seen(K, 0.35)) return null;
    const torso = sub(S, H);
    const thigh = sub(K, H);
    const hip = angleAt(S, H, K);
    // A straight hip alone also fits a partner kneeling upright; lying also means the torso is
    // near level in the picture (the phone is at mat height, so the mat is level too).
    const lyingLike = hip >= SITUP.lyingHipDeg && Math.abs(torso.x) >= SITUP.lyingLevel * len(torso);
    // Learn the mat axis from the start position; keep learning after GO only if it never lay down.
    if ((!frozen || !refs) && lyingLike && len(torso) > 8) {
      refSamples.push({ u: unit(torso), L: len(torso), kneeUp: unit(thigh) });
      if (refSamples.length > 60) refSamples.shift();
    }
    // Until a lying frame has been seen, take the mat as level and "up" as up in the picture
    // (phone at mat height). Using the torso itself as the axis read every pose as flat on the
    // mat, and taking "up" from the thigh read a kneeling partner's upright back as lying.
    const r = refs ?? buildRefs() ?? { u: { x: torso.x < 0 ? -1 : 1, y: 0 }, n: { x: 0, y: -1 }, L: Math.max(8, len(torso)) };
    const theta = (Math.atan2(dot(torso, r.n), dot(torso, r.u)) * 180) / Math.PI;
    if (theta < SITUP.minThetaDeg || theta > SITUP.maxThetaDeg) return null;
    const E = j.elbow;
    const elbowSeen = seen(E, 0.3);
    const ek = elbowSeen ? dist(E, K) / r.L : Infinity;
    const passed = elbowSeen && dot(sub(E, K), r.u) <= SITUP.passMargin * r.L && dot(sub(E, H), r.n) > 0;
    const elbowH = elbowSeen ? dot(sub(E, H), r.n) / r.L : null;
    const head = headCentre(pose);
    const W = j.wrist;
    let handOff: boolean | null = null;
    if (seen(W, 0.55) && seen(head, 0.3)) {
      const far = dist(W, head) / r.L > SITUP.handOffRatio;
      // Reaching past the knees with the hands is also a foul.
      const reaching = dot(sub(W, K), r.u) < -0.15 * r.L;
      handOff = far || reaching;
    }
    const ankle = seen(j.ankle, 0.3) ? j.ankle : seen(j.heel, 0.3) ? j.heel : null;
    const knee = ankle ? angleAt(H, K, ankle) : null;
    const ls = pose.kp[11];
    const rs = pose.kp[12];
    const spread = seen(ls, 0.65) && seen(rs, 0.65) ? dist(ls, rs) / r.L : null;
    const vis = Math.min(S.v, H.v, K.v, elbowSeen ? E.v : 0.3);
    joints = { S, H, K, E: elbowSeen ? E : null };
    return { m: { theta, ek, passed, handOff, elbowH, knee, hip, lying: lyingLike, vis, spread }, S, H, K };
  }

  function resetLow(): void {
    lowFrames = 0;
  }

  function noteLow(t: number, m: SitUpMetrics): void {
    if (m.theta > SITUP.downDeg) return;
    if (lowFrames === 0) lowFirst = t;
    lowFrames += 1;
    lowLast = t;
  }

  /** The start position was really there, not a stray frame or two. */
  function downConfirmed(): boolean {
    return lowFrames >= 2 && lowLast - lowFirst >= SITUP.downHoldMs;
  }

  function startRep(t: number, theta: number): void {
    rep = {
      start: t,
      peak: theta,
      lastT: t,
      reachFrames: 0,
      risingMs: 0,
      handOffMs: 0,
      handOffRun: 0,
      handsFoul: false,
      pushOffRun: 0,
      pushedOff: false,
      fromValidBottom: bottomElbowOnMat,
      judged: false,
    };
    phase = "up";
  }

  function judge(t: number): void {
    if (!rep || rep.judged) return;
    rep.judged = true;
    if (t > endT) return;
    if (!rep.fromValidBottom) emit(t, "foul", "Elbows not back on the mat first", false);
    else if (rep.handsFoul) emit(t, "foul", "Fingers not clasped behind the neck", false);
    else if (rep.pushedOff) emit(t, "foul", "Pushed off the floor with an elbow", false);
    else {
      count += 1;
      emit(t, "rep", `Sit-up ${count}`, true);
    }
  }

  function step(t: number, m: SitUpMetrics): void {
    const dt = lastFrameT == null ? 33 : clamp(t - lastFrameT, 1, 250);
    if (phase === "wait") {
      if (m.theta <= SITUP.downDeg) {
        phase = "down";
        resetLow();
        noteLow(t, m);
        bottomElbowOnMat = elbowDown(m);
      }
      return;
    }
    if (phase === "down") {
      noteLow(t, m);
      if (downConfirmed()) downSeen = true;
      if (elbowDown(m)) bottomElbowOnMat = true;
      if (m.knee != null && kneeAtBottom.length < 400) kneeAtBottom.push(m.knee);
      if (m.theta >= SITUP.riseDeg) {
        if (downConfirmed()) startRep(t, m.theta);
        else {
          // A glitch, not the start position: wait for the back to really come down.
          phase = "wait";
          resetLow();
        }
      }
      return;
    }
    // phase === "up"
    const r = rep!;
    r.peak = Math.max(r.peak, m.theta);
    if (!r.judged) {
      r.risingMs += dt;
      if (m.handOff === true) {
        r.handOffMs += dt;
        r.handOffRun += dt;
      } else {
        r.handOffRun = 0;
      }
      if (r.handOffRun >= SITUP.handOffMs || (r.risingMs > 400 && r.handOffMs / r.risingMs >= SITUP.handOffFraction)) {
        r.handsFoul = true;
      }
      if (m.theta >= SITUP.pushOffDeg && m.elbowH != null && m.elbowH <= SITUP.pushOffElbowRatio) {
        r.pushOffRun += dt;
        if (r.pushOffRun >= SITUP.pushOffMs) r.pushedOff = true;
      } else {
        r.pushOffRun = 0;
      }
      const touching = m.theta >= SITUP.topMinDeg && (m.ek <= SITUP.reachRatio || m.passed);
      r.reachFrames = touching ? r.reachFrames + 1 : 0;
      // Two frames in a row, or one when frames are sparse (slow phone).
      if (r.reachFrames >= 2 || (touching && dt >= 70)) judge(t);
      if (!r.judged && t - r.start > 3000 && (!cue || t - cue.at > 2500)) {
        cue = { text: "Curl up until the elbows touch the knees", tone: "warn", at: t };
      }
    }
    if (m.theta <= SITUP.downDeg) {
      if (!r.judged && r.peak >= 35 && t <= endT) {
        r.judged = true;
        emit(t, "foul", "Elbows did not reach the knees", false);
      }
      rep = null;
      phase = "down";
      resetLow();
      noteLow(t, m);
      bottomElbowOnMat = elbowDown(m);
    }
  }

  return {
    get finished() {
      return finished;
    },
    metrics: () => last,
    start(t) {
      startT = t;
      endT = t + options.windowMs;
      frozen = true;
      refs = buildRefs();
      // Lying at GO: the stretch at the bottom before it counts as the start position.
      phase = last && last.theta <= SITUP.riseDeg ? "down" : "wait";
      if (phase === "wait") resetLow();
      // The start position has the elbows on the mat too (handbook), so the first sit-up is
      // judged like every other one. Lying at GO: the frames before GO are its bottom.
      bottomElbowOnMat = preElbowOnMat;
      lostRun = 0;
    },
    push(frame: AnalyzerFrame) {
      if (finished) return;
      const t = frame.t;
      if (lastFrameT != null && t > lastFrameT) {
        gaps.push(t - lastFrameT);
        if (gaps.length > 15) gaps.shift();
      }
      if (startT != null && t >= endT) {
        finished = true;
        lastFrameT = t;
        return;
      }
      const pose = frame.athlete;
      // The tracker moved to another person (usually from the partner to the athlete): what was
      // learnt about the old one (mat axis, near side, a sit-up in progress) does not apply.
      if (pose && frame.athleteId != null && frame.athleteId !== athleteId) {
        if (athleteId != null) {
          refSamples.length = 0;
          refs = null;
          lock.reset();
          rep = null;
          phase = "wait";
          last = null;
          resetLow();
          preElbowOnMat = false;
        }
        athleteId = frame.athleteId;
      }
      const measured = pose ? measure(pose, t) : null;
      // Before GO, keep track of how long the athlete has been lying in the start position.
      if (startT == null && measured) {
        if (measured.m.theta >= SITUP.riseDeg) {
          resetLow();
          preElbowOnMat = false;
        } else {
          noteLow(t, measured.m);
          if (elbowDown(measured.m)) preElbowOnMat = true;
        }
      }
      if (startT != null && t >= startT) {
        totalFrames += 1;
        if (frozen && !refs && refSamples.length >= 5) refs = buildRefs();
      }
      if (!measured) {
        lastTracked = false;
        if (startT != null && t >= startT) {
          lostRun += lastFrameT == null ? 0 : clamp(t - lastFrameT, 0, 250);
          if (lostRun >= lostLimit() && phase !== "wait") {
            if (phase === "up" && rep && !rep.judged) {
              rep.judged = true;
              emit(t, "foul", "Lost sight of the athlete", false);
            }
            rep = null;
            phase = "wait";
          }
        }
        lastFrameT = t;
        return;
      }
      lostRun = 0;
      lastTracked = true;
      last = measured.m;
      if (startT != null && t >= startT) {
        trackedFrames += 1;
        visSum += measured.m.vis;
        if (measured.m.spread != null) {
          spreadSeen += 1;
          if (measured.m.spread > 0.45) spreadBad += 1;
        }
        step(t, measured.m);
      }
      lastFrameT = t;
    },
    view(t) {
      const running = startT != null && !finished;
      const m = last;
      const checks: Check[] = [
        { id: "athlete", label: "Athlete in view", ok: lastTracked },
        {
          id: "side",
          label: "Side view",
          ok: !lastTracked || !m ? null : m.spread == null ? true : m.spread <= 0.45,
        },
        { id: "lying", label: "Lying back", ok: !lastTracked || !m ? null : m.lying },
        {
          id: "knees",
          label: "Knees bent",
          ok: !lastTracked || !m || m.knee == null ? null : m.knee <= SITUP.kneeMaxDeg + 10,
        },
        { id: "hands", label: "Hands behind neck", ok: !lastTracked || !m ? null : m.handOff !== true },
      ];
      const left = startT == null ? options.windowMs : Math.max(0, endT - t);
      // While a foul repeats, its correction takes the place of the foul's own label and stays
      // up between sit-ups (fast athletes foul again before a cue would time out).
      const fresh = cue && t - cue.at < 1600 ? cue : null;
      const shown = running && hint && (!fresh || fresh.text === streakLabel) ? hint : fresh;
      return {
        primary: String(count),
        unit: count === 1 ? "sit-up" : "sit-ups",
        caption:
          startT == null
            ? "Lie back, knees bent, fingers clasped behind the neck"
            : finished
              ? "Time"
              : notCounted
                ? "{s} s left · {n} not counted"
                : "{s} s left",
        captionParams: { s: (left / 1000).toFixed(1), n: notCounted },
        status: finished ? "done" : running ? "running" : "setup",
        gauge: m ? clamp(m.theta / 80, 0, 1) : null,
        cue: shown,
        checks,
      };
    },
    drainEvents() {
      return pending.splice(0, pending.length);
    },
    draw(painter) {
      if (!joints || !lastTracked) return;
      painter.line(joints.H, joints.S, "info", 4);
      if (joints.E) {
        const touching = last != null && last.theta >= SITUP.topMinDeg && (last.ek <= SITUP.reachRatio || last.passed);
        painter.line(joints.E, joints.K, touching ? "good" : "guide", touching ? 5 : 2, !touching);
        painter.ring(joints.K, touching ? 16 : 12, touching ? "good" : "guide");
      }
    },
    finish(t): Outcome {
      finished = true;
      const durationMs = startT == null ? 0 : Math.round(Math.min(t, endT) - startT);
      if (startT == null || totalFrames === 0) {
        return recaptureOutcome("The attempt did not start. Press start with the athlete lying in view.", SITUP_MODEL, durationMs);
      }
      const coverage = trackedFrames / totalFrames;
      if (coverage < 0.5) {
        return recaptureOutcome(
          "The athlete was out of view for too much of the attempt. Move the phone back and keep the whole body in frame.",
          SITUP_MODEL,
          durationMs,
          events,
        );
      }
      const foulCount = Object.values(fouls).reduce((a, b) => a + b, 0);
      if (!downSeen && count === 0 && foulCount === 0) {
        // Usually the partner was tracked instead of the athlete, or the athlete never lay back.
        return recaptureOutcome(
          "The athlete was never seen lying back. Put the phone side-on at mat height, 2–3 m away, with the athlete's whole body in view.",
          SITUP_MODEL,
          durationMs,
          events,
        );
      }
      const seconds = Math.max(1, durationMs / 1000);
      const fps = totalFrames / seconds;
      const meanVis = trackedFrames ? visSum / trackedFrames : 0;
      const sideOk = spreadSeen < 10 || spreadBad / spreadSeen < 0.3;
      const score = Math.round(
        100 *
          Math.pow(clamp(coverage, 0, 1), 1.2) *
          clamp((meanVis - 0.3) / 0.45, 0.25, 1) *
          clamp(fps / 12, 0.35, 1) *
          (sideOk ? 1 : 0.85),
      );
      const kneeMedian = kneeAtBottom.length ? median(kneeAtBottom) : null;
      const notes: string[] = [];
      if (!sideOk) notes.push("The camera was not side-on for much of the attempt.");
      if (kneeMedian != null && kneeMedian > SITUP.kneeMaxDeg) notes.push(`Knees were about ${Math.round(kneeMedian)}° (handbook: under 90°).`);
      if (fps < 10) notes.push(`Tracking ran at ${fps.toFixed(0)} frames a second; quick sit-ups may be missed.`);
      const foulTotal = foulCount;
      const stoppedEarly = durationMs + 500 < options.windowMs;
      const secs = Math.round(durationMs / 1000);
      const sentences = [
        count === 1
          ? foulTotal
            ? `1 correct sit-up in ${secs} s, ${foulTotal} not counted.`
            : `1 correct sit-up in ${secs} s.`
          : foulTotal
            ? `${count} correct sit-ups in ${secs} s, ${foulTotal} not counted.`
            : `${count} correct sit-ups in ${secs} s.`,
      ];
      if (stoppedEarly) sentences.push(`Stopped before the ${Math.round(options.windowMs / 1000)} s buzzer.`);
      const feedback = [...sentences, ...notes].join(" ");
      return {
        value: count,
        validity: "valid",
        invalidReason: null,
        feedback,
        confidence: clamp(score, 0, 99),
        quality: qualityLabel(score),
        events,
        details: {
          counted: count,
          fouls: foulTotal,
          ...Object.fromEntries(Object.entries(fouls).map(([k, v]) => [`foul: ${k}`, v])),
          coverage: Math.round(coverage * 100) / 100,
          fps: Math.round(fps * 10) / 10,
          kneeDeg: kneeMedian == null ? null : Math.round(kneeMedian),
          side: lock.current,
          windowMs: options.windowMs,
        },
        modelVersion: SITUP_MODEL,
        durationMs,
      };
    },
  };
}
