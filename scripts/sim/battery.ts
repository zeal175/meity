// Synthetic captures for the battery analyzers: known geometry in, known answer out.
// Every simulation builds frames on the same calibrated scale the analyzer is given, so the
// expected value is exact and any error comes from the analyzer itself.
import type { Calibration } from "../../lib/tests/calibration";
import type { PreciseFrame } from "../../lib/tests/types";
import { lineXAtY } from "../../lib/vision/geometry";
import type { MotionBlob, MotionSample } from "../../lib/vision/motion";
import type { Pose, SegMask, Vec } from "../../lib/vision/types";
import { gauss, makePose, rng, type Joints } from "./pose";

export interface Step {
  t: number;
  poses: Pose[];
  motion?: MotionSample | null;
  /** The precise look for this frame, built only when the analyzer asks for it. */
  precise?: () => PreciseFrame | null;
  level?: { pitch: number; roll: number } | null;
}

export interface Sim {
  steps: Step[];
  /** When the coach presses start (armed) or GO sounds (countdown). */
  startT: number;
  width: number;
  height: number;
  calibration: Calibration;
  expected: number;
}

function smooth(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
}

function times(fps: number, endMs: number): number[] {
  const out: number[] = [];
  for (let t = 0; t <= endMs; t += 1000 / fps) out.push(t);
  return out;
}

/** Person mask rasterised from a point-in-shape test at half the frame resolution. */
function rasterMask(W: number, H: number, inside: (x: number, y: number) => boolean, k = 0.5): SegMask {
  const w = Math.round(W * k);
  const h = Math.round(H * k);
  const data = new Float32Array(w * h);
  for (let my = 0; my < h; my++) {
    for (let mx = 0; mx < w; mx++) {
      if (inside((mx + 0.5) / k, (my + 0.5) / k)) data[my * w + mx] = 1;
    }
  }
  return { width: w, height: h, data };
}

/** Distance from p to segment a–b with flat ends (points beyond the ends are "far"). */
function bandDist(p: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  const u = ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2;
  if (u < 0 || u > 1) return Infinity;
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / Math.sqrt(L2);
}

const withNoise = (j: Joints, near: "left" | "right", r: () => number, noisePx: number, farVis = 0.2): Pose =>
  makePose(j, { near, noisePx, r, farVis });

// ---------------------------------------------------------------- height

