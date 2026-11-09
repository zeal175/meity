"use client";

// TEMPORARY real-video validation harness: runs the capture pipeline (pose → tracker →
// analyzer) frame by frame on a clip, exactly as CaptureScreen does for an uploaded video,
// but without dropping frames. Delete before building the app.
import { useEffect, useState } from "react";
import { canvasPainter, drawCalibration, drawSkeleton } from "@/components/capture/overlay";
import type { Calibration } from "@/lib/tests/calibration";
import { capturePlan } from "@/lib/tests/plans";
import type { Outcome, PreciseFrame, TestEvent } from "@/lib/tests/types";
import type { Sex, TestCode } from "@/lib/types";
import { poseCentre } from "@/lib/vision/filters";
import { dist } from "@/lib/vision/geometry";
import { MotionSensor } from "@/lib/vision/motion";
import { AthletePipeline } from "@/lib/vision/pipeline";
import { createPoseEngine, getPoseEngine, type PoseEngine } from "@/lib/vision/runtime";
import type { Pose } from "@/lib/vision/types";
import { ZoomAssist, type ZoomEngines } from "@/lib/vision/zoom";

type P = { x: number; y: number };

interface Job {
  name: string;
  url: string;
  code: TestCode;
  fps: number;
  from?: number;
  to?: number;
  /** Process every Nth frame, to mimic a slow phone. */
  every?: number;
  /** Seconds. analyzer.start() here; earlier frames are pre-roll the analyzer watches. Default: from. */
  startAt?: number;
  marks?: Record<string, P & { value: number }>;
  lines?: Record<string, { a: P; b: P }>;
  heightCm?: number | null;
  sex?: Sex;
  dob?: string;
  windowMs?: number | null;
  ballKg?: number | null;
  cpu?: boolean;
  /** Closer look for a missed athlete (on by default when the plan prefers a pose). */
  zoom?: boolean;
}

interface Row {
  t: number;
  n: number;
  a: boolean;
  z: boolean;
  zr: string | null;
  primary: string;
  status: string;
  gauge: number | null;
  cue: string | null;
  caption: string;
}

interface Result {
  name: string;
  code: TestCode;
  frames: number;
  delegate: string;
  inferMs: number;
  preciseFrames: number;
  started: number | null;
  stoppedAt: number;
  stop: "finished" | "maxMs" | "end";
  outcome: Pick<Outcome, "value" | "validity" | "invalidReason" | "feedback" | "confidence" | "quality" | "details"> & {
    events: TestEvent[];
  };
  live: TestEvent[];
  keyFrameT: number | null;
  ms: number;
}

const KEEP = [0, 7, 8, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];

const store: {
  results: Record<string, Result>;
  rows: Record<string, Row[]>;
  poses: Record<string, Array<{ t: number; kp: number[][] | null; others: number }>>;
  status: Record<string, string>;
  keyFrames: Record<string, string>;
} = { results: {}, rows: {}, poses: {}, status: {}, keyFrames: {} };

function seek(video: HTMLVideoElement, s: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      video.removeEventListener("seeked", done);
      resolve();
    };
    video.addEventListener("seeked", done);
    video.currentTime = s;
  });
}

let scratch: HTMLCanvasElement | null = null;
function preciseLook(engine: PoseEngine | null, video: HTMLVideoElement, w: number, h: number, athlete: Pose | null): PreciseFrame | null {
  if (!engine) return null;
  if (!scratch) scratch = document.createElement("canvas");
  if (scratch.width !== w) scratch.width = w;
  if (scratch.height !== h) scratch.height = h;
  const g = scratch.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(video, 0, 0, w, h);
  let result;
  try {
    result = engine.detect(scratch, w, h);
  } catch {
    return null;
  }
  let index = 0;
  if (athlete && result.poses.length > 1) {
    const c = poseCentre(athlete);
    let best = Infinity;
    result.poses.forEach((pose, i) => {
      const d = dist(poseCentre(pose), c);
      if (d < best) {
        best = d;
        index = i;
      }
    });
  }
  const rgba = g.getImageData(0, 0, w, h).data;
  const grey = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; i < grey.length; i++, j += 4) grey[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return { pose: result.poses[index] ?? null, mask: result.masks[index] ?? null, grey: { x: 0, y: 0, width: w, height: h, data: grey } };
}

