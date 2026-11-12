// Offline checks for the camera analyzers, on synthetic landmark sequences.
import { createBroadJump } from "../lib/tests/bjump";
import { createHeight } from "../lib/tests/height";
import { createMedicineBall } from "../lib/tests/medball";
import { createShuttle } from "../lib/tests/shuttle";
import { createSitReach } from "../lib/tests/sitreach";
import { chooseLyingPerson, createSitUps, lyingScore, SITUP_FIX } from "../lib/tests/situps";
import { createSprint } from "../lib/tests/sprint";
import type { Analyzer, Outcome } from "../lib/tests/types";
import { createVerticalJump, fitApex } from "../lib/tests/vjump";
import { poseCentre } from "../lib/vision/filters";
import { AthletePipeline, chooseLargest } from "../lib/vision/pipeline";
import type { PoseEngine } from "../lib/vision/runtime";
import type { Pose } from "../lib/vision/types";
import { searchSquares, squareAround, ZoomAssist, type Square } from "../lib/vision/zoom";
import {
  simBroadJump,
  simHeight,
  simMedicineBall,
  simShuttle,
  simSitReach,
  simSprint,
  simVerticalJump,
  type Sim,
} from "./sim/battery";
import { simulateSitUps, type RepSpec } from "./sim/situp";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

interface SimFrame {
  t: number;
  pose: Pose;
  partner?: Pose;
}

/** Runs frames through the same tracker + smoother the camera uses, then the analyzer. */
function run(
  analyzer: Analyzer,
  frames: SimFrame[],
  goT: number,
  choose: (poses: Pose[]) => number,
  opts: {
    partnerFirst?: boolean;
    dropEvery?: number;
    hideAthleteUntil?: number;
    hideAthleteAlways?: boolean;
    /** Called after each frame reaches the analyzer, e.g. to read what the screen shows. */
    onFrame?: (t: number) => void;
  } = {},
): Outcome {
  // Same tracker settings as the sit-up capture plan.
  const pipeline = new AthletePipeline(choose, {}, { prefer: lyingScore });
  let started = false;
  let lastT = 0;
  frames.forEach((frame, i) => {
    if (!started && frame.t >= goT) {
      analyzer.start(goT);
      started = true;
    }
    lastT = frame.t;
    if (analyzer.finished) return;
    if (opts.dropEvery && i % opts.dropEvery === 0) return;
    // The model sometimes finds only the upright partner while the athlete lies flat.
    const hidden = opts.hideAthleteAlways || (opts.hideAthleteUntil != null && frame.t < opts.hideAthleteUntil);
    const poses = hidden && frame.partner
      ? [frame.partner]
      : frame.partner
        ? opts.partnerFirst
          ? [frame.partner, frame.pose]
          : [frame.pose, frame.partner]
        : [frame.pose];
    const tracked = pipeline.process(poses, frame.t);
    analyzer.push({
      t: frame.t,
      width: 1280,
      height: 720,
      athlete: tracked.athlete,
      raw: tracked.raw,
      others: tracked.others,
      athleteId: tracked.athleteId,
    });
    opts.onFrame?.(frame.t);
  });
  return analyzer.finish(lastT);
}

function sitUps(reps: RepSpec[], sim: Parameters<typeof simulateSitUps>[1] = {}, windowMs = 45000, runOpts: Parameters<typeof run>[4] = {}) {
  const s = simulateSitUps(reps, sim);
  const outcome = run(createSitUps({ windowMs }), s.frames, s.goT, chooseLyingPerson, runOpts);
  return { outcome, sim: s };
}

/** Like sitUps, and also records what the live screen showed on every frame. */
function sitUpsLive(reps: RepSpec[], sim: Parameters<typeof simulateSitUps>[1] = {}, windowMs = 45000) {
  const s = simulateSitUps(reps, sim);
  const analyzer = createSitUps({ windowMs });
  const views: Array<{ t: number; caption: string; n: unknown; cue: string | null }> = [];
  const outcome = run(analyzer, s.frames, s.goT, chooseLyingPerson, {
    onFrame: (t) => {
      const v = analyzer.view(t);
      views.push({ t, caption: v.caption, n: v.captionParams?.n, cue: v.cue?.text ?? null });
    },
  });
  return { outcome, views, sim: s };
}

const good = (n: number, spec: RepSpec = {}): RepSpec[] => Array.from({ length: n }, () => ({ ...spec }));

// 1. Clean sit-ups, side view, far arm hidden (the case that never counted before).
{
  const { outcome } = sitUps(good(12));
  assert(outcome.validity === "valid", `clean sit-ups should be valid: ${outcome.invalidReason}`);
  assert(outcome.value === 12, `12 clean sit-ups, got ${outcome.value} (${JSON.stringify(outcome.events.map((e) => e.label))})`);
  assert(outcome.events.filter((e) => !e.ok).length === 0, "no fouls on clean sit-ups");
}

