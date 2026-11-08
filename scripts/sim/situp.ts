// Side-view sit-up kinematics on a 1280×720 landscape frame at 3 px/cm.
import type { Pose, Vec } from "../../lib/vision/types";
import { makePose, rng, type Joints } from "./pose";

export interface RepSpec {
  /** Peak torso elevation (deg). Good sit-ups lean past vertical to reach the knees. */
  top?: number;
  /** 0..1: how close the elbow gets to the knee at the top (1 = touching). */
  reach?: number;
  /** Wrist clearly away from the neck during the rise. */
  handsOff?: boolean;
  /** Elbow stays planted on the floor while the torso rises (pushing off). */
  pushOff?: boolean;
  /**
   * Elbows stay raised at the bottom before this rep (did not return to the mat). On the first
   * rep this covers the whole start position before GO too.
   */
  elbowsUpAtBottom?: boolean;
  riseMs?: number;
  holdMs?: number;
  fallMs?: number;
  restMs?: number;
}

export interface SitUpSim {
  frames: Array<{ t: number; pose: Pose; partner?: Pose }>;
  goT: number;
  /** Times (ms after GO) at which each rep reaches the top. */
  tops: number[];
}

const L = 150;
const H: Vec = { x: 700, y: 560 };
const U: Vec = { x: -1, y: 0 };
const N: Vec = { x: 0, y: -1 };
const K: Vec = { x: H.x + 81, y: H.y - 96.5 };
const A: Vec = { x: H.x + 162, y: H.y };

function smooth(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
}

function body(theta: number, s: number, opts: { handsOff?: boolean; elbowFloor?: boolean; elbowUp?: boolean }): Joints {
  const a = (theta * Math.PI) / 180;
  const dir = { x: Math.cos(a) * U.x + Math.sin(a) * N.x, y: Math.cos(a) * U.y + Math.sin(a) * N.y };
  // Normal of the torso on the knee side (up when lying flat).
  const nrm = { x: -dir.y, y: dir.x };
  const S = { x: H.x + dir.x * L, y: H.y + dir.y * L };
  const neck = { x: H.x + dir.x * L * 1.2, y: H.y + dir.y * L * 1.2 };
  const head = { x: H.x + dir.x * L * 1.45, y: H.y + dir.y * L * 1.45 };
  let wrist = { x: neck.x - nrm.x * 0.06 * L, y: neck.y - nrm.y * 0.06 * L };
  // The elbow hangs off the clasped hands at the neck: flat on the mat at the start, swung
  // forward onto the knee at the top. Interpolating the forearm relative to the neck keeps it
  // rising with the torso, as a real curl does.
  const neck0 = { x: H.x + U.x * L * 1.2, y: H.y + U.y * L * 1.2 };
  const elbow0 = { x: neck0.x, y: H.y + 0.12 * L };
  const arm0 = { x: elbow0.x - neck0.x, y: elbow0.y - neck0.y };
  const topA = (105 * Math.PI) / 180;
  const neckTop = {
    x: H.x + (Math.cos(topA) * U.x + Math.sin(topA) * N.x) * L * 1.2,
    y: H.y + (Math.cos(topA) * U.y + Math.sin(topA) * N.y) * L * 1.2,
  };
  const eTop = { x: K.x - 0.12 * L, y: K.y - 0.08 * L };
  const armTop = { x: eTop.x - neckTop.x, y: eTop.y - neckTop.y };
  let elbow = { x: neck.x + arm0.x + (armTop.x - arm0.x) * s, y: neck.y + arm0.y + (armTop.y - arm0.y) * s };
  if (opts.elbowFloor) elbow = { x: S.x + U.x * 0.25 * L, y: H.y + 0.12 * L };
  if (opts.elbowUp) elbow = { x: S.x, y: S.y - 0.45 * L };
  // Hands let go and reach forward along the thighs.
  if (opts.handsOff) wrist = { x: S.x + nrm.x * L, y: S.y + nrm.y * L };
  return { head, shoulder: S, elbow, wrist, hip: H, knee: K, ankle: A };
}