async function run(job: Job): Promise<Result> {
  const began = performance.now();
  const plan = capturePlan(job.code);
  if (!plan) throw new Error(`no plan for ${job.code}`);
  store.status[job.name] = "loading";
  const blob = await fetch(job.url).then((r) => {
    if (!r.ok) throw new Error(`${r.status} ${job.url}`);
    return r.blob();
  });
  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.style.cssText = "width:320px;display:block";
  document.getElementById("dv-video")?.replaceChildren(video);
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("video error"));
  });
  const W = video.videoWidth;
  const H = video.videoHeight;
  const from = job.from ?? 0;
  const to = Math.min(job.to ?? video.duration, video.duration - 0.5 / job.fps);
  const cal: Calibration = { marks: job.marks ?? {}, lines: job.lines ?? {}, width: W, height: H };
  const analyzer = plan.make({
    calibration: cal,
    athlete: { heightCm: job.heightCm ?? null, sex: job.sex ?? "male", dob: job.dob ?? "2010-06-01" },
    windowMs: job.windowMs ?? null,
    ballKg: job.ballKg ?? null,
  });
  // Fresh VIDEO engines per clip: a cached one carries the last clip's tracking into frame 1.
  const engine = plan.pose
    ? await createPoseEngine({ model: "lite", mode: "VIDEO", numPoses: plan.pose.numPoses, preferCpu: job.cpu })
    : null;
  const precise =
    plan.precise || analyzer.needsPrecise
      ? await getPoseEngine({ model: "full", mode: "IMAGE", numPoses: 2, segmentation: true, preferCpu: job.cpu }).catch(() => null)
      : null;
  const pipeline = plan.pose
    ? new AthletePipeline(plan.pose.choose, { minCutoff: plan.pose.minCutoff, beta: plan.pose.beta }, { prefer: plan.pose.prefer })
    : null;
  const motion = plan.motion ? new MotionSensor(224, 20) : null;
  const prefer = plan.pose?.prefer;
  const zoom = prefer && job.zoom !== false ? new ZoomAssist(prefer) : null;
  const zoomEngines: ZoomEngines | null = zoom
    ? {
        search: await getPoseEngine({ model: "lite", mode: "IMAGE", numPoses: 2, preferCpu: job.cpu }),
        follow: await createPoseEngine({ model: "lite", mode: "VIDEO", numPoses: 2, preferCpu: job.cpu }),
      }
    : null;
  let tickNo = 0;
  const startAtMs = (job.startAt ?? from) * 1000;
  const rows: Row[] = [];
  const poses: Array<{ t: number; kp: number[][] | null; others: number }> = [];
  const live: TestEvent[] = [];
  let started: number | null = null;
  let frames = 0;
  let inferSum = 0;
  let preciseFrames = 0;
  let lastT = 0;
  let stop: Result["stop"] = "end";
  const every = Math.max(1, job.every ?? 1);
  const k0 = Math.ceil(from * job.fps - 0.5);
  const k1 = Math.floor(to * job.fps - 0.5);
  store.status[job.name] = "running";
  for (let k = k0; k <= k1; k += every) {
    const s = (k + 0.5) / job.fps;
    await seek(video, s);
    const t = Math.round(s * 1e6) / 1e3;
    let found: Pose[] = [];
    tickNo++;
    if (engine && !(zoom?.following && tickNo % 3 !== 0)) {
      const r = engine.detect(video, W, H, t);
      found = r.poses;
      inferSum += r.inferenceMs;
    }
    if (zoom && zoomEngines) {
      found = zoom.step(video, W, H, t, found, zoomEngines);
      inferSum += zoom.lastMs;
    }
    const tracked = pipeline ? pipeline.process(found, t) : { athlete: null, raw: null, others: found, athleteId: null };
    const m = motion ? motion.sample(video, { x: 0, y: 0, w: W, h: H }) : null;
    if (started == null && t >= startAtMs) {
      analyzer.start(t);
      started = t;
    }
    let pf: PreciseFrame | null = null;
    if (analyzer.needsPrecise?.(t)) {
      pf = preciseLook(precise, video, W, H, tracked.athlete);
      if (pf) preciseFrames++;
    }
    analyzer.push({
      t,
      width: W,
      height: H,
      athlete: tracked.athlete,
      raw: tracked.raw,
      others: tracked.others,
      athleteId: tracked.athleteId,
      motion: m,
      precise: pf,
      level: null,
    });
    for (const e of analyzer.drainEvents()) live.push(e);
    const v = analyzer.view(t);
    rows.push({
      t,
      n: found.length,
      a: !!tracked.athlete,
      z: !!zoom?.following,
      zr: zoom?.region ? `${zoom.region.x},${zoom.region.y},${zoom.region.s}` : null,
      primary: v.primary,
      status: v.status,
      gauge: v.gauge == null ? null : Math.round(v.gauge * 100) / 100,
      cue: v.cue?.text ?? null,
      caption: v.caption,
    });
    poses.push({
      t,
      kp: tracked.raw ? KEEP.map((i) => [Math.round(tracked.raw!.kp[i].x), Math.round(tracked.raw!.kp[i].y), Math.round(tracked.raw!.kp[i].v * 100) / 100]) : null,
      others: tracked.others.length,
    });
    frames++;
    lastT = t;
    if (frames % 10 === 0) store.status[job.name] = `running ${s.toFixed(2)}s / ${to.toFixed(2)}s`;
    if (started != null) {
      if (analyzer.finished) {
        stop = "finished";
        break;
      }
      if (t - started > plan.maxMs) {
        stop = "maxMs";
        break;
      }
    }
  }
  const outcome = started != null ? analyzer.finish(lastT) : null;
  engine?.close();
  zoomEngines?.follow.close();
  const keyFrameT = analyzer.keyFrameTime?.() ?? null;

  // Evidence still: the decisive frame with the analyzer's marks, the skeleton and the calibration.
  const at = keyFrameT ?? lastT;
  await seek(video, at / 1000);
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d");
  if (g) {
    g.drawImage(video, 0, 0, W, H);
    const painter = canvasPainter(g, { scale: 1, ox: 0, oy: 0, w: W, h: H }, 1);
    let near = poses[0];
    for (const p of poses) if (Math.abs(p.t - at) < Math.abs(near.t - at)) near = p;
    if (near?.kp) {
      const kp = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, v: 0 }));
      KEEP.forEach((idx, j) => {
        kp[idx] = { x: near.kp![j][0], y: near.kp![j][1], z: 0, v: near.kp![j][2] };
      });
      drawSkeleton(painter, { kp }, "good");
    }
    try {
      analyzer.draw?.(painter, at);
    } catch {
      // optional
    }
    drawCalibration(painter, plan.calibration, cal, null);
    store.keyFrames[job.name] = canvas.toDataURL("image/jpeg", 0.85);
  }
  URL.revokeObjectURL(url);

  const result: Result = {
    name: job.name,
    code: job.code,
    frames,
    delegate: engine?.delegate ?? "none",
    inferMs: frames ? Math.round((inferSum / frames) * 10) / 10 : 0,
    preciseFrames,
    started,
    stoppedAt: lastT,
    stop,
    outcome: outcome
      ? {
          value: outcome.value,
          validity: outcome.validity,
          invalidReason: outcome.invalidReason,
          feedback: outcome.feedback,
          confidence: outcome.confidence,
          quality: outcome.quality,
          details: outcome.details,
          events: outcome.events,
        }
      : { value: null, validity: "recapture", invalidReason: "never started", feedback: "", confidence: null, quality: "low", details: {}, events: [] },
    live,
    keyFrameT,
    ms: Math.round(performance.now() - began),
  };
  store.results[job.name] = result;
  store.rows[job.name] = rows;
  store.poses[job.name] = poses;
  store.status[job.name] = "done";
  return result;
}