// 2. Noisier landmarks and a slow phone (15 fps).
{
  const { outcome } = sitUps(good(10), { fps: 15, noisePx: 4, seed: 3 });
  assert(outcome.value === 10, `15 fps with noise should still count 10, got ${outcome.value} ${JSON.stringify(outcome.events)}`);
}

// 3. Fast athlete: 1.0 s per sit-up.
{
  const { outcome } = sitUps(good(15, { riseMs: 380, holdMs: 60, fallMs: 380, restMs: 180 }), { fps: 30, noisePx: 2, seed: 11 });
  assert(outcome.value === 15, `fast sit-ups should count 15, got ${outcome.value}`);
}

// 4. Partial curl-ups never reach the knees.
{
  const reps = [...good(3), ...good(3, { top: 60, reach: 0.35 }), ...good(2)];
  const { outcome } = sitUps(reps);
  assert(outcome.value === 5, `3 good + 3 partial + 2 good = 5, got ${outcome.value}`);
  assert(outcome.events.filter((e) => e.label === "Elbows did not reach the knees").length === 3, "three partial reps flagged");
}

// 5. Rule (a): hands leave the neck.
{
  const reps = [...good(2), { handsOff: true }, ...good(2)];
  const { outcome } = sitUps(reps);
  assert(outcome.value === 4, `hands-off rep is not counted, got ${outcome.value}`);
  assert(outcome.events.some((e) => e.label === "Fingers not clasped behind the neck"), "hands-off foul reported");
}

// 6. Rule (b): pushing off the floor with the elbow.
{
  const reps = [...good(2), { pushOff: true }, ...good(1)];
  const { outcome } = sitUps(reps);
  assert(outcome.value === 3, `push-off rep is not counted, got ${outcome.value} ${JSON.stringify(outcome.events)}`);
  assert(outcome.events.some((e) => e.label === "Pushed off the floor with an elbow"), "push-off foul reported");
}

// 7. Rule (c): elbows not back on the mat before the next sit-up.
{
  const reps = [...good(2), { elbowsUpAtBottom: true }, ...good(1)];
  const { outcome } = sitUps(reps);
  assert(outcome.value === 3, `rep after a lifted-elbow bottom is not counted, got ${outcome.value} ${JSON.stringify(outcome.events)}`);
  assert(outcome.events.some((e) => e.label === "Elbows not back on the mat first"), "elbows-up foul reported");
}

// 7b. Elbows held up at the bottom of every sit-up, from the start position on: none count, the
//     screen keeps the correction up and shows the not-counted tally.
{
  const { outcome, views } = sitUpsLive(good(20, { elbowsUpAtBottom: true }));
  const labels = outcome.events.map((e) => e.label);
  assert(outcome.validity === "valid" && outcome.value === 0, `elbows up at every bottom counts none, got ${outcome.validity} ${outcome.value} ${JSON.stringify(labels)}`);
  assert(labels.length === 20 && labels.every((l) => l === "Elbows not back on the mat first"), `all 20 refused for the elbows, got ${JSON.stringify(labels)}`);
  const fix = SITUP_FIX["Elbows not back on the mat first"];
  assert(views.some((v) => v.cue === fix), "the correction stays on screen once the foul repeats");
  assert(views.some((v) => v.caption === "{s} s left · {n} not counted" && v.n === 20), "the live caption shows the not-counted tally");
}

// 7c. The first sit-up is judged like the rest: elbows up in the start position, then clean ones.
{
  const { outcome } = sitUps([{ elbowsUpAtBottom: true }, ...good(3)]);
  assert(outcome.value === 3, `first sit-up from raised elbows is not counted, got ${outcome.value} ${JSON.stringify(outcome.events.map((e) => e.label))}`);
  assert(outcome.events[0]?.label === "Elbows not back on the mat first", `the first sit-up's foul is reported, got ${outcome.events[0]?.label}`);
}

// 7d. The correction stays up only after the same foul twice in a row; a counted sit-up clears it.
{
  const fix = SITUP_FIX["Elbows not back on the mat first"];
  const once = sitUpsLive([...good(2), { elbowsUpAtBottom: true }, ...good(2)]);
  assert(once.outcome.value === 4, `one lifted-elbow bottom drops one sit-up, got ${once.outcome.value}`);
  assert(!once.views.some((v) => v.cue === fix), "a single foul does not leave a correction on screen");
  assert(once.views.some((v) => v.caption === "{s} s left · {n} not counted" && v.n === 1), "one foul shows 1 not counted");
  const twice = sitUpsLive([...good(1), { elbowsUpAtBottom: true }, { elbowsUpAtBottom: true }, ...good(2)], { tailMs: 2500 });
  assert(twice.outcome.value === 3, `two lifted-elbow bottoms drop two sit-ups, got ${twice.outcome.value}`);
  assert(twice.views.some((v) => v.cue === fix), "two fouls in a row leave the correction on screen");
  const end = twice.views[twice.views.length - 1];
  assert(end.cue == null, `a counted sit-up clears the correction, last cue ${end.cue}`);
  const clean = sitUpsLive(good(5));
  assert(clean.views.every((v) => v.caption !== "{s} s left · {n} not counted"), "clean sit-ups never show a not-counted tally");
}

