import { clamp, crossingTime, lineXAtY, median } from "../vision/geometry";
import { mergeBlobs, type MotionBlob, type MotionSample } from "../vision/motion";
import type { Calibration, LinePoints } from "./calibration";
import { qualityLabel, recaptureOutcome, type Analyzer, type AnalyzerFrame, type Check, type Cue, type Outcome, type TestEvent } from "./types";

/**
 * 30 m run, SAI handbook Test 7: standing start behind the line, one runner at a time, timed
 * from the first movement until the torso reaches the vertical plane of the finish line. Two
 * trials, the faster counts, to 0.01 s.
 *
 * Camera: one phone on a stand, side-on to the middle of the track and far enough back to see
 * both lines (about 20 m back with a normal lens), landscape, 60 fps where the phone allows.
 * The coach taps both ends of the start and finish lines.
 *
 * At that distance the runner is too small for a pose model, so everything comes from frame
 * differencing, which is also far cheaper and keeps the frame rate up:
 *  - Set: the area by the start line has been still for 1 s.
 *  - First movement: motion by the start line jumps well above the still level, and the runner
 *    then really moves 1 m along the track within 1.5 s. The start is then traced back to the
 *    first frame where the motion began to rise, which is what a timekeeper watching for the
 *    first movement does.
 *  - Finish: the leading edge of the runner's upper body crosses the finish line's vertical
 *    plane at the runner's own lane (the tapped line evaluated at the feet row), interpolated
 *    between frames. Difference blobs are dated between their two frames.
 */
export const SPRINT_MODEL = "sprint-motion-1";

export const SPRINT = {
  distanceM: 30,
  stillMs: 1000,
  /** After a fidget, this much calm re-arms the start. */
  resettleMs: 400,
  /** Motion by the start line, as a share of a runner's area, that still counts as standing still. */
  stillShare: 0.08,
  onsetShare: 0.22,
  onsetOverBaseline: 4,
  /** Level the start is traced back to. */
  rampShare: 0.05,
  confirmM: 1,
  confirmMs: 1500,
  /** The runner unseen this long (ms, or four frame gaps on a slow phone) ends the run. */
  lostMs: 600,
  runnerHeightM: 1.6,
  runnerWidthM: 0.45,
  /** Chest ahead of the upper-body centroid, as a share of the runner's height. */
  torsoLeadShare: 0.07,
  maxRunMs: 15_000,
  secondRunnerFrames: 5,
  minSeconds: 3.3,
  /**
   * Share of the whole picture changing between two frames above which the camera itself moved:
   * a runner 20 m away changes well under 1% of it, a hand-held pan a third or more.
   */
  shakeEnergy: 0.15,
} as const;

type Phase = "wait" | "set" | "run" | "done";

interface RunnerPoint {
  t: number;
  /** Signed distance of the chest ahead of the finish plane (px, positive past it). */
  s: number;
  front: number;
  feetY: number;
  x: number;
  blob: MotionBlob;
}