export function simHeight(o: {
  statureCm: number;
  fps?: number;
  noisePx?: number;
  seed?: number;
  /** Where the heel landmarks land on the wall scale (cm): 1 against the wall, below 0 standing out from it. */
  heelCm?: number;
  /** From this time (ms) on, the heels are this much higher (cm): rising onto the toes. */
  raiseAt?: number;
  raiseCm?: number;
  /** Shoulders moved sideways (px): leaning. */
  leanPx?: number;
  /** How far the frame reaches below the floor (cm); 5 by default. */
  belowFloorCm?: number;
  /** Where the lower wall mark really is (cm); it is always typed as 100. 0: tapped at the floor. */
  lowMarkAtCm?: number;
}): Sim {
  const W = 720;
  const H = 1260 + Math.round((o.belowFloorCm ?? 5) * 4);
  const ppc = 4;
  const yAt = (cm: number) => 1260 - cm * ppc;
  const r = rng(o.seed ?? 3);
  const S = o.statureCm;
  const cx = 420;
  const headRy = 11.5 * ppc;
  const headRx = 8.5 * ppc;
  // Camera geometry: lens at the centre row, D from the wall; the vertex is 10 cm in front of the
  // wall, so its ray lands on the wall scale a little further from the lens height (parallax).
  const lensCm = (1260 - H / 2) / ppc;
  const D = (0.72 * Math.max(W, H)) / (100 * ppc);
  const wallCm = lensCm + ((S - lensCm) * D) / (D - 0.1);
  const headC = { x: cx, y: yAt(wallCm) + headRy };
  const earY = headC.y + 2;
  const side = (sign: number, heel: number): Joints => ({
    head: { x: cx + sign * 30, y: earY },
    shoulder: { x: cx + sign * 70 + (o.leanPx ?? 0), y: yAt(S * 0.82) },
    elbow: { x: cx + sign * 80, y: yAt(S * 0.67) },
    wrist: { x: cx + sign * 82, y: yAt(S * 0.5) },
    hip: { x: cx + sign * 40, y: yAt(S * 0.53) },
    knee: { x: cx + sign * 40, y: yAt(S * 0.28) },
    ankle: { x: cx + sign * 40, y: yAt(heel + 3) },
    heel: { x: cx + sign * 40, y: yAt(heel) },
    toe: { x: cx + sign * 45, y: yAt(0) },
  });
  const heelAt = o.heelCm ?? 1;
  const joints: Joints = { ...side(-1, heelAt), far: side(1, heelAt) };
  const raised: Joints = { ...side(-1, heelAt + (o.raiseCm ?? 0)), far: side(1, heelAt + (o.raiseCm ?? 0)) };
  const inHead = (x: number, y: number) => ((x - headC.x) / headRx) ** 2 + ((y - headC.y) / headRy) ** 2 <= 1;
  const inBody = (x: number, y: number) => y >= headC.y + headRy * 0.8 && Math.abs(x - cx) < 90 && y <= yAt(0);
  const mask = rasterMask(W, H, (x, y) => inHead(x, y) || inBody(x, y));
  const grey = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) grey[y * W + x] = inHead(x + 0.5, y + 0.5) ? 60 : inBody(x + 0.5, y + 0.5) ? 90 : 200;
  const precisePose = makePose(joints, { near: "left", farVis: 0.9, noisePx: 0 });
  const steps: Step[] = times(o.fps ?? 30, 7000).map((t) => ({
    t,
    poses: [makePose(o.raiseAt != null && t >= o.raiseAt ? raised : joints, { near: "left", farVis: 0.9, noisePx: o.noisePx ?? 1.5, r })],
    precise: () => ({ pose: precisePose, mask, grey: { x: 0, y: 0, width: W, height: H, data: grey } }),
    level: { pitch: 0.4, roll: 0.6 },
  }));
  return {
    steps,
    startT: 1500,
    width: W,
    height: H,
    calibration: {
      marks: { low: { x: 300, y: yAt(o.lowMarkAtCm ?? 100), value: 100 }, high: { x: 300, y: yAt(200), value: 200 } },
      lines: {},
      width: W,
      height: H,
    },
    expected: S,
  };
}

// ---------------------------------------------------------------- sit and reach

export function simSitReach(o: {
  holdCm: number;
  fps?: number;
  noisePx?: number;
  seed?: number;
  kneeBent?: boolean;
  creep?: boolean;
  mask?: boolean;
  /** The hands rest on the feet: the person mask runs on past the fingertips into the foot. */
  handsOnFeet?: boolean;
  /** How long the furthest point is held (ms); 2600 by default. */
  holdMs?: number;
}): Sim {
  const W = 1280;
  const H = 720;
  const ppc = 4;
  const xAt = (cm: number) => 400 + cm * ppc;
  const tapeY = 556;
  const hand = 0.108 * 150 * ppc;
  const r = rng(o.seed ?? 9);
  const reach = (t: number): number => {
    const s = t / 1000;
    if (o.creep) return s < 1.5 ? 15 : Math.min(15 + (s - 1.5) * 1.5, 40) - (s > 12 ? (s - 12) * 6 : 0);
    const back = 3.5 + (o.holdMs ?? 2600) / 1000;
    if (s < 1.5) return 15;
    if (s < 3.5) return 15 + (o.holdCm - 15) * smooth((s - 1.5) / 2);
    if (s < back) return o.holdCm + 0.2 * Math.sin(s * 7);
    if (s < back + 1) return o.holdCm - (o.holdCm - 18) * smooth(s - back);
    return 18;
  };
  const body = (t: number) => {
    const F = { x: xAt(reach(t)), y: tapeY - 4 };
    const S0 = { x: F.x - 200, y: 420 };
    const L = Math.hypot(F.x - S0.x, F.y - S0.y);
    const d = { x: (F.x - S0.x) / L, y: (F.y - S0.y) / L };
    const Wr = { x: F.x - hand * d.x, y: F.y - hand * d.y };
    const E = { x: Wr.x - 100 * d.x, y: Wr.y - 100 * d.y };
    const Sh = { x: E.x - 112 * d.x, y: E.y - 112 * d.y };
    const joints: Joints = {
      head: { x: Sh.x + 30, y: Sh.y - 40 },
      shoulder: Sh,
      elbow: E,
      wrist: Wr,
      hip: { x: 192, y: 540 },
      knee: { x: 342, y: o.kneeBent ? 492 : 545 },
      ankle: { x: 480, y: 550 },
      heel: { x: 470, y: 556 },
      toe: { x: 500, y: 538 },
    };
    return { joints, F, Wr, E, Sh };
  };
  const steps: Step[] = times(o.fps ?? 30, 9000).map((t) => {
    const b = body(t);
    return {
      t,
      poses: [withNoise(b.joints, "left", r, o.noisePx ?? 1.5)],
      precise: o.mask
        ? () => {
            const pose = makePose(b.joints, { near: "left", noisePx: 0 });
            const mask = rasterMask(W, H, (x, y) => {
              const p = { x, y };
              return (
                bandDist(p, b.Sh, b.E) <= 9 ||
                bandDist(p, b.E, b.Wr) <= 8 ||
                bandDist(p, b.Wr, b.F) <= 6 ||
                (o.handsOnFeet === true && x >= b.F.x - 12 && x <= b.F.x + 140 && y >= b.F.y - 70 && y <= b.F.y + 60) ||
                (x >= 180 && x <= 500 && y >= 530 && y <= 560)
              );
            });
            return { pose, mask, grey: null };
          }
        : undefined,
    };
  });
  return {
    steps,
    startT: 1000,
    width: W,
    height: H,
    calibration: {
      marks: { a: { x: xAt(10), y: tapeY, value: 10 }, b: { x: xAt(40), y: tapeY, value: 40 } },
      lines: {},
      width: W,
      height: H,
    },
    expected: o.holdCm,
  };
}