// 8. Partner holding the feet, listed first by the model.
{
  const { outcome } = sitUps(good(8), { partner: true, seed: 5 }, 45000, { partnerFirst: true });
  assert(outcome.value === 8, `partner in frame should not change the count, got ${outcome.value}`);
}

// 9. Buzzer: a sit-up that reaches the knees after the window does not count.
{
  const { outcome, sim } = sitUps(good(6), {}, 5000);
  const inside = sim.tops.filter((t) => t <= 5000).length;
  assert(outcome.value === inside, `only sit-ups inside the window count: expected ${inside}, got ${outcome.value}`);
  assert(outcome.durationMs <= 5000, "duration is capped at the window");
}

// 9b. The first two frames show the athlete lying, then they are sitting up (a model still
//     settling on a new stream, or a glitch): not a sit-up. Only the real sit-ups after it count.
{
  const s = simulateSitUps(good(4), { fps: 25, seed: 21 });
  const top = s.frames.find((f) => f.t >= s.goT + s.tops[0])!.pose;
  const lying = s.frames[0].pose;
  const frames: SimFrame[] = [
    { t: 0, pose: lying },
    { t: 40, pose: lying },
  ];
  let t = 80;
  for (let k = 0; k < 15; k++, t += 40) frames.push({ t, pose: top });
  for (const f of s.frames) frames.push({ t: t + f.t, pose: f.pose });
  const outcome = run(createSitUps({ windowMs: 45000 }), frames, 0, chooseLyingPerson);
  assert(outcome.value === 4, `a two-frame glitch is not a start position: expected 4, got ${outcome.value} ${JSON.stringify(outcome.events.map((e) => e.label))}`);
}

// 9c. Head-to-feet swaps while lying flat (MediaPipe does this to a supine athlete for a few
//     frames at a time): they must not add sit-ups, fouls or lost-sight calls.
{
  const mirror = (pose: Pose): Pose => {
    const hx = (pose.kp[23].x + pose.kp[24].x) / 2;
    return { kp: pose.kp.map((p) => ({ ...p, x: 2 * hx - p.x })) };
  };
  // Pipeline: one swapped frame is dropped, the next real one is used; a lasting swap is accepted.
  const lie = simulateSitUps(good(1), { fps: 30, seed: 2 });
  const pipe = new AthletePipeline(chooseLyingPerson, {}, { prefer: lyingScore });
  for (const f of lie.frames.slice(0, 20)) pipe.process([f.pose], f.t);
  const swapped = pipe.process([mirror(lie.frames[20].pose)], lie.frames[20].t);
  assert(swapped.athlete == null && swapped.athleteId != null, "a head-to-feet swap is dropped, not smoothed in");
  const next = pipe.process([lie.frames[21].pose], lie.frames[21].t);
  assert(next.athlete != null, "the real pose on the next frame is used");
  let accepted = false;
  for (const f of lie.frames.slice(22, 50)) if (pipe.process([mirror(f.pose)], f.t).athlete) accepted = true;
  assert(accepted, "a swap lasting most of a second is taken as the real orientation");

  // End to end: three swapped frames in the middle of every rest on the mat.
  const s = simulateSitUps(good(8), { fps: 30, seed: 17 });
  let streak = 0;
  let flips = 0;
  const frames = s.frames.map((f) => {
    streak = f.t > s.goT && lyingScore(f.pose) > 0.97 ? streak + 1 : 0;
    if (streak >= 4 && streak <= 6) {
      flips += 1;
      return { ...f, pose: mirror(f.pose) };
    }
    return f;
  });
  assert(flips >= 8 * 3, `swaps injected: ${flips}`);
  const outcome = run(createSitUps({ windowMs: 45000 }), frames, s.goT, chooseLyingPerson);
  assert(
    outcome.value === 8 && outcome.events.every((e) => e.ok),
    `swaps at the bottom: expected 8 clean sit-ups, got ${outcome.value} ${JSON.stringify(outcome.events.filter((e) => !e.ok).map((e) => e.label))}`,
  );
}

// 8b. Real-video case: only the upright partner is found for the first seconds, so the tracker
//     locks onto her. Once the athlete is found the lock must move, and the sit-ups count.
{
  const s = simulateSitUps(good(10), { partner: true, seed: 9 });
  const hideUntil = s.goT + 2500;
  const outcome = run(createSitUps({ windowMs: 45000 }), s.frames, s.goT, chooseLyingPerson, { hideAthleteUntil: hideUntil });
  const after = s.tops.filter((t) => t > hideUntil + 1500).length;
  assert(
    outcome.value != null && outcome.value >= after && outcome.value <= 10,
    `athlete found after the partner: expected at least ${after} of 10, got ${outcome.value} ${JSON.stringify(outcome.events)}`,
  );
}