/** One still through an IMAGE-mode engine, optionally on a crop; keypoints mapped back to frame pixels. */
async function probe(
  url: string,
  s: number,
  crop: { x: number; y: number; w: number; h: number } | null,
  opts: { model?: "lite" | "full"; numPoses?: number; minDetection?: number; minPresence?: number; scale?: number } = {},
) {
  const blob = await fetch(url).then((r) => r.blob());
  const src = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.src = src;
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("video error"));
  });
  await seek(video, s);
  const c = crop ?? { x: 0, y: 0, w: video.videoWidth, h: video.videoHeight };
  const k = opts.scale ?? 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(c.w * k);
  canvas.height = Math.round(c.h * k);
  canvas.getContext("2d")!.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
  const engine = await getPoseEngine({
    model: opts.model ?? "lite",
    mode: "IMAGE",
    numPoses: opts.numPoses ?? 2,
    minDetection: opts.minDetection,
    minPresence: opts.minPresence,
  });
  const r = engine.detect(canvas, canvas.width, canvas.height);
  // Picture of what was found, full frame, crop outlined.
  const full = document.createElement("canvas");
  full.width = video.videoWidth;
  full.height = video.videoHeight;
  const fg = full.getContext("2d")!;
  fg.drawImage(video, 0, 0);
  const painter = canvasPainter(fg, { scale: 1, ox: 0, oy: 0, w: full.width, h: full.height }, 1);
  for (const p of r.poses) {
    drawSkeleton(painter, { kp: p.kp.map((q) => ({ ...q, x: c.x + q.x / k, y: c.y + q.y / k })) }, "good");
  }
  fg.strokeStyle = "#ff0";
  fg.lineWidth = 3;
  fg.strokeRect(c.x, c.y, c.w, c.h);
  store.keyFrames[`probe ${s}s ${crop ? `${c.x},${c.y},${c.w}x${c.h}` : "full"} ${opts.model ?? "lite"}`] = full.toDataURL("image/jpeg", 0.8);
  URL.revokeObjectURL(src);
  return r.poses.map((p) => {
    const at = (i: number) => [Math.round(c.x + p.kp[i].x / k), Math.round(c.y + p.kp[i].y / k), Math.round(p.kp[i].v * 100) / 100];
    return { nose: at(0), shoulder: [at(11), at(12)], hip: [at(23), at(24)], knee: [at(25), at(26)], elbow: [at(13), at(14)] };
  });
}

