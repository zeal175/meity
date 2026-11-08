// Offline checks for the camera analyzers, on synthetic landmark sequences.
import { createBroadJump } from "../lib/tests/bjump";
import { createHeight } from "../lib/tests/height";
import { createMedicineBall } from "../lib/tests/medball";
import { createShuttle } from "../lib/tests/shuttle";
import { createSitReach } from "../lib/tests/sitreach";
import { chooseLyingPerson, createSitUps } from "../lib/tests/situps";
import { createSprint } from "../lib/tests/sprint";
import type { Analyzer, Outcome } from "../lib/tests/types";
import { createVerticalJump, fitApex } from "../lib/tests/vjump";
import { AthletePipeline, chooseLargest } from "../lib/vision/pipeline";
import type { Pose } from "../lib/vision/types";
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
  opts: { partnerFirst?: boolean; dropEvery?: number } = {},
): Outcome {
  const pipeline = new AthletePipeline(choose);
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
    const poses = frame.partner ? (opts.partnerFirst ? [frame.partner, frame.pose] : [frame.pose, frame.partner]) : [frame.pose];
    const tracked = pipeline.process(poses, frame.t);
    analyzer.push({ t: frame.t, width: 1280, height: 720, athlete: tracked.athlete, raw: tracked.raw, others: tracked.others });
  });
  return analyzer.finish(lastT);
}

function sitUps(reps: RepSpec[], sim: Parameters<typeof simulateSitUps>[1] = {}, windowMs = 45000, runOpts = {}) {
  const s = simulateSitUps(reps, sim);
  const outcome = run(createSitUps({ windowMs }), s.frames, s.goT, chooseLyingPerson, runOpts);
  return { outcome, sim: s };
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

// 10. Athlete leaves the frame for most of the attempt: recapture.
{
  const s = simulateSitUps(good(10));
  const frames = s.frames.map((f) => (f.t > s.goT + 2000 ? { ...f, pose: { kp: f.pose.kp.map((p) => ({ ...p, v: 0.05 })) } } : f));
  const outcome = run(createSitUps({ windowMs: 45000 }), frames, s.goT, chooseLyingPerson);
  assert(outcome.validity === "recapture", `mostly hidden athlete should ask for a retake, got ${outcome.validity}`);
}

// ---------------------------------------------------------------- battery analyzers

/** Runs a simulated capture the way the camera screen does: pipeline, precise frames on request. */
function simulate(analyzer: Analyzer, sim: Sim, choose: (poses: Pose[]) => number = chooseLargest): Outcome {
  const pipeline = new AthletePipeline(choose);
  let started = false;
  let lastT = 0;
  for (const step of sim.steps) {
    if (!started && step.t >= sim.startT) {
      analyzer.start(sim.startT);
      started = true;
    }
    lastT = step.t;
    if (analyzer.finished) break;
    const tracked = step.poses.length ? pipeline.process(step.poses, step.t) : { athlete: null, raw: null, others: [] };
    const precise = analyzer.needsPrecise?.(step.t) && step.precise ? step.precise() : null;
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

// 13–16. Sit and reach: mask fingertip, landmark fingertip, bent knees, a creep with no hold.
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
  const sim = simSitReach({ holdCm: 30, creep: true });
  const outcome = simulate(createSitReach({ calibration: sim.calibration, heightCm: 150 }), sim);
  assert(outcome.validity === "recapture", `a steady creep has no 2 s hold, got ${outcome.validity} ${outcome.value}`);
}

// 17–20. Vertical jump: 60 fps, 30 fps with noise, a shuffle, heels up for the standing reach.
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

// 28–31. Sprint: 60 fps, 30 fps, a fidget before the start, never still.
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

console.log("analyzer checks passed");