// 8f. The model misses the athlete for a frame while the partner is in view: the athlete's track
//     must stay empty for that frame, not take the partner (whose hips are a body length away).
{
  const s = simulateSitUps(good(2), { partner: true, seed: 6 });
  const pipeline = new AthletePipeline(chooseLyingPerson, {}, { prefer: lyingScore });
  let id: number | null = null;
  for (const f of s.frames.slice(0, 40)) id = pipeline.process([f.pose, f.partner!], f.t).athleteId;
  const f = s.frames[40];
  const gap = pipeline.process([f.partner!], f.t);
  assert(gap.athlete == null && gap.athleteId === id, `a frame without the athlete must not hand the partner over (got ${gap.athlete ? "a pose" : "none"})`);
  const g = s.frames[41];
  const back = pipeline.process([g.pose, g.partner!], g.t);
  assert(back.athleteId === id && back.raw === g.pose, "the athlete is picked up again on the next frame");
}

// 8c. Only the partner is ever found: ask for a retake instead of reporting 0 sit-ups.
{
  const s = simulateSitUps(good(6), { partner: true, seed: 4 });
  const outcome = run(createSitUps({ windowMs: 45000 }), s.frames, s.goT, chooseLyingPerson, { hideAthleteAlways: true });
  assert(outcome.validity === "recapture", `partner-only attempt should ask for a retake, got ${outcome.validity} ${outcome.value}`);
}

// 8d. Real-video case: the full-frame detector never finds the small athlete lying side-on, only
//     the partner. The zoom finds the athlete in a crop and follows them, so every sit-up counts.
//     8e: when the full frame already shows the athlete lying, the zoom never runs.
{
  const squares = searchSquares(1280, 720);
  assert(squares.length === 3 && squares.every((q) => q.s === 720 && q.y === 0), `landscape search squares: ${JSON.stringify(squares)}`);
  assert(searchSquares(720, 1280).length === 3 && searchSquares(720, 720).length === 4, "portrait and square frames are covered too");
  const sq = squareAround({ x0: 1100, y0: 400, x1: 1260, y1: 560 }, 1280, 720);
  assert(sq.x + sq.s <= 1280 && sq.y + sq.s <= 720 && sq.x <= 1100 && sq.s >= 256, `follow square stays in the frame: ${JSON.stringify(sq)}`);

  const zoomRun = (fullFrameSeesAthlete: boolean) => {
    const s = simulateSitUps(good(10), { partner: true, seed: 12, setupMs: 3000 });
    let current: Pose | null = null;
    let calls = 0;
    const inside = (pose: Pose, q: Square) => {
      const c = poseCentre(pose);
      return c.x >= q.x && c.x <= q.x + q.s && c.y >= q.y && c.y <= q.y + q.s;
    };
    const fake = (mode: "IMAGE" | "VIDEO"): PoseEngine => ({
      model: "lite",
      mode,
      delegate: "CPU",
      detect(image, width) {
        calls++;
        const q = (image as unknown as { square: Square }).square;
        const k = width / q.s;
        const poses = current && inside(current, q) ? [{ kp: current.kp.map((p) => ({ ...p, x: (p.x - q.x) * k, y: (p.y - q.y) * k })) }] : [];
        return { poses, masks: [], inferenceMs: 1 };
      },
      close() {},
    });
    const zoom = new ZoomAssist(lyingScore, {}, (_source, square) => ({ square }) as unknown as TexImageSource);
    const engines = { search: fake("IMAGE"), follow: fake("VIDEO") };
    const analyzer = createSitUps({ windowMs: 45000 });
    const pipeline = new AthletePipeline(chooseLyingPerson, {}, { prefer: lyingScore });
    let started = false;
    let lastT = 0;
    for (const frame of s.frames) {
      if (!started && frame.t >= s.goT) {
        analyzer.start(s.goT);
        started = true;
      }
      lastT = frame.t;
      current = frame.pose;
      const full = fullFrameSeesAthlete ? [frame.pose, frame.partner!] : [frame.partner!];
      const poses = zoom.step(null as unknown as CanvasImageSource, 1280, 720, frame.t, full, engines);
      const tracked = pipeline.process(poses, frame.t);
      analyzer.push({ t: frame.t, width: 1280, height: 720, athlete: tracked.athlete, raw: tracked.raw, others: tracked.others, athleteId: tracked.athleteId });
    }
    return { outcome: analyzer.finish(lastT), calls };
  };
  const missed = zoomRun(false);
  assert(missed.outcome.value === 10, `zoom should find the athlete the full frame misses: expected 10, got ${missed.outcome.value} ${missed.outcome.validity} ${JSON.stringify(missed.outcome.events.map((e) => e.label))}`);
  const seen = zoomRun(true);
  assert(seen.outcome.value === 10 && seen.calls === 0, `athlete in the full frame: no zoom needed (calls ${seen.calls}), count ${seen.outcome.value}`);
}