// ---------------------------------------------------------------- vertical jump

export function simVerticalJump(o: {
  jumpCm?: number;
  fps?: number;
  noisePx?: number;
  seed?: number;
  shuffle?: boolean;
  heelsUpReach?: boolean;
  /** From 3.05 s the feet sit this much higher in the picture: turned or moved after the standing reach. */
  stanceShiftCm?: number;
  /** Feet pointing at the camera: heel and toe one above the other, the toe lower in the picture. */
  feetToCamera?: boolean;
}): Sim & { flightCm: number } {
  const W = 720;
  const H = 1280;
  const ppc = 3;
  const yAt = (cm: number) => 1250 - cm * ppc;
  const r = rng(o.seed ?? 21);
  const h = o.jumpCm ?? 35;
  const g = 981;
  const v0 = Math.sqrt(2 * g * h);
  const T = (2 * v0) / g;
  const tTake = 3650;
  const tLand = tTake + T * 1000;
  const state = (t: number) => {
    const s = t / 1000;
    let off = 0;
    let heel = o.heelsUpReach && s < 3 ? 6 : 0;
    let arm = 1;
    let feet = 0;
    let shift = 0;
    if (o.shuffle && s > 2.6) shift = 30 * smooth((s - 2.6) / 0.4);
    if (s < 2.5) arm = 1;
    else if (s < 3.0) arm = 1 - (s - 2.5) / 0.5;
    else if (s < 3.4) {
      arm = 0;
      off = -15 * smooth((s - 3.0) / 0.4);
    } else if (t < tTake) {
      const k = (t - 3400) / (tTake - 3400);
      off = -15 + 23 * smooth(k);
      heel = 8 * smooth(k);
      arm = smooth(k);
    } else if (t < tLand) {
      const tau = (t - tTake) / 1000;
      const y = v0 * tau - 0.5 * g * tau * tau;
      off = 8 + y;
      heel = 8;
      feet = y;
      arm = 1;
    } else {
      const k = Math.min(1, (t - tLand) / 300);
      off = 8 - 18 * smooth(k);
      heel = 8 * (1 - smooth(Math.min(1, (t - tLand) / 100)));
      arm = 1 - smooth(k);
    }
    return { off, heel, arm, feet, shift };
  };
  const pose = (t: number): Pose => {
    const st = state(t);
    const X = (x: number) => x + st.shift * ppc;
    const lift = o.stanceShiftCm && t >= 3050 ? o.stanceShiftCm : 0;
    // Facing the camera, the floor rises away from it: the heel shows 9 cm above the toe when flat.
    const heelX = (x: number) => (o.feetToCamera ? x + 12 : x);
    const toeX = (x: number) => (o.feetToCamera ? x - 55 : x);
    const heelUp = o.feetToCamera ? 9 : 0;
    const sh = 122 + st.off;
    const up = { e: sh + 28, w: sh + 53 };
    const down = { e: sh - 27, w: sh - 50 };
    const eY = down.e + (up.e - down.e) * st.arm;
    const wY = down.w + (up.w - down.w) * st.arm;
    const j: Joints = {
      head: { x: X(375), y: yAt(138 + st.off) },
      shoulder: { x: X(360), y: yAt(sh) },
      elbow: { x: X(362), y: yAt(eY) },
      wrist: { x: X(363 + 5 * (1 - st.arm)), y: yAt(wY) },
      hip: { x: X(355), y: yAt(80 + st.off) },
      knee: { x: X(365), y: yAt(45 + st.off) },
      ankle: { x: X(350), y: yAt(st.feet + lift + 8 + 0.75 * st.heel) },
      heel: { x: X(heelX(340)), y: yAt(st.feet + lift + heelUp + st.heel) },
      toe: { x: X(toeX(409)), y: yAt(st.feet + lift) },
      far: {
        elbow: { x: X(358), y: yAt(sh - 27) },
        wrist: { x: X(362), y: yAt(sh - 50) },
        ankle: { x: X(345), y: yAt(st.feet + lift + 8 + 0.75 * st.heel) },
        heel: { x: X(heelX(335)), y: yAt(st.feet + lift + heelUp + st.heel) },
        toe: { x: X(toeX(404)), y: yAt(st.feet + lift) },
      },
    };
    return withNoise(j, "left", r, o.noisePx ?? 1.5, 0.6);
  };
  const steps: Step[] = times(o.fps ?? 60, 5200).map((t) => ({ t, poses: [pose(t)], level: { pitch: 0.5, roll: 0.5 } }));
  // Standing reach = shoulder 122 + 53 to the wrist + hand 0.108 × 150; jump adds 8 on the toes + flight.
  return {
    steps,
    startT: 500,
    width: W,
    height: H,
    calibration: {
      marks: { low: { x: 200, y: yAt(150), value: 150 }, high: { x: 200, y: yAt(250), value: 250 } },
      lines: {},
      width: W,
      height: H,
    },
    expected: 8 + h,
    flightCm: h,
  };
}

