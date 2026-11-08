// Synthetic poses for offline checks. Builds a full 33-point BlazePose-shaped skeleton from a
// few joint positions so analyzers can be exercised without a camera.
import type { Keypoint, Pose, Vec } from "../../lib/vision/types";

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gauss(r: () => number): number {
  const u = Math.max(1e-9, r());
  const v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export interface Joints {
  head: Vec;
  shoulder: Vec;
  elbow: Vec;
  wrist: Vec;
  hip: Vec;
  knee: Vec;
  ankle: Vec;
  heel?: Vec;
  toe?: Vec;
  /** The far side, if it differs from the near side (front views). */
  far?: Partial<Omit<Joints, "far">>;
}

export interface PoseOptions {
  near: "left" | "right";
  /** Visibility of the far side (side views hide it). */
  farVis?: number;
  nearVis?: number;
  noisePx?: number;
  r?: () => number;
}

const NEAR_LEFT = { shoulder: 11, elbow: 13, wrist: 15, index: 19, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31, ear: 7 };
const NEAR_RIGHT = { shoulder: 12, elbow: 14, wrist: 16, index: 20, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32, ear: 8 };

export function makePose(j: Joints, o: PoseOptions): Pose {
  const r = o.r ?? rng(1);
  const noise = o.noisePx ?? 0;
  const nearVis = o.nearVis ?? 0.95;
  const farVis = o.farVis ?? 0.2;
  const kp: Keypoint[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, v: 0 }));
  const put = (i: number, p: Vec, v: number) => {
    kp[i] = { x: p.x + gauss(r) * noise, y: p.y + gauss(r) * noise, z: 0, v };
  };
  const near = o.near === "left" ? NEAR_LEFT : NEAR_RIGHT;
  const far = o.near === "left" ? NEAR_RIGHT : NEAR_LEFT;
  const heel = j.heel ?? { x: j.ankle.x - 6, y: j.ankle.y + 6 };
  const toe = j.toe ?? { x: j.ankle.x + 18, y: j.ankle.y + 10 };
  const index = { x: j.wrist.x + (j.wrist.x - j.elbow.x) * 0.3, y: j.wrist.y + (j.wrist.y - j.elbow.y) * 0.3 };
  const f = { ...j, ...(j.far ?? {}) } as Joints;
  const fIndex = { x: f.wrist.x + (f.wrist.x - f.elbow.x) * 0.3, y: f.wrist.y + (f.wrist.y - f.elbow.y) * 0.3 };
  const fHeel = f.heel ?? { x: f.ankle.x - 6, y: f.ankle.y + 6 };
  const fToe = f.toe ?? { x: f.ankle.x + 18, y: f.ankle.y + 10 };
  put(near.shoulder, j.shoulder, nearVis);
  put(near.elbow, j.elbow, nearVis);
  put(near.wrist, j.wrist, nearVis);
  put(near.index, index, nearVis * 0.9);
  put(near.hip, j.hip, nearVis);
  put(near.knee, j.knee, nearVis);
  put(near.ankle, j.ankle, nearVis);
  put(near.heel, heel, nearVis * 0.9);
  put(near.toe, toe, nearVis * 0.9);
  put(near.ear, j.head, nearVis);
  put(far.shoulder, f.shoulder, farVis);
  put(far.elbow, f.elbow, farVis);
  put(far.wrist, f.wrist, farVis);
  put(far.index, fIndex, farVis * 0.9);
  put(far.hip, f.hip, farVis);
  put(far.knee, f.knee, farVis);
  put(far.ankle, f.ankle, farVis);
  put(far.heel, fHeel, farVis * 0.9);
  put(far.toe, fToe, farVis * 0.9);
  put(far.ear, f.head, farVis);
  for (const i of [0, 1, 2, 3, 4, 5, 6, 9, 10]) put(i, j.head, nearVis * 0.9);
  for (const [i, p] of [[17, j.wrist], [21, j.wrist], [18, f.wrist], [22, f.wrist]] as Array<[number, Vec]>) put(i, p, 0.5);
  return { kp };
}

/** Hides a joint (as the model does for occluded points: plausible position, low score). */
export function hide(pose: Pose, indices: number[], v = 0.1): Pose {
  const kp = pose.kp.map((p, i) => (indices.includes(i) ? { ...p, v } : p));
  return { kp };
}