// 10. Athlete leaves the frame for most of the attempt: recapture.
{
  const s = simulateSitUps(good(10));
  const frames = s.frames.map((f) => (f.t > s.goT + 2000 ? { ...f, pose: { kp: f.pose.kp.map((p) => ({ ...p, v: 0.05 })) } } : f));
  const outcome = run(createSitUps({ windowMs: 45000 }), frames, s.goT, chooseLyingPerson);
  assert(outcome.validity === "recapture", `mostly hidden athlete should ask for a retake, got ${outcome.validity}`);
}

// ---------------------------------------------------------------- battery analyzers

/** Runs a simulated capture the way the camera screen does: pipeline, precise frames on request. */
function simulate(
  analyzer: Analyzer,
  sim: Sim,
  choose: (poses: Pose[]) => number = chooseLargest,
  /** A slow phone: frames that arrive while the full model looks at one frame are lost. */
  opts: { preciseCostMs?: number } = {},
): Outcome {
  const pipeline = new AthletePipeline(choose);
  let started = false;
  let lastT = 0;
  let busyUntil = -Infinity;
  for (const step of sim.steps) {
    if (step.t < busyUntil) continue;
    if (!started && step.t >= sim.startT) {
      analyzer.start(sim.startT);
      started = true;
    }
    lastT = step.t;
    if (analyzer.finished) break;
    const tracked = step.poses.length ? pipeline.process(step.poses, step.t) : { athlete: null, raw: null, others: [], athleteId: null };
    const wants = analyzer.needsPrecise?.(step.t) ?? false;
    const precise = wants && step.precise ? step.precise() : null;
    if (wants && opts.preciseCostMs) busyUntil = step.t + opts.preciseCostMs;
    analyzer.push({
      t: step.t,
      width: sim.width,
      height: sim.height,
      athlete: tracked.athlete,
      raw: tracked.raw,
      others: tracked.others,
      motion: step.motion ?? null,
      precise,
      level: step.level ?? null,
    });
    analyzer.drainEvents();
  }
  return analyzer.finish(lastT);
}

function near(outcome: Outcome, expected: number, tolerance: number, label: string): void {
  assert(outcome.value != null, `${label}: no value (${outcome.validity}: ${outcome.invalidReason})`);
  const error = outcome.value! - expected;
  assert(
    Math.abs(error) <= tolerance,
    `${label}: expected ${expected.toFixed(2)} ±${tolerance}, got ${outcome.value} (${outcome.feedback})`,
  );
}

