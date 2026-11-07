"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  cameraConstraints,
  classifyDevice,
  motionThreshold,
  poseBudget,
  summarizePosePerf,
  type DeviceProfile,
  type PosePerfSample,
} from "@/lib/device";
import {
  fingertip,
  formatClock,
  initialReachHold,
  initialRepState,
  initialSprintState,
  kneesStraight,
  reachCm,
  shoulderX,
  sitUpFrame,
  stepReachHold,
  stepSitUp,
  stepSprint,
  type LiveCapture,
  type Point,
  type ReachHoldState,
  type RecordMode,
  type RepState,
  type ScaleMark,
  type SprintState,
} from "@/lib/measure";
import { pickRecorderMimeType } from "@/lib/mediaStore";
import { createPoseTracker, type PoseTracker } from "@/lib/pose";

type FilmedMode = Exclude<RecordMode, "none">;

export function Recorder({
  mode,
  title,
  hint,
  limitMs,
  allowManual,
  onClose,
  onDone,
  onManual,
}: {
  mode: FilmedMode;
  title: string;
  hint: string;
  limitMs: number | null;
  allowManual: boolean;
  onClose: () => void;
  onDone: (live: LiveCapture) => void;
  onManual: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const trackerRef = useRef<PoseTracker | null>(null);
  const repState = useRef<RepState>(initialRepState());
  const reachState = useRef<ReachHoldState>(initialReachHold());
  const sprintState = useRef<SprintState>(initialSprintState());
  const frames = useRef(0);
  const seen = useRef(0);
  const startedAt = useRef(0);
  const finishing = useRef(false);
  const marksRef = useRef<ScaleMark[]>([]);
  const finishXRef = useRef<number | null>(null);
  const profileRef = useRef<DeviceProfile>(classifyDevice());
  const perfRef = useRef<PosePerfSample[]>([]);
  const busyRef = useRef(false);
  const nextIntervalRef = useRef(poseBudget(profileRef.current).intervalMs);
  const lastShoulderRef = useRef<number | null>(null);
  const lastAngleRef = useRef<number | null>(null);
  const smoothedPointsRef = useRef<Point[] | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const videoChunksRef = useRef<Blob[]>([]);
  const onDoneRef = useRef(onDone);
  const finishRef = useRef<(ms?: number) => void>(() => {});
  const [camera, setCamera] = useState<"opening" | "live" | "blocked">("opening");
  const [videoNote, setVideoNote] = useState("");
  const needsPose = mode === "reps" || mode === "reach" || mode === "clock";
  const [model, setModel] = useState<"idle" | "loading" | "ready" | "failed">(
    needsPose ? "loading" : "idle",
  );
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [reps, setReps] = useState(0);
  const [reachValue, setReachValue] = useState<number | null>(null);
  const [tick, setTick] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [marks, setMarks] = useState<ScaleMark[]>([]);
  const [finishX, setFinishX] = useState<number | null>(null);
  const [calibrateStep, setCalibrateStep] = useState<"23" | "other" | "done">(
    mode === "reach" ? "23" : "done",
  );
  const [profile, setProfile] = useState<DeviceProfile>(() => classifyDevice());
  const [poseFps, setPoseFps] = useState(0);
  const [tooSlow, setTooSlow] = useState(false);
  const [posePoints, setPosePoints] = useState<Point[]>([]);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [switching, setSwitching] = useState(false);
  const sitUpFrameReady =
    mode !== "reps" ||
    [11, 12, 23, 24, 25, 26].every((index) => {
      const point = posePoints[index];
      return point != null && point.visibility >= 0.25 && (point.presence ?? 1) >= 0.25;
    });

  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const next = classifyDevice();
    profileRef.current = next;
    nextIntervalRef.current = poseBudget(next).intervalMs;
    setProfile(next);
    setMounted(true);
  }, []);

  useEffect(() => {
    marksRef.current = marks;
  }, [marks]);

  useEffect(() => {
    finishXRef.current = finishX;
  }, [finishX]);

  useEffect(() => {
    if (!mounted) return;
    const video = videoRef.current;
    let stream: MediaStream | null = null;
    let cancelled = false;
    setCamera("opening");
    const constraints = cameraConstraints(profileRef.current, facingMode);

    navigator.mediaDevices
      .getUserMedia(constraints)
      .catch(() =>
        navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
        }),
      )
      .then(async (next) => {
        if (cancelled) {
          next.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = next;
        if (!video) {
          next.getTracks().forEach((track) => track.stop());
          if (!cancelled) setCamera("blocked");
          return;
        }
        video.srcObject = next;
        await video.play();
        if (!cancelled) setCamera("live");
      })
      .catch(() => {
        if (!cancelled) setCamera("blocked");
      });

    return () => {
      cancelled = true;
      stream?.getTracks().forEach((track) => track.stop());
      if (video) video.srcObject = null;
    };
  }, [mounted, facingMode]);

  useEffect(() => {
    if (!needsPose) return;
    let tracker: PoseTracker | null = null;
    let cancelled = false;
    createPoseTracker(profileRef.current.preferCpu)
      .then((next) => {
        if (cancelled) {
          next.close();
          return;
        }
        tracker = next;
        trackerRef.current = next;
        setModel("ready");
      })
      .catch(() => {
        if (!cancelled) setModel("failed");
      });
    return () => {
      cancelled = true;
      trackerRef.current = null;
      tracker?.close();
    };
  }, [needsPose]);

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => {
      const ms = performance.now() - startedAt.current;
      setElapsed(ms);
      if (limitMs != null && ms >= limitMs) finishRef.current(ms);
      if (mode === "clock" && sprintState.current.phase === "finished" && sprintState.current.finishedAt != null) {
        const started = sprintState.current.startedAt ?? startedAt.current;
        finishRef.current(sprintState.current.finishedAt - started);
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [recording, limitMs, mode]);

  // Warm-up and live loop share the same budgeted pose path.
  useEffect(() => {
    if (model !== "ready" || camera !== "live") return;
    if (mode !== "reps" && mode !== "reach" && mode !== "clock") return;
    let raf = 0;
    let last = 0;
    const budget = poseBudget(profileRef.current);
    nextIntervalRef.current = budget.intervalMs;
    busyRef.current = false;
    if (!recording) {
      perfRef.current = [];
      setPoseFps(0);
    }

    const loop = (now: number) => {
      raf = window.requestAnimationFrame(loop);
      const tracker = trackerRef.current;
      const video = videoRef.current;
      if (!tracker || !video || video.readyState < 2) return;
      // Never queue frames on a slow phone. Wait for the previous detect to finish,
      // then always read the newest camera frame so sudden moves are not stale.
      if (busyRef.current || now - last < nextIntervalRef.current) return;
      last = now;
      busyRef.current = true;
      const started = performance.now();
      if (recording) frames.current += 1;
      let points: ReturnType<PoseTracker["detect"]> = null;
      try {
        points = tracker.detect(video, now);
      } catch {
        busyRef.current = false;
        return;
      }
      setPosePoints(points ?? []);
      const durationMs = performance.now() - started;
      busyRef.current = false;
      perfRef.current = [...perfRef.current, { at: now, durationMs, processed: true }].slice(-40);
      const snap = summarizePosePerf(perfRef.current, now, profileRef.current.minPoseFps);
      if (snap.fps > 0) setPoseFps(Math.round(snap.fps * 10) / 10);
      if (snap.tooSlow) {
        setTooSlow(true);
        setRecording(false);
        finishing.current = true;
        return;
      }

      if (!points || !recording) return;
      const previous = smoothedPointsRef.current;
      const smoothed = points.map((point, index) => {
        const old = previous?.[index];
        if (!old) return point;
        const weight = point.visibility < 0.25 ? 0.18 : 0.35;
        return {
          ...point,
          x: old.x + (point.x - old.x) * weight,
          y: old.y + (point.y - old.y) * weight,
          visibility: point.visibility,
          presence: point.presence,
        };
      });
      smoothedPointsRef.current = smoothed;
      seen.current += 1;
      let sudden = false;

      if (mode === "reps") {
        const frame = sitUpFrame(smoothed);
        if (frame.angle != null && lastAngleRef.current != null) {
          sudden = Math.abs(frame.angle - lastAngleRef.current) >= 18;
        }
        if (frame.angle != null) lastAngleRef.current = frame.angle;
        const next = stepSitUp(repState.current, frame, now);
        repState.current = next.state;
        if (next.counted) {
          setReps(next.state.count);
          setTick(true);
          sudden = true;
        }
      } else if (mode === "reach") {
        const tip = fingertip(points);
        const scale = marksRef.current;
        if (tip && scale.length >= 2) {
          const cm = reachCm(tip, scale[0], scale[1]);
          const next = stepReachHold(reachState.current, cm, kneesStraight(points), now);
          reachState.current = next;
          if (next.accepted && next.bestCm != null) setReachValue(Math.round(next.bestCm));
          else if (!next.accepted) setReachValue(null);
        }
      } else if (mode === "clock") {
        const x = shoulderX(points);
        const threshold = motionThreshold(nextIntervalRef.current);
        if (x != null && lastShoulderRef.current != null) {
          sudden = Math.abs(x - lastShoulderRef.current) >= threshold;
        }
        if (x != null) lastShoulderRef.current = x;
        const next = stepSprint(sprintState.current, x, finishXRef.current, now, threshold);
        if (sprintState.current.phase === "armed" && next.phase === "running" && next.startedAt != null) {
          startedAt.current = next.startedAt;
          sudden = true;
        }
        sprintState.current = next;
      }

      // After a sudden change, pull the next sample sooner so the event is not missed
      // on a low frame budget. Otherwise stay on the tier cadence.
      nextIntervalRef.current = sudden ? budget.minIntervalMs : budget.intervalMs;
    };
    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [recording, mode, model, camera]);

  useEffect(() => {
    if (!tick) return;
    const id = window.setTimeout(() => setTick(false), 180);
    return () => window.clearTimeout(id);
  }, [tick]);

  finishRef.current = (ms = performance.now() - startedAt.current) => {
    if (finishing.current) return;
    finishing.current = true;
    setRecording(false);
    const sprint = sprintState.current;
    const movementStarted = sprint.phase !== "armed" && sprint.startedAt != null;
    const finishedByLine = sprint.phase === "finished" && sprint.finishedAt != null && sprint.startedAt != null;
    const elapsedMs = finishedByLine
      ? Math.max(0, Math.round(sprint.finishedAt! - sprint.startedAt!))
      : Math.max(0, Math.round(ms));
    const hold = reachState.current;
    const reachLocked = hold.accepted && hold.bestCm != null;
    const payload = {
      mode,
      elapsedMs,
      reps: repState.current.count,
      poseFrames: frames.current,
      poseSeen: seen.current,
      modelReady: trackerRef.current != null,
      windowMs: limitMs,
      reachCm: hold.bestCm,
      heldMs: reachLocked
        ? 2000
        : hold.holdCm == null || hold.holdStartedAt === 0
          ? 0
          : Math.max(0, performance.now() - hold.holdStartedAt),
      scaleReady: marksRef.current.length >= 2,
      // A locked 2 s hold already proved knees were straight; don't fail the
      // result on a pose flicker after the hold completed.
      kneesStraight: reachLocked ? true : !hold.kneesBent,
      finishMarked: finishXRef.current != null,
      movementStarted,
      handTimed: mode === "clock" && (!finishedByLine || !movementStarted),
    };

    const recorder = mediaRecorderRef.current;
    const finishWithBlob = (videoBlob: Blob | null) => {
      mediaRecorderRef.current = null;
      videoChunksRef.current = [];
      onDoneRef.current({ ...payload, videoBlob });
    };

    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = () => {
        const type = recorder.mimeType || pickRecorderMimeType() || "video/webm";
        const blob = new Blob(videoChunksRef.current, { type });
        finishWithBlob(blob.size > 0 ? blob : null);
      };
      try {
        recorder.stop();
      } catch {
        finishWithBlob(null);
      }
      return;
    }
    finishWithBlob(null);
  };

  function start() {
    if (tooSlow) return;
    if (mode === "reach" && marks.length < 2) return;
    repState.current = initialRepState();
    reachState.current = initialReachHold();
    sprintState.current = initialSprintState();
    frames.current = 0;
    seen.current = 0;
    lastShoulderRef.current = null;
    lastAngleRef.current = null;
    smoothedPointsRef.current = null;
    startedAt.current = performance.now();
    finishing.current = false;
    setReps(0);
    setReachValue(null);
    setElapsed(0);
    setVideoNote("");

    const stream = videoRef.current?.srcObject;
    videoChunksRef.current = [];
    mediaRecorderRef.current = null;
    if (stream instanceof MediaStream && typeof MediaRecorder !== "undefined") {
      try {
        const mimeType = pickRecorderMimeType();
        const recorder = mimeType
          ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_200_000 })
          : new MediaRecorder(stream, { videoBitsPerSecond: 1_200_000 });
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) videoChunksRef.current.push(event.data);
        };
        recorder.onerror = () => setVideoNote("Video recording failed on this device.");
        recorder.start(1000);
        mediaRecorderRef.current = recorder;
        setVideoNote("Saving clip on this phone when you stop.");
      } catch {
        setVideoNote("This phone could not start a local video clip.");
      }
    } else {
      setVideoNote("Local video capture is not available in this browser.");
    }

    setRecording(true);
  }

  function switchCamera(event: React.PointerEvent | React.MouseEvent) {
    event.stopPropagation();
    if (recording || switching || camera === "opening") return;
    setSwitching(true);
    setFacingMode((current) => (current === "environment" ? "user" : "environment"));
    // Stream restart is handled by the facingMode effect; clear the busy flag shortly after.
    window.setTimeout(() => setSwitching(false), 400);
  }

  function onFrameTap(event: React.PointerEvent<HTMLDivElement>) {
    if (recording || camera !== "live") return;
    const shell = shellRef.current;
    if (!shell) return;
    const rect = shell.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;

    if (mode === "reach") {
      if (calibrateStep === "23") {
        const next = [{ x, y, cm: 23 }];
        setMarks(next);
        setCalibrateStep("other");
        return;
      }
      if (calibrateStep === "other") {
        const second: ScaleMark = { x, y, cm: y < (marks[0]?.y ?? 0.5) ? 53 : 0 };
        setMarks([marks[0], second]);
        setCalibrateStep("done");
      }
      return;
    }

    if (mode === "clock") {
      setFinishX(x);
    }
  }

  const remaining = limitMs == null ? null : Math.max(0, limitMs - elapsed);
  const readout =
    mode === "reps"
      ? String(reps)
      : mode === "reach"
        ? reachValue == null
          ? "—"
          : String(reachValue)
        : formatClock(recording ? elapsed : 0, mode === "clock" ? 2 : 1);
  const readoutLabel =
    mode === "reps"
      ? remaining == null
        ? "reps"
        : `${formatClock(remaining, 1)} left`
      : mode === "reach"
        ? "cm"
        : mode === "clock"
          ? "time"
          : "recording";

  const status = tooSlow
    ? "This phone cannot keep a steady pose rate after low-power settings. Use a stronger phone for AI tests."
    : camera === "blocked"
      ? "Camera permission is off. Allow the camera, then open this screen again."
      : camera === "opening"
        ? "Opening the camera."
        : mode === "reach" && calibrateStep === "23"
          ? "Tap the 23 cm mark on the heel line."
          : mode === "reach" && calibrateStep === "other"
            ? "Tap the 0 cm or 53 cm mark on the tape."
            : needsPose && model === "loading"
              ? `Preparing the pose model (${profile.label}).`
              : needsPose && model === "failed" && mode === "reps"
                ? "The pose model did not load. You can record, then enter the count by hand."
                : needsPose && model === "failed" && mode === "reach"
                  ? "The pose model did not load. Retake once the model is available."
                  : recording
                    ? mode === "reps"
                      ? "A legal return to the mat adds one."
                      : mode === "reach"
                        ? "Hold the furthest reach for 2 seconds."
                        : mode === "clock"
                          ? finishX == null
                            ? "Stop when the athlete finishes. Tap the finish line first for automatic stop."
                            : "Timing from first movement to the finish line."
                          : "Stop when the attempt is done, then enter the tape reading."
                    : mode === "clock" && finishX == null
                      ? `${hint} Tap the finish line in the frame, then record.`
                      : mode === "reps" && !sitUpFrameReady
                        ? "Move the camera back and keep both shoulders, hips, and knees visible."
                      : hint;

  const canRecord =
    camera === "live" &&
    !tooSlow &&
    !(needsPose && model === "loading") &&
    !(mode === "reps" && !sitUpFrameReady) &&
    !(mode === "reach" && marks.length < 2) &&
    !(mode === "reach" && model === "failed");

  if (!mounted) return null;

  const mirrored = facingMode === "user";

  return createPortal(
    <div className="recorder" role="dialog" aria-modal="true" aria-label={`${title} camera`} ref={shellRef} onPointerDown={onFrameTap}>
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={mirrored ? "is-mirrored" : undefined}
      />
      {posePoints.length >= 27 ? (
        <svg
          className={mirrored ? "recorder-skeleton is-mirrored" : "recorder-skeleton"}
          viewBox="0 0 1 1"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {[
            [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
            [11, 23], [12, 24], [23, 24], [23, 25], [25, 27],
            [24, 26], [26, 28], [23, 24],
          ].map(([from, to]) => {
            const a = posePoints[from];
            const b = posePoints[to];
            if (!a || !b || a.visibility < 0.25 || b.visibility < 0.25) return null;
            return <line key={`${from}-${to}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
          })}
          {posePoints.map((point, index) =>
            point.visibility >= 0.25 ? <circle key={index} cx={point.x} cy={point.y} r="0.012" /> : null,
          )}
        </svg>
      ) : null}
      {marks.map((mark) => (
        <span
          key={`${mark.cm}-${mark.x}`}
          className="recorder-mark"
          style={{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%` }}
        >
          {mark.cm}
        </span>
      ))}
      {finishX != null ? <span className="recorder-finish" style={{ left: `${finishX * 100}%` }} /> : null}
      <header className="recorder-top">
        <button className="cam-close" type="button" onClick={onClose} aria-label="Close camera">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M7 7l10 10M17 7L7 17" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
        <div>
          <p className="recorder-title">{title}</p>
          <p className="recorder-hint">{status}</p>
          <p className="recorder-meta">
            {facingMode === "user" ? "Front" : "Rear"}
            {needsPose && !tooSlow
              ? ` · ${profile.label}${poseFps > 0 ? ` · ${poseFps} pose/s` : ""} · ${profile.camera.width}×${profile.camera.height}`
              : ""}
            {videoNote ? ` · ${videoNote}` : ""}
          </p>
        </div>
        {camera === "live" && !recording ? (
          <button
            className="cam-flip"
            type="button"
            disabled={switching}
            aria-label={facingMode === "environment" ? "Switch to front camera" : "Switch to rear camera"}
            onClick={switchCamera}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M16 4h2a2 2 0 0 1 2 2v2M8 20H6a2 2 0 0 1-2-2v-2M20 8l2 2-2 2M4 16l-2-2 2-2"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="12" cy="12" r="3.25" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </button>
        ) : (
          <span className="cam-flip-spacer" aria-hidden="true" />
        )}
      </header>
      {tooSlow ? (
        <div className="recorder-alert" role="alert">
          <p>
            Pose tracking stayed below {profile.minPoseFps} samples per second after low-power settings. Sudden
            moves will be missed on this phone. Switch to a stronger device for AI-measured tests.
          </p>
          <div className="recorder-alert-actions">
            {allowManual ? (
              <button className="cam-text" type="button" onClick={onManual}>
                Enter by hand
              </button>
            ) : null}
            <button className="cam-text" type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      ) : null}
      {camera === "blocked" ? null : (
        <div className="recorder-readout" aria-live="polite">
          <b className={tick ? "is-tick" : undefined}>{readout}</b>
          <span>{readoutLabel}</span>
        </div>
      )}
      <footer className="recorder-bottom">
        {camera === "blocked" ? (
          allowManual ? (
            <button className="cam-text" type="button" onClick={onManual}>
              Enter by hand
            </button>
          ) : (
            <button className="cam-text" type="button" onClick={onClose}>
              Close
            </button>
          )
        ) : (
          <>
            <button
              className={recording ? "cam-shutter is-on" : "cam-shutter"}
              type="button"
              disabled={!canRecord && !recording}
              aria-label={recording ? "Stop recording" : "Start recording"}
              onClick={(event) => {
                event.stopPropagation();
                if (recording) finishRef.current();
                else start();
              }}
            >
              <span />
            </button>
            <p>{recording ? "Stop" : "Record"}</p>
          </>
        )}
      </footer>
    </div>,
    document.body,
  );
}