// ---------------------------------------------------------------- broad jump

export function simBroadJump(o: {
  landCm: number;
  toeStartCm?: number;
  fps?: number;
  noisePx?: number;
  seed?: number;
  handDownCm?: number | null;
  mask?: boolean;
  /** Before the start the athlete walks in this much nearer the camera (cm lower in the picture). */
  walkInCm?: number;
  /** The feet are lost in the air (motion blur on a slow phone). */
  blurInAir?: boolean;
  /** Peak lift of the feet (cm); 30 by default. */
  liftCm?: number;
}): Sim {
  const W = 1280;
  const H = 720;
  const ppc = 3;
  const xAt = (cm: number) => 200 + cm * ppc;
  const yAt = (cm: number) => 600 - cm * ppc;
  const r = rng(o.seed ?? 33);
  const foot = 22;
  const toe0 = o.toeStartCm ?? -3;
  const heel0 = toe0 - foot;
  const tTake = 2600;
  const T = 550;
  const tLand = tTake + T;
  const state = (t: number) => {
    let heel = heel0;
    let lift = 0;
    let off = 0;
    let lean = 0;
    if (t >= 2000 && t < tTake) off = -20 * smooth((t - 2000) / 600);
    else if (t >= tTake && t < tLand) {
      const k = (t - tTake) / T;
      heel = heel0 + (o.landCm - heel0) * k;
      lift = 4 * (o.liftCm ?? 30) * k * (1 - k);
      off = -20 + 20 * smooth(k * 2);
      lean = 20 * k;
    } else if (t >= tLand) {
      heel = o.landCm;
      off = -25 * smooth((t - tLand) / 250);
      lean = 25;
    }
    return { heel, lift, off, lean };
  };
  const joints = (t: number): Joints => {
    const j = standJoints(t);
    const drop = o.walkInCm && t < 900 ? o.walkInCm * ppc : 0;
    if (!drop) return j;
    const move = (p: { x: number; y: number }) => ({ x: p.x, y: p.y + drop });
    return {
      head: move(j.head),
      shoulder: move(j.shoulder),
      elbow: move(j.elbow),
      wrist: move(j.wrist),
      hip: move(j.hip),
      knee: move(j.knee),
      ankle: move(j.ankle),
      heel: move(j.heel!),
      toe: move(j.toe!),
    };
  };
  const standJoints = (t: number): Joints => {
    const st = state(t);
    const hx = st.heel;
    const hand = o.handDownCm != null && t > tLand + 250 ? Math.min(1, (t - tLand - 250) / 200) : 0;
    const wristStand = { x: xAt(hx + 30 + st.lean), y: yAt(70 + st.off) };
    const wristDown = { x: xAt(o.handDownCm ?? 0), y: yAt(0) };
    const wrist = { x: wristStand.x + (wristDown.x - wristStand.x) * hand, y: wristStand.y + (wristDown.y - wristStand.y) * hand };
    return {
      head: { x: xAt(hx + 14 + st.lean * 1.4), y: yAt(138 + st.off + st.lift) },
      shoulder: { x: xAt(hx + 10 + st.lean), y: yAt(122 + st.off + st.lift) },
      elbow: { x: xAt(hx + 22 + st.lean), y: yAt(98 + st.off + st.lift) },
      wrist: { x: wrist.x, y: hand ? wrist.y : wrist.y - st.lift * ppc },
      hip: { x: xAt(hx + 6 + st.lean * 0.5), y: yAt(80 + st.off + st.lift) },
      knee: { x: xAt(hx + 18), y: yAt(45 + st.off * 0.5 + st.lift) },
      ankle: { x: xAt(hx + 5), y: yAt(8 + st.lift) },
      heel: { x: xAt(hx), y: yAt(st.lift) },
      toe: { x: xAt(hx + foot), y: yAt(st.lift) },
    };
  };
  const steps: Step[] = times(o.fps ?? 60, 5000).map((t) => {
    const j = joints(t);
    const pose = withNoise(j, "left", r, o.noisePx ?? 1.5, 0.5);
    if (o.blurInAir && t > tTake && t < tLand) for (let i = 27; i <= 32; i++) pose.kp[i] = { ...pose.kp[i], v: 0.1 };
    return {
      t,
      poses: [pose],
      precise: o.mask
        ? () => {
            const pose = makePose(j, { near: "left", noisePx: 0, farVis: 0.5 });
            const mask = rasterMask(W, H, (x, y) => {
              const p = { x, y };
              const inFoot = x >= j.heel!.x && x <= j.toe!.x && y >= j.heel!.y - 8 * ppc && y <= j.heel!.y;
              return inFoot || bandDist(p, j.ankle, j.knee) <= 14 || bandDist(p, j.knee, j.hip) <= 16 || bandDist(p, j.hip, j.shoulder) <= 22;
            });
            return { pose, mask, grey: null };
          }
        : undefined,
    };
  });
  return {
    steps,
    startT: 1000,
    width: W,
    height: H,
    calibration: {
      marks: { m1: { x: xAt(100), y: 600, value: 100 }, m2: { x: xAt(200), y: 600, value: 200 } },
      lines: { line: { a: { x: 180, y: 640 }, b: { x: 220, y: 560 } } },
      width: W,
      height: H,
    },
    expected: o.handDownCm ?? o.landCm,
  };
}