export function createSprint(options: { calibration: Calibration; distanceM?: number }): Analyzer {
  const start: LinePoints | undefined = options.calibration.lines.start;
  const finish: LinePoints | undefined = options.calibration.lines.finish;
  const distanceM = options.distanceM ?? SPRINT.distanceM;
  const refY = start && finish ? (start.a.y + start.b.y + finish.a.y + finish.b.y) / 4 : 0;
  const span = start && finish ? lineXAtY(finish.a, finish.b, refY) - lineXAtY(start.a, start.b, refY) : 0;
  const dir = span >= 0 ? 1 : -1;
  const ppm = Math.abs(span) / distanceM;
  const ok = !!start && !!finish && ppm > 2;

  let armedT: number | null = null;
  let finished = false;
  let phase: Phase = "wait";
  let lastFrameT: number | null = null;
  /** Time between frames (ms), the last few: a slow phone's frames are further apart. */
  const gaps: number[] = [];
  let frameW = 0;
  let frames = 0;
  let stillSince: number | null = null;
  const zone: Array<{ t: number; area: number }> = [];
  let baseline = 0;
  let trigger: { index: number; t: number; x0: number | null } | null = null;
  let calmSince: number | null = null;
  let onsetT: number | null = null;
  let stillMsBeforeOnset = 0;
  const runner: RunnerPoint[] = [];
  let lastRunnerT: number | null = null;
  let finishT: number | null = null;
  let lost = false;
  let leftFrame = false;
  let secondRunner = 0;
  let falseStarts = 0;
  /** Frames, and frames where the camera moved, before the start and during the run. */
  const shake = { before: 0, beforeMoved: 0, run: 0, runMoved: 0 };
  let cue: Cue | null = null;
  const events: TestEvent[] = [];
  const pending: TestEvent[] = [];

  function say(text: string, tone: Cue["tone"], t: number) {
    cue = { text, tone, at: t };
  }

  function emit(t: number, kind: string, label: string, okEv: boolean, value: number | null = null) {
    const ev: TestEvent = { t: Math.round(t - (onsetT ?? armedT ?? t)), kind, label, ok: okEv, value };
    events.push(ev);
    pending.push(ev);
  }

  /** Area of a moving runner in motion-grid cells. */
  function runnerCells(m: MotionSample): number {
    return ((SPRINT.runnerHeightM * ppm) / m.sy) * ((SPRINT.runnerWidthM * ppm) / m.sx);
  }

  /** Along-track position (px) of x past the start line at row y, in the run direction. */
  function pastStart(x: number, y: number): number {
    return dir * (x - lineXAtY(start!.a, start!.b, y));
  }

  function zoneArea(m: MotionSample): number {
    let area = 0;
    for (const b of m.blobs) {
      const p = pastStart(b.cx, b.y1);
      if (p > -2.5 * ppm && p < 1 * ppm) area += b.area;
    }
    return area;
  }

  /** The runner: the biggest merged blob near where the runner was (or by the start line). */
  function findRunner(m: MotionSample, t: number): MotionBlob | null {
    const merged = mergeBlobs(m.blobs, 0.4 * ppm).filter(
      (b) => b.area >= 0.12 * runnerCells(m) && b.y1 - b.y0 >= 0.6 * ppm,
    );
    if (!merged.length) return null;
    const last = runner[runner.length - 1];
    if (!last) {
      const nearStart = merged.filter((b) => {
        const p = pastStart(b.torsoX, b.y1);
        return p > -3 * ppm && p < 3 * ppm;
      });
      return nearStart[0] ?? null;
    }
    const prev = runner[runner.length - 2];
    const v = prev ? (last.x - prev.x) / Math.max(1, last.t - prev.t) : 0;
    const guess = last.x + v * (t - last.t);
    const gate = 2.5 * ppm + Math.abs(v) * (t - last.t);
    let best: MotionBlob | null = null;
    let bestD = Infinity;
    for (const b of merged) {
      const d = Math.abs(b.torsoX - guess);
      if (d <= gate && d < bestD) {
        best = b;
        bestD = d;
      }
    }
    // Someone else of runner size elsewhere on the track.
    if (best && merged.some((b) => b !== best && b.area >= 0.4 * runnerCells(m) && Math.abs(b.torsoX - best!.torsoX) > 1.5 * ppm)) {
      secondRunner += 1;
    }
    return best;
  }

  function point(b: MotionBlob, t: number): RunnerPoint {
    const front = b.torsoX + dir * SPRINT.torsoLeadShare * (b.y1 - b.y0);
    const s = dir * (front - lineXAtY(finish!.a, finish!.b, b.y1));
    return { t, s, front, feetY: b.y1, x: b.torsoX, blob: b };
  }

  return {
    start(t) {
      armedT = t;
      phase = "wait";
      stillSince = null;
      say("Runner still behind the line", "info", t);
    },
    push(frame: AnalyzerFrame) {
      const t = frame.t;
      frameW = frame.width;
      const m = frame.motion;
      if (!ok || !m || lastFrameT == null) {
        lastFrameT = t;
        return;
      }
      // A difference blob shows the change between the previous frame and this one.
      const tm = (lastFrameT + t) / 2;
      if (t > lastFrameT) {
        gaps.push(t - lastFrameT);
        if (gaps.length > 15) gaps.shift();
      }
      const running = armedT != null && !finished;
      if (running) frames += 1;
      const area = zoneArea(m);
      const cells = Math.max(1, runnerCells(m));
      zone.push({ t: tm, area });
      while (zone.length && t - zone[0].t > 4000) zone.shift();

      if (!running) {
        lastFrameT = t;
        return;
      }
      const moved = m.energy > SPRINT.shakeEnergy;
      if (phase === "run") {
        shake.run += 1;
        if (moved) shake.runMoved += 1;
      } else if (phase !== "done") {
        shake.before += 1;
        if (moved) shake.beforeMoved += 1;
      }

      if (phase === "wait") {
        if (area <= SPRINT.stillShare * cells) {
          if (stillSince == null) stillSince = tm;
          if (tm - stillSince >= SPRINT.stillMs) {
            phase = "set";
            baseline = median(zone.filter((z) => z.t >= stillSince!).map((z) => z.area));
            emit(t, "set", "Set", true);
            say("Set. Go when ready", "good", t);
          }
        } else {
          stillSince = null;
        }
        lastFrameT = t;
        return;
      }

      if (phase === "set") {
        const high = Math.max(SPRINT.onsetShare * cells, SPRINT.onsetOverBaseline * baseline);
        const n = zone.length;
        if (!trigger && n >= 2 && zone[n - 1].area > high && zone[n - 2].area > high) {
          trigger = { index: n - 2, t: zone[n - 2].t, x0: null };
          calmSince = null;
          runner.length = 0;
        }
        if (trigger) {
          // Motion that dies down again was a fidget: re-arm from the calm, not from the fidget.
          if (area <= SPRINT.stillShare * cells) calmSince ??= tm;
          else calmSince = null;
          if (calmSince != null && tm - calmSince >= SPRINT.resettleMs) {
            trigger = null;
            falseStarts += 1;
            stillSince = calmSince;
            calmSince = null;
            runner.length = 0;
            say("Set", "info", t);
            lastFrameT = t;
            return;
          }
          const b = findRunner(m, tm);
          if (b) {
            runner.push(point(b, tm));
            lastRunnerT = tm;
            if (trigger.x0 == null) trigger.x0 = b.torsoX;
            const moved = dir * (b.torsoX - trigger.x0);
            if (moved >= SPRINT.confirmM * ppm) {
              // Trace the start back to the first frame where the motion began to rise.
              const low = Math.max(SPRINT.rampShare * cells, 2 * baseline);
              const at = zone.findIndex((z) => z.t === trigger!.t);
              let i = at >= 0 ? at : 0;
              while (i > 0 && zone[i - 1].area > low && zone[i - 1].t > (stillSince ?? -Infinity)) i -= 1;
              onsetT = zone[i].t;
              stillMsBeforeOnset = stillSince != null ? onsetT - stillSince : 0;
              phase = "run";
              const was = events.length;
              emit(t, "start", "First movement", true);
              // The event clock runs from the start itself.
              events[was].t = 0;
            }
          }
          if (phase === "set" && tm - trigger.t > SPRINT.confirmMs) {
            // Movement without a run: a fidget or someone walking past. Wait for stillness again.
            trigger = null;
            falseStarts += 1;
            phase = "wait";
            stillSince = null;
            say("Stand still behind the line", "warn", t);
          }
        }
        lastFrameT = t;
        return;
      }

      if (phase === "run" && onsetT != null) {
        const b = findRunner(m, tm);
        if (b) {
          const p = point(b, tm);
          const prev = runner[runner.length - 1];
          runner.push(p);
          lastRunnerT = tm;
          if ((b.x0 <= 2 || b.x1 >= frameW - 2) && p.s < 0) leftFrame = true;
          if (prev && prev.s < 0 && p.s >= 0) {
            finishT = crossingTime(prev.t, prev.s, p.t, p.s, 0);
            phase = "done";
            finished = true;
            emit(t, "finish", `Finish ${((finishT - onsetT) / 1000).toFixed(2)} s`, true, Math.round(finishT - onsetT) / 1000);
          }
        } else if (lastRunnerT != null && tm - lastRunnerT > Math.max(SPRINT.lostMs, 4 * (gaps.length ? median(gaps) : 0))) {
          lost = true;
          finished = true;
        }
        if (leftFrame || t - onsetT > SPRINT.maxRunMs) finished = true;
      }
      lastFrameT = t;
    },
    view(t) {
      const elapsed = onsetT != null ? ((finishT ?? t) - onsetT) / 1000 : null;
      const checks: Check[] = [
        { id: "lines", label: "Lines marked", ok },
        { id: "still", label: "Runner still", ok: armedT != null && phase !== "run" && phase !== "done" ? phase === "set" : null },
      ];
      return {
        primary: elapsed != null ? Math.max(0, elapsed).toFixed(2) : "0.00",
        unit: "s",
        caption: armedT == null ? "Runner behind the start line" : phase === "wait" ? "Stand still behind the line" : phase === "set" ? "Set" : phase === "run" ? "Running" : "Finish",
        status: finished ? "done" : armedT != null ? "running" : "setup",
        gauge: armedT != null && phase === "wait" && stillSince != null ? clamp((t - stillSince) / SPRINT.stillMs, 0, 1) : null,
        cue: cue && t - cue.at < 1600 ? cue : null,
        checks,
      };
    },
    drainEvents() {
      return pending.splice(0, pending.length);
    },
    readyForGo() {
      return phase === "set";
    },
    get finished() {
      return finished;
    },
    finish(t): Outcome {
      finished = true;
      const duration = armedT == null ? 0 : Math.round(t - armedT);
      if (!ok) return recaptureOutcome("The start and finish lines are missing. Tap both ends of each line.", SPRINT_MODEL, duration);
      if (onsetT == null) {
        const cameraMoved = shake.before >= 10 && shake.beforeMoved > shake.before * 0.3;
        return recaptureOutcome(
          cameraMoved
            ? "The camera moved. Put the phone on a stand and keep it still."
            : phase === "wait"
              ? "The runner was never still behind the line, so the first movement could not be timed."
              : "No start was seen.",
          SPRINT_MODEL,
          duration,
          events,
        );
      }
      if (shake.run >= 5 && shake.runMoved > shake.run * 0.15) {
        return recaptureOutcome(
          "The camera moved during the run, so the time cannot be trusted. Put the phone on a stand and keep it still.",
          SPRINT_MODEL,
          duration,
          events,
        );
      }
      if (leftFrame) return recaptureOutcome("The runner left the picture before the finish line. Move the phone back.", SPRINT_MODEL, duration, events);
      if (lost || finishT == null) return recaptureOutcome("The runner was lost before the finish line.", SPRINT_MODEL, duration, events);
      const seconds = (finishT - onsetT) / 1000;
      if (seconds < SPRINT.minSeconds) return recaptureOutcome("The time is too short for 30 m. Check the line taps.", SPRINT_MODEL, duration, events);
      const runPts = runner.filter((p) => p.t >= onsetT!);
      const fps = runPts.length > 1 ? ((runPts.length - 1) * 1000) / Math.max(1, runPts[runPts.length - 1].t - runPts[0].t) : 0;
      const heights = runPts.map((p) => p.blob.y1 - p.blob.y0);
      const runnerPx = heights.length ? median(heights) : 0;
      let score = 100;
      score *= clamp(fps / 50, 0.6, 1);
      score *= clamp(runnerPx / 70, 0.6, 1);
      if (stillMsBeforeOnset < SPRINT.stillMs) score *= 0.9;
      if (secondRunner >= SPRINT.secondRunnerFrames) score *= 0.75;
      if (falseStarts) score *= 0.95;
      const notes: string[] = [];
      if (secondRunner >= SPRINT.secondRunnerFrames) notes.push("Someone else was moving on the track; one runner at a time.");
      if (fps < 40) notes.push(`Timed at ${Math.round(fps)} frames a second.`);
      return {
        value: Math.round(seconds * 100) / 100,
        validity: "valid",
        invalidReason: null,
        feedback: `${seconds.toFixed(2)} s from the first movement to the chest at the finish line, ±${(1 / Math.max(fps, 1) / 2).toFixed(2)} s at ${Math.round(fps)} fps.${notes.length ? ` ${notes.join(" ")}` : ""}`,
        confidence: Math.round(clamp(score, 0, 100)),
        quality: qualityLabel(score),
        events,
        details: {
          fps: Math.round(fps),
          runnerPx: Math.round(runnerPx),
          pxPerMetre: Math.round(ppm * 10) / 10,
          stillMs: Math.round(stillMsBeforeOnset),
          secondRunnerFrames: secondRunner,
          falseStarts,
        },
        modelVersion: SPRINT_MODEL,
        durationMs: duration,
      };
    },
    draw(painter) {
      if (!ok) return;
      painter.line(start!.a, start!.b, "warn", 3);
      painter.line(finish!.a, finish!.b, "good", 3);
      const last = runner[runner.length - 1];
      if (last && (phase === "run" || phase === "done")) {
        const b = last.blob;
        painter.line({ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, "info", 1, true);
        painter.line({ x: b.x0, y: b.y1 }, { x: b.x1, y: b.y1 }, "info", 1, true);
        const top = { x: last.front, y: b.y0 };
        const bottom = { x: last.front, y: b.y1 };
        painter.line(top, bottom, phase === "done" ? "good" : "info", 2);
        const fx = lineXAtY(finish!.a, finish!.b, b.y1);
        painter.line({ x: fx, y: b.y0 - 20 }, { x: fx, y: b.y1 }, "good", 1, true);
      }
    },
    keyFrameTime() {
      return finishT ?? onsetT ?? null;
    },
  };
}