export function simulateSitUps(
  reps: RepSpec[],
  opts: { fps?: number; noisePx?: number; farVis?: number; setupMs?: number; partner?: boolean; seed?: number; tailMs?: number } = {},
): SitUpSim {
  const fps = opts.fps ?? 30;
  const dt = 1000 / fps;
  const r = rng(opts.seed ?? 7);
  const goT = opts.setupMs ?? 2000;
  const tops: number[] = [];
  // Build a timeline of (t → theta, s, flags).
  type Seg = { t0: number; t1: number; f: (u: number) => { theta: number; s: number; flags: Parameters<typeof body>[2] } };
  const segs: Seg[] = [];
  let t = goT + 300;
  const startUp = reps[0]?.elbowsUpAtBottom ?? false;
  segs.push({ t0: 0, t1: t, f: () => ({ theta: 0, s: 0, flags: { elbowUp: startUp } }) });
  reps.forEach((spec, i) => {
    // If the next sit-up starts without the elbows back on the mat, this one's descent keeps them up.
    const nextUp = reps[i + 1]?.elbowsUpAtBottom ?? false;
    const top = spec.top ?? 105;
    const reach = spec.reach ?? 1;
    const rise = spec.riseMs ?? 600;
    const hold = spec.holdMs ?? 120;
    const fall = spec.fallMs ?? 600;
    const rest = spec.restMs ?? 250;
    const before = spec.elbowsUpAtBottom;
    if (before) {
      segs.push({ t0: t, t1: t + rest, f: () => ({ theta: 0, s: 0, flags: { elbowUp: true } }) });
      t += rest;
    }
    const base = t;
    segs.push({
      t0: t,
      t1: t + rise,
      f: (u) => {
        const theta = top * smooth(u);
        const s = reach * smooth((theta - 15) / (top - 15));
        return { theta, s: spec.pushOff && theta < 65 ? 0 : s, flags: { handsOff: spec.handsOff && u > 0.15, elbowFloor: spec.pushOff && theta < 65, elbowUp: before && u < 0.2 } };
      },
    });
    tops.push(base + rise - goT);
    t += rise;
    segs.push({ t0: t, t1: t + hold, f: () => ({ theta: top, s: reach, flags: { handsOff: spec.handsOff } }) });
    t += hold;
    segs.push({
      t0: t,
      t1: t + fall,
      f: (u) => {
        const theta = top * (1 - smooth(u));
        return { theta, s: reach * smooth((theta - 15) / (top - 15)), flags: { elbowUp: nextUp && theta < 40 } };
      },
    });
    t += fall;
    if (!nextUp) {
      segs.push({ t0: t, t1: t + rest, f: () => ({ theta: 0, s: 0, flags: {} }) });
      t += rest;
    }
  });
  const end = t + (opts.tailMs ?? 600);
  segs.push({ t0: t, t1: end, f: () => ({ theta: 0, s: 0, flags: {} }) });

  const frames: SitUpSim["frames"] = [];
  for (let now = 0; now <= end; now += dt) {
    const seg = segs.find((s) => now >= s.t0 && now < s.t1) ?? segs[segs.length - 1];
    const u = (now - seg.t0) / Math.max(1, seg.t1 - seg.t0);
    const state = seg.f(u);
    const j = body(state.theta, state.s, state.flags);
    const pose = makePose(j, { near: "left", farVis: opts.farVis ?? 0.15, noisePx: opts.noisePx ?? 2, r });
    let partner: Pose | undefined;
    if (opts.partner) {
      // Kneeling partner holding the feet, upright.
      const px = A.x + 70;
      partner = makePose(
        {
          head: { x: px, y: 300 },
          shoulder: { x: px, y: 350 },
          elbow: { x: px - 40, y: 420 },
          wrist: { x: A.x + 10, y: A.y - 10 },
          hip: { x: px + 10, y: 480 },
          knee: { x: px + 20, y: 585 },
          ankle: { x: px + 140, y: 585 },
        },
        { near: "right", farVis: 0.6, noisePx: 2, r },
      );
    }
    frames.push({ t: Math.round(now * 100) / 100, pose, partner });
  }
  return { frames, goT, tops };
}