// ---------------------------------------------------------------- medicine ball

function blob(x0: number, y0: number, x1: number, y1: number, sx: number, sy: number, share = 0.6): MotionBlob {
  const area = Math.max(1, ((x1 - x0) / sx) * ((y1 - y0) / sy) * share);
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, area, torsoX: (x0 + x1) / 2 };
}

export function simMedicineBall(o: { vx: number; vy: number; fps?: number; seed?: number; noBall?: boolean }): Sim {
  const W = 1280;
  const H = 720;
  const ppc = 1.2;
  const ground = 600;
  const g = 981 * ppc;
  const rBall = 10 * ppc;
  const fps = o.fps ?? 30;
  const r = rng(o.seed ?? 5);
  const tRelease = 2450;
  const release = { x: 205, y: 360 };
  const gw = 224;
  const gh = 126;
  const sx = W / gw;
  const sy = H / gh;
  // Ball path: flight, one bounce, then a roll to a stop.
  const tC = (() => {
    const a = 0.5 * g;
    const b = o.vy;
    const c = release.y + rBall - ground;
    return (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a);
  })();
  const contactX = release.x + o.vx * tC;
  const vyC = o.vy + g * tC;
  const ball = (t: number): Vec | null => {
    if (t < tRelease) return null;
    const s = (t - tRelease) / 1000;
    if (s <= tC) return { x: release.x + o.vx * s, y: release.y + o.vy * s + 0.5 * g * s * s };
    const u = s - tC;
    const vy2 = -0.35 * vyC;
    const tB = (-2 * vy2) / g;
    if (u <= tB) return { x: contactX + 0.7 * o.vx * u, y: ground - rBall + vy2 * u + 0.5 * g * u * u };
    const w = u - tB;
    const v3 = 0.5 * 0.7 * o.vx;
    const stopAt = 0.6;
    const ww = Math.min(w, stopAt);
    return { x: contactX + 0.7 * o.vx * tB + v3 * ww - (v3 / (2 * stopAt)) * ww * ww, y: ground - rBall };
  };
  const yAt = (cm: number) => ground - cm * ppc;
  const joints = (t: number): Joints => {
    const s = t / 1000;
    // Facing away from the throw (towards −x). Arms: chest → between the legs → overhead → back.
    let wristY = 105;
    let wristX = 175;
    if (s >= 1.5 && s < 2.1) {
      const k = smooth((s - 1.5) / 0.6);
      wristY = 105 - 60 * k;
      wristX = 175 - 10 * k;
    } else if (s >= 2.1 && s < 2.45) {
      const k = smooth((s - 2.1) / 0.35);
      wristY = 45 + 145 * k;
      wristX = 165 + 40 * k;
    } else if (s >= 2.45) {
      const k = smooth((s - 2.45) / 0.6);
      wristY = 190 - 60 * k;
      wristX = 205 + 30 * k;
    }
    const back = s > 2.45 ? 40 * smooth((s - 2.45) / 0.6) : 0;
    const X = (cm: number) => 200 + (cm - 200) * ppc + back * ppc;
    return {
      head: { x: X(185), y: yAt(140) },
      shoulder: { x: X(190), y: yAt(122) },
      elbow: { x: X((190 + wristX) / 2), y: yAt((122 + wristY) / 2) },
      wrist: { x: X(wristX), y: yAt(wristY) },
      hip: { x: X(192), y: yAt(80) },
      knee: { x: X(188), y: yAt(45) },
      ankle: { x: X(194), y: yAt(8) },
      heel: { x: X(198), y: yAt(0) },
      toe: { x: X(176), y: yAt(0) },
    };
  };
  let prevBall: Vec | null = null;
  let prevBox: { x0: number; y0: number; x1: number; y1: number } | null = null;
  const steps: Step[] = times(fps, 5500).map((t) => {
    const j = joints(t);
    const pose = withNoise(j, "right", r, 1.5, 0.5);
    const xs = pose.kp.filter((p) => p.v >= 0.3).map((p) => p.x);
    const ys = pose.kp.filter((p) => p.v >= 0.3).map((p) => p.y);
    const box = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    const blobs: MotionBlob[] = [];
    // The athlete's own movement shows up inside the athlete's box.
    if (prevBox && t > 1500 && t < 3200) blobs.push(blob(box.x0 + 4, box.y0 + 4, box.x1 - 4, box.y1 - 4, sx, sy, 0.3));
    const b = o.noBall ? null : ball(t);
    if (b && prevBall && (Math.abs(b.x - prevBall.x) > 0.5 || Math.abs(b.y - prevBall.y) > 0.5)) {
      blobs.push(
        blob(
          Math.min(b.x, prevBall.x) - rBall,
          Math.min(b.y, prevBall.y) - rBall,
          Math.max(b.x, prevBall.x) + rBall,
          Math.max(b.y, prevBall.y) + rBall,
          sx,
          sy,
        ),
      );
    }
    // Sensor noise: small specks the size filter must drop.
    if (r() < 0.3) {
      const nx = 300 + r() * 900;
      const ny = 100 + r() * 450;
      blobs.push(blob(nx, ny, nx + 5, ny + 5, sx, sy, 1));
    }
    prevBall = b;
    prevBox = box;
    blobs.sort((p, q) => q.area - p.area);
    return { t, poses: [pose], motion: { energy: blobs.length ? 0.01 : 0, blobs, gw, gh, sx, sy } };
  });
  const expectedCm = (contactX - 200) / ppc - 0.3 * 10;
  return {
    steps,
    startT: 1000,
    width: W,
    height: H,
    calibration: {
      marks: { m1: { x: 200 + 300 * ppc, y: ground, value: 300 }, m2: { x: 200 + 600 * ppc, y: ground, value: 600 } },
      lines: { line: { a: { x: 190, y: 640 }, b: { x: 210, y: 560 } } },
      width: W,
      height: H,
    },
    expected: expectedCm / 100,
  };
}