// 11–12. Height against two wall marks, read from the person mask.
for (const stature of [152.3, 118]) {
  const sim = simHeight({ statureCm: stature });
  const outcome = simulate(createHeight({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "valid", `height ${stature}: ${outcome.invalidReason}`);
  near(outcome, sim.expected, 0.6, `height ${stature}`);
}

// 12b. Height: a good stance says so before start, and the readings go on while the line says "hold still".
{
  const sim = simHeight({ statureCm: 150 });
  const analyzer = createHeight({ calibration: sim.calibration });
  const pipeline = new AthletePipeline(chooseLargest);
  for (const step of sim.steps.filter((s) => s.t < sim.startT)) {
    const tracked = pipeline.process(step.poses, step.t);
    analyzer.push({ t: step.t, width: sim.width, height: sim.height, athlete: tracked.athlete, raw: tracked.raw, others: [], level: step.level ?? null });
  }
  const coach = analyzer.view(sim.startT).coach;
  assert(coach?.id === "ready" && coach.tone === "good", `height: good stance before start should say ready, got ${coach?.id} (${analyzer.problem()})`);
}

// 12c–12g. Height stance mistakes: each is named on screen, and none gives a number.
for (const [label, options, id, why] of [
  // -18 cm on the wall scale puts the heel landmarks ~30 cm out from the wall: a step away.
  ["heels away from the wall", { heelCm: -18, belowFloorCm: 30 }, "offWall", /away from the wall/],
  // Up on the toes once the reading has started.
  ["heels raised", { raiseAt: 1800, raiseCm: 7 }, "heelsUp", /off the floor/],
  // The lower mark tapped at the floor but left at its 100 cm value: heels read 100 cm up.
  ["marks typed wrong", { lowMarkAtCm: 0 }, "marksOff", /marks did not match the floor/],
  ["leaning", { leanPx: 40 }, "lean", /leaning/],
  ["moving", { noisePx: 9 }, "moving", /kept moving/],
] as const) {
  const sim = simHeight({ statureCm: 150, ...options });
  const analyzer = createHeight({ calibration: sim.calibration });
  const outcome = simulate(analyzer, sim);
  const coach = analyzer.view(sim.steps[sim.steps.length - 1].t).coach;
  assert(coach?.id === id && coach.tone === "bad", `height, ${label}: coach should say ${id}, got ${coach?.id}`);
  assert(outcome.validity === "recapture" && why.test(outcome.invalidReason ?? ""), `height, ${label}: expected a retake naming the problem, got ${outcome.validity}: ${outcome.invalidReason}`);
}

// 12h. Flat heels whose landmark sits high (seen from the front it is a guess), or a few
// centimetres off the wall: neither is called a problem, and the height is read.
for (const [label, options] of [
  ["heel landmark 8 cm up", { heelCm: 8 }],
  ["heels 12 cm off the wall", { heelCm: -4.5 }],
] as const) {
  const sim = simHeight({ statureCm: 150, ...options });
  const outcome = simulate(createHeight({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "valid", `height, ${label}: ${outcome.validity}: ${outcome.invalidReason}`);
  near(outcome, sim.expected, 0.6, `height, ${label}`);
}

// 13–16. Sit and reach: mask fingertip, landmark fingertip, bent knees, a creep with no hold,
// webcam jitter, a slow phone, a slow full model, and a hold shorter than 2 s.
{
  const sim = simSitReach({ holdCm: 34, mask: true });
  const outcome = simulate(createSitReach({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(outcome.validity === "valid", `sit-reach: ${outcome.invalidReason}`);
  near(outcome, 34, 0.8, "sit-reach (mask)");
  assert(Number(outcome.details.maskFrames) >= 3, "sit-reach read the hold from the mask");
}
{
  const sim = simSitReach({ holdCm: 31 });
  const outcome = simulate(createSitReach({ calibration: sim.calibration, heightCm: 150 }), sim);
  near(outcome, 31, 1.2, "sit-reach (landmarks)");
}
{
  const sim = simSitReach({ holdCm: 30, kneeBent: true, mask: true });
  const outcome = simulate(createSitReach({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(
    outcome.validity === "invalid" && outcome.invalidReason === "Knees bent",
    `bent knees should be invalid, got ${outcome.validity} ${outcome.invalidReason}`,
  );
}
{
  // Real-video case: hands holding the feet. The mask runs on into the foot every time, so the
  // fingertip is the hand-length guess: say so, with low confidence, instead of a firm number.
  const sim = simSitReach({ holdCm: 32, mask: true, handsOnFeet: true });
  const outcome = simulate(createSitReach({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(Number(outcome.details.maskFrames) === 0 && Number(outcome.details.maskTries) >= 3, `mask tried and rejected: ${JSON.stringify(outcome.details)}`);
  assert(outcome.quality === "low" && (outcome.confidence ?? 100) < 50, `hands on the feet should be low confidence, got ${outcome.quality} ${outcome.confidence}`);
  assert(outcome.feedback.includes("could not be told apart from the feet"), `coach is told why: ${outcome.feedback}`);
}
{
  const sim = simSitReach({ holdCm: 30, creep: true });
  const outcome = simulate(createSitReach({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(outcome.validity === "recapture", `a steady creep has no 2 s hold, got ${outcome.validity} ${outcome.value}`);
}
// Each of these lost a real 2.6 s hold before the hold was timed instead of counted in frames.
for (const [label, o, preciseCostMs] of [
  // A hand held still on a webcam jitters by several pixels frame to frame.
  ["webcam jitter", { noisePx: 8 }, 0],
  // A slow phone delivers a few frames a second.
  ["8 fps", { fps: 8, noisePx: 5 }, 0],
  // The full model takes 300 ms per look, and the live frames behind it are lost.
  ["slow full model", { mask: true, noisePx: 3 }, 300],
] as const) {
  for (const seed of [1, 2, 3]) {
    const sim = simSitReach({ holdCm: 31, seed, ...o });
    const outcome = simulate(createSitReach({ calibration: sim.calibration, heightCm: 150 }), sim, chooseLargest, { preciseCostMs });
    assert(outcome.validity === "valid", `sit-reach ${label} seed ${seed}: ${outcome.validity} ${outcome.feedback}`);
    near(outcome, 31, 1.2, `sit-reach ${label} seed ${seed}`);
  }
}
{
  // Held for 1.3 s and let go: the reach is shown, but it does not count.
  const sim = simSitReach({ holdCm: 31, holdMs: 1300 });
  const outcome = simulate(createSitReach({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(
    outcome.validity === "invalid" && outcome.invalidReason === "Furthest point not held for 2 seconds",
    `a 1.3 s hold should not count, got ${outcome.validity} ${outcome.invalidReason}`,
  );
  near(outcome, 31, 1.2, "sit-reach short hold");
  assert(outcome.feedback.startsWith("Reached 31") && outcome.feedback.includes("Hold the furthest point still for 2 seconds."), `short hold feedback: ${outcome.feedback}`);
}

// 17–20. Vertical jump: 60 fps, 30 fps with noise, a shuffle, heels up for the standing reach,
// feet pointing at the camera, feet moved after the standing reach.
{
  const samples = Array.from({ length: 25 }, (_, i) => {
    const t = i * 16.7;
    return { t, cm: 200 + 260 * (t / 1000) - 490.5 * (t / 1000) ** 2 };
  });
  const apex = fitApex(samples);
  const truth = 200 + (260 * 260) / (4 * 490.5);
  assert(apex != null && apex.fitted && Math.abs(apex.cm - truth) < 0.05, `apex fit ${JSON.stringify(apex)} vs ${truth}`);
}
{
  const sim = simVerticalJump({ jumpCm: 35 });
  const outcome = simulate(createVerticalJump({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(outcome.validity === "valid", `vertical jump: ${outcome.validity} ${outcome.invalidReason}`);
  near(outcome, sim.expected, 1.5, "vertical jump 60 fps");
  const flight = Number(outcome.details.flightHeightCm);
  assert(Math.abs(flight - sim.flightCm) <= 2.5, `flight-time height ${flight}, expected ${sim.flightCm}`);
}
{
  const sim = simVerticalJump({ jumpCm: 28, fps: 30, noisePx: 2.5, seed: 4 });
  const outcome = simulate(createVerticalJump({ calibration: sim.calibration, heightCm: 150 }), sim);
  near(outcome, sim.expected, 2, "vertical jump 30 fps");
}
{
  const sim = simVerticalJump({ shuffle: true });
  const outcome = simulate(createVerticalJump({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(outcome.validity === "invalid", `a step before the jump is invalid, got ${outcome.validity} (${outcome.feedback})`);
}
{
  const sim = simVerticalJump({ heelsUpReach: true });
  const outcome = simulate(createVerticalJump({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(outcome.validity === "recapture", `no standing reach with heels up, got ${outcome.validity} ${outcome.value}`);
}
{
  // Feet pointing at the camera: the toe shows below the heel although the heels are down.
  const sim = simVerticalJump({ feetToCamera: true });
  const outcome = simulate(createVerticalJump({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(outcome.validity === "valid", `feet towards the camera are not heels up, got ${outcome.validity} ${outcome.invalidReason}`);
  near(outcome, sim.expected, 1.5, "vertical jump, feet towards the camera");
}
{
  // The feet turn or move after the standing reach: the floor line is learned again.
  const sim = simVerticalJump({ stanceShiftCm: 4 });
  const outcome = simulate(createVerticalJump({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(outcome.validity === "valid", `stance change before the jump: ${outcome.validity} ${outcome.invalidReason}`);
  near(outcome, sim.expected, 1.5, "vertical jump after a stance change");
  const flight = Number(outcome.details.flightHeightCm);
  assert(Math.abs(flight - sim.flightCm) <= 2.5, `flight-time height after a stance change ${flight}, expected ${sim.flightCm}`);
}

// 21–24. Broad jump: mask heel, landmark heel, toes over the line, a hand down behind the heels.
{
  const sim = simBroadJump({ landCm: 180, mask: true });
  const outcome = simulate(createBroadJump({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "valid", `broad jump: ${outcome.validity} ${outcome.invalidReason}`);
  near(outcome, 180, 2, "broad jump (mask)");
  assert(outcome.details.fromMask === true, "broad jump read the heels from the mask");
}
{
  const sim = simBroadJump({ landCm: 165, seed: 2 });
  const outcome = simulate(createBroadJump({ calibration: sim.calibration }), sim);
  near(outcome, 165, 3, "broad jump (landmarks)");
}
{
  const sim = simBroadJump({ landCm: 170, toeStartCm: 5, mask: true });
  const outcome = simulate(createBroadJump({ calibration: sim.calibration }), sim);
  assert(
    outcome.validity === "invalid" && /line/.test(outcome.invalidReason ?? ""),
    `toes over the line, got ${outcome.validity} ${outcome.invalidReason}`,
  );
}
{
  const sim = simBroadJump({ landCm: 180, handDownCm: 150, mask: true });
  const outcome = simulate(createBroadJump({ calibration: sim.calibration }), sim);
  near(outcome, 150, 3, "broad jump hand down");
  assert(outcome.details.contactBy === "hand", "nearest contact is the hand");
}

// 24b–24d. Broad jumps the floor line alone missed: the athlete walked in nearer the camera
// before standing at the line, the feet were lost in the air on a slow phone, and a low jump.
for (const [label, options, tolerance] of [
  ["walked in first", { landCm: 175, walkInCm: 15, mask: true }, 3],
  ["7 fps, feet blurred in the air", { landCm: 170, fps: 7, blurInAir: true }, 5],
  ["low feet in the air at 10 fps", { landCm: 160, fps: 10, liftCm: 4 }, 5],
] as const) {
  const sim = simBroadJump(options);
  const outcome = simulate(createBroadJump({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "valid", `broad jump, ${label}: ${outcome.validity} ${outcome.invalidReason}`);
  near(outcome, sim.expected, tolerance, `broad jump, ${label}`);
}
// Standing still at the line is no jump.
{
  const sim = simBroadJump({ landCm: -25 });
  const outcome = simulate(createBroadJump({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "recapture", `no jump should ask for a retake, got ${outcome.validity} ${outcome.value}`);
}

// 25–27. Medicine ball: 30 fps, 60 fps, and no ball in view.
for (const fps of [30, 60]) {
  const sim = simMedicineBall({ vx: 450, vy: -600, fps });
  const outcome = simulate(createMedicineBall({ calibration: sim.calibration, ballKg: 2 }), sim);
  assert(outcome.validity === "valid", `medicine ball ${fps} fps: ${outcome.validity} ${outcome.invalidReason}`);
  near(outcome, sim.expected, 0.12, `medicine ball ${fps} fps`);
}
{
  const sim = simMedicineBall({ vx: 450, vy: -600, noBall: true });
  const outcome = simulate(createMedicineBall({ calibration: sim.calibration, ballKg: 2 }), sim);
  assert(outcome.validity === "recapture", `no ball should ask for a retake, got ${outcome.validity} ${outcome.value}`);
}

// 28–31. Sprint: 60 fps, 30 fps, a fidget before the start, never still, a moving camera.
{
  const sim = simSprint({});
  const outcome = simulate(createSprint({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "valid", `sprint: ${outcome.validity} ${outcome.invalidReason}`);
  near(outcome, sim.expected, 0.03, "sprint 60 fps");
}
{
  const sim = simSprint({ fps: 30, seed: 3 });
  const outcome = simulate(createSprint({ calibration: sim.calibration }), sim);
  near(outcome, sim.expected, 0.04, "sprint 30 fps");
}
{
  const sim = simSprint({ fidgetAt: 2600 });
  const outcome = simulate(createSprint({ calibration: sim.calibration }), sim);
  near(outcome, sim.expected, 0.03, "sprint after a fidget");
}
{
  const sim = simSprint({ neverStill: true });
  const outcome = simulate(createSprint({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "recapture", `a runner never still cannot be timed from first movement, got ${outcome.validity} ${outcome.value}`);
}
{
  // A hand-held phone: the whole picture moves, so nothing is ever still. Say so.
  const sim = simSprint({ neverStill: true, cameraMoves: "always" });
  const outcome = simulate(createSprint({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "recapture" && /camera moved/.test(outcome.invalidReason ?? ""), `a moving camera is named, got ${outcome.validity} ${outcome.invalidReason}`);
}
{
  const sim = simSprint({ cameraMoves: "run" });
  const outcome = simulate(createSprint({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "recapture" && /during the run/.test(outcome.invalidReason ?? ""), `a camera moving during the run voids the time, got ${outcome.validity} ${outcome.value}`);
}

// 32–34. Shuttle: clean run, a missed touch, a slow phone.
{
  const sim = simShuttle({});
  const outcome = simulate(createShuttle({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "valid", `shuttle: ${outcome.validity} ${outcome.invalidReason} ${JSON.stringify(outcome.events)}`);
  near(outcome, sim.expected, 0.04, "shuttle");
  assert(outcome.details.touches === 3, `three touches, got ${outcome.details.touches}`);
}
{
  const sim = simShuttle({ missTouch: 2 });
  const outcome = simulate(createShuttle({ calibration: sim.calibration }), sim);
  assert(
    outcome.validity === "invalid" && /turn 2/.test(outcome.invalidReason ?? ""),
    `missed touch on turn 2, got ${outcome.validity} ${outcome.invalidReason}`,
  );
}
{
  const sim = simShuttle({ fps: 20, noisePx: 3, seed: 6 });
  const outcome = simulate(createShuttle({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "valid", `shuttle at 20 fps: ${outcome.invalidReason}`);
  near(outcome, sim.expected, 0.07, "shuttle 20 fps");
}
// Each of these lost the run, or a touch, before: a hand a little short of the line, a slow
// phone, the runner out of view at a turn, and out of view for 1.5 s in the middle of a leg.
for (const [label, options, tolerance] of [
  ["wrist 40 cm short of the line", { touchShortCm: 40 }, 0.04],
  ["7 fps", { fps: 7, noisePx: 3, seed: 4 }, 0.16],
  ["1.5 s out of view mid-leg", { hideMidMs: 1500 }, 0.04],
] as const) {
  const sim = simShuttle(options);
  const outcome = simulate(createShuttle({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "valid", `shuttle, ${label}: ${outcome.validity} ${outcome.invalidReason} ${JSON.stringify(outcome.events)}`);
  near(outcome, sim.expected, tolerance, `shuttle, ${label}`);
}
{
  const sim = simShuttle({ hideTurns: [2] });
  const outcome = simulate(createShuttle({ calibration: sim.calibration }), sim);
  assert(outcome.validity === "valid", `shuttle, turn 2 out of view: ${outcome.validity} ${outcome.invalidReason}`);
  near(outcome, sim.expected, 0.04, "shuttle, turn 2 out of view");
  assert(/Turn 2 was out of view/.test(outcome.feedback), `the unseen touch is named: ${outcome.feedback}`);
}

console.log("analyzer checks passed");