/** A strip of frames from a finished run with the tracked athlete drawn, to eyeball tracking. */
async function strip(name: string, url: string, times: number[], cols = 4, tileW = 480) {
  const poses = store.poses[name] ?? [];
  const blob = await fetch(url).then((r) => r.blob());
  const src = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.muted = true;
  video.preload = "auto";
  video.src = src;
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("video error"));
  });
  const W = video.videoWidth;
  const H = video.videoHeight;
  const k = tileW / W;
  const tileH = Math.round(H * k);
  const rows = Math.ceil(times.length / cols);
  const out = document.createElement("canvas");
  out.width = cols * tileW;
  out.height = rows * tileH;
  const g = out.getContext("2d")!;
  for (let i = 0; i < times.length; i++) {
    const s = times[i];
    await seek(video, s);
    const ox = (i % cols) * tileW;
    const oy = Math.floor(i / cols) * tileH;
    g.drawImage(video, ox, oy, tileW, tileH);
    let near = poses[0];
    for (const p of poses) if (Math.abs(p.t - s * 1000) < Math.abs(near.t - s * 1000)) near = p;
    if (near?.kp) {
      const kp = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, v: 0 }));
      KEEP.forEach((idx, j) => {
        kp[idx] = { x: near.kp![j][0], y: near.kp![j][1], z: 0, v: near.kp![j][2] };
      });
      g.save();
      g.beginPath();
      g.rect(ox, oy, tileW, tileH);
      g.clip();
      const painter = canvasPainter(g, { scale: k, ox, oy, w: tileW, h: tileH }, 1);
      drawSkeleton(painter, { kp }, "good");
      // Left side red, right side blue, to catch a mirrored skeleton.
      for (const [idx, colour] of [
        [13, "#f33"],
        [25, "#f33"],
        [14, "#39f"],
        [26, "#39f"],
      ] as const) {
        g.fillStyle = colour;
        g.beginPath();
        g.arc(ox + kp[idx].x * k, oy + kp[idx].y * k, 5, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }
    g.fillStyle = "#000";
    g.fillRect(ox, oy, 120, 22);
    g.fillStyle = "#ff0";
    g.font = "16px monospace";
    g.fillText(`${s.toFixed(2)}s`, ox + 4, oy + 17);
  }
  URL.revokeObjectURL(src);
  store.keyFrames[`strip ${name}`] = out.toDataURL("image/jpeg", 0.8);
  return `${out.width}x${out.height}`;
}

/** Rows where what the coach sees changes (count, status, cue), to read a run at a glance. */
function timeline(name: string, max = 80) {
  const rows = store.rows[name] ?? [];
  const out: Row[] = [];
  let prev: Row | null = null;
  for (const r of rows) {
    if (!prev || r.primary !== prev.primary || r.status !== prev.status || r.cue !== prev.cue || r.caption !== prev.caption) out.push(r);
    prev = r;
  }
  return out.slice(0, max);
}

declare global {
  interface Window {
    __av?: unknown;
  }
}

export default function DevValidate() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const queue: Job[] = [];
    let busy = false;
    const pump = async () => {
      if (busy) return;
      busy = true;
      while (queue.length) {
        const job = queue.shift()!;
        try {
          await run(job);
        } catch (error) {
          store.status[job.name] = `error: ${error instanceof Error ? error.message : String(error)}`;
        }
        setTick((n) => n + 1);
      }
      busy = false;
    };
    window.__av = {
      store,
      timeline,
      run,
      probe,
      strip,
      enqueue(...jobs: Job[]) {
        for (const job of jobs) {
          store.status[job.name] = "queued";
          queue.push(job);
        }
        void pump();
        return jobs.map((j) => j.name);
      },
      status: () => ({ ...store.status }),
    };
    const id = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div style={{ height: "100dvh", overflow: "auto", padding: 12, background: "#222", color: "#eee", font: "12px system-ui" }}>
      <div id="dv-video" />
      <pre style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(store.status, null, 1)}</pre>
      {Object.entries(store.keyFrames).map(([name, src]) => (
        <figure key={name} style={{ margin: "8px 0" }}>
          <figcaption>
            {name}: {String(store.results[name]?.outcome.value)} · {store.results[name]?.outcome.validity}
          </figcaption>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img id={`kf-${name}`} src={src} alt={name} style={{ width: "100%", maxWidth: 960 }} />
        </figure>
      ))}
    </div>
  );
}