// ---------------------------------------------------------------- 30 m sprint

export function simSprint(o: {
  fps?: number;
  seed?: number;
  fidgetAt?: number | null;
  neverStill?: boolean;
  /** A hand-held phone: the whole picture changes between frames, throughout or during the run only. */
  cameraMoves?: "always" | "run";
}): Sim {
  const W = 1280;
  const H = 720;
  const fps = o.fps ?? 60;
  const r = rng(o.seed ?? 8);
  const gw = 224;
  const gh = 126;
  const sx = W / gw;
  const sy = H / gh;
  const start = { a: { x: 100, y: 400 }, b: { x: 110, y: 600 } };
  const finish = { a: { x: 1180, y: 400 }, b: { x: 1190, y: 600 } };
  const ppm = 36;
  const feetY = 560;
  const tall = 58;
  const x0 = lineXAtY(start.a, start.b, feetY) - 0.5 * ppm;
  const t0 = 4000;
  const dist = (tau: number) => (tau <= 0 ? 0 : tau <= 2 ? 1.75 * tau * tau : 7 + 7 * (tau - 2));
  const xAt = (t: number) => x0 + ppm * dist((t - t0) / 1000);
  const chestLead = 0.07 * tall;
  const finishX = lineXAtY(finish.a, finish.b, feetY);
  // Chest at the finish plane: x0 + ppm·d + lead = finishX.
  const dFinish = (finishX - chestLead - x0) / ppm;
  const tauFinish = dFinish <= 7 ? Math.sqrt(dFinish / 1.75) : 2 + (dFinish - 7) / 7;
  let prevT: number | null = null;
  const steps: Step[] = times(fps, 13_000).map((t) => {
    const blobs: MotionBlob[] = [];
    if (prevT != null) {
      const tau = (t - t0) / 1000;
      const sway = o.neverStill && t < t0 ? 8 * Math.sin(t / 150) : 0;
      const xa = xAt(prevT) + sway;
      const xb = xAt(t) + sway;
      const mid = (xa + xb) / 2;
      let area = 0;
      if (t >= t0) area = 28 * Math.min(1, 0.3 + 1.4 * tau);
      else if (o.neverStill) area = 4 + 3 * r();
      else if (o.fidgetAt != null && t >= o.fidgetAt && t < o.fidgetAt + 300) area = 12;
      else area = r() < 0.4 ? r() * 1.2 : 0;
      if (area > 0.5) {
        const half = 8 + Math.abs(xb - xa) / 2;
        blobs.push({ x0: mid - half, y0: feetY - tall, x1: mid + half, y1: feetY, cx: mid, cy: feetY - tall / 2, area, torsoX: mid });
      }
    }
    prevT = t;
    const moving = o.cameraMoves === "always" || (o.cameraMoves === "run" && t >= t0 + 500 && t < t0 + 2500);
    return { t, poses: [], motion: { energy: moving ? 0.3 + 0.2 * r() : blobs.length ? 0.01 : 0, blobs, gw, gh, sx, sy } };
  });
  return {
    steps,
    startT: 1000,
    width: W,
    height: H,
    calibration: { marks: {}, lines: { start, finish }, width: W, height: H },
    expected: tauFinish,
  };
}

// ---------------------------------------------------------------- 4 × 10 m shuttle

export function simShuttle(o: {
  fps?: number;
  noisePx?: number;
  seed?: number;
  missTouch?: number | null;
  legMs?: number;
  /** The touching wrist lands this far (cm) short of the line instead of over it. */
  touchShortCm?: number;
  /** The runner is out of view for 0.5 s either side of these turns (1-based). */
  hideTurns?: number[];
  /** The runner is out of view for this long (ms) in the middle of the second leg. */
  hideMidMs?: number;
}): Sim {
  const W = 1280;
  const H = 720;
  const fps = o.fps ?? 30;
  const r = rng(o.seed ?? 17);
  const a = { a: { x: 150, y: 450 }, b: { x: 170, y: 650 } };
  const b = { a: { x: 1150, y: 450 }, b: { x: 1170, y: 650 } };
  const feetY = 620;
  const xa = lineXAtY(a.a, a.b, feetY);
  const xb = lineXAtY(b.a, b.b, feetY);
  const go = 2000;
  const L = o.legMs ?? 2400;
  const legs: Array<[number, number]> = [
    [-0.03, 0.955],
    [0.955, 0.045],
    [0.045, 0.955],
    [0.955, -0.3],
  ];
  const sAt = (t: number): { s: number; leg: number } => {
    if (t < go) return { s: legs[0][0], leg: 0 };
    let tt = t - go;
    for (let i = 0; i < 4; i++) {
      const dur = i === 3 ? L * 1.15 : L;
      if (tt <= dur || i === 3) {
        const [s0, s1] = legs[i];
        return { s: s0 + (s1 - s0) * smooth(tt / dur), leg: i };
      }
      tt -= dur;
    }
    return { s: legs[3][1], leg: 3 };
  };
  const turnT = (i: number) => go + L * (i + 1);
  const chest = (0.18 * 50) / (xb - xa);
  // Finish: chest (s − lead) crosses 0 on the fourth leg.
  let lo = go + 3 * L;
  let hi = go + 3 * L + L * 1.15;
  for (let k = 0; k < 60; k++) {
    const m = (lo + hi) / 2;
    if (sAt(m).s - chest > 0) lo = m;
    else hi = m;
  }
  const expected = ((lo + hi) / 2 - go) / 1000;
  const steps: Step[] = times(fps, go + 4 * L + 2000).map((t) => {
    const { s, leg } = sAt(t);
    const x = xa + (xb - xa) * s;
    const facing = leg % 2 === 0 ? 1 : -1;
    let wrist: Vec = { x: x + facing * 5, y: feetY - 95 };
    for (let i = 0; i < 3; i++) {
      const tt = turnT(i);
      if (t >= tt - 250 && t <= tt + 200 && o.missTouch !== i + 1) {
        const over = o.touchShortCm != null ? -o.touchShortCm * ((xb - xa) / 1000) : 15;
        const lineX = i % 2 === 0 ? xb + over : xa - over;
        wrist = { x: lineX, y: feetY - 15 };
      }
    }
    const j: Joints = {
      head: { x: x + facing * 10, y: feetY - 160 },
      shoulder: { x, y: feetY - 140 },
      elbow: { x: (x + wrist.x) / 2 - facing * 6, y: (feetY - 140 + wrist.y) / 2 },
      wrist,
      hip: { x, y: feetY - 90 },
      knee: { x: x + facing * 8, y: feetY - 48 },
      ankle: { x, y: feetY - 8 },
      heel: { x: x - facing * 5, y: feetY },
      toe: { x: x + facing * 15, y: feetY - 3 },
    };
    const pose = withNoise(j, facing === 1 ? "left" : "right", r, o.noisePx ?? 1.5);
    const hidden =
      (o.hideTurns ?? []).some((n) => Math.abs(t - turnT(n - 1)) <= 500) ||
      (o.hideMidMs != null && Math.abs(t - (go + L * 1.5)) <= o.hideMidMs / 2);
    return { t, poses: hidden ? [] : [pose] };
  });
  return {
    steps,
    startT: go,
    width: W,
    height: H,
    calibration: { marks: {}, lines: { a, b }, width: W, height: H },
    expected,
  };
}

export { gauss };
