"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { walkthroughView } from "@/lib/capture/walkthrough";
import { classifyDevice } from "@/lib/device";
import { warmGeo } from "@/lib/geo";
import { useI18n } from "@/lib/i18n";
import { startClip, type ClipRecorder } from "@/lib/media";
import { deviceHealth, holdScreenFollowsPhone, watchCaptureKeys, type DeviceHealth } from "@/lib/native";
import { dropPoints, emptyCalibration, formatReading, isComplete, lineKey, markKey, type Calibration } from "@/lib/tests/calibration";
import type { CapturePlan, PlanContext } from "@/lib/tests/plans";
import { recaptureOutcome, type Analyzer, type Check, type LiveView, type Outcome, type Painter, type PreciseFrame } from "@/lib/tests/types";
import { beep, countdown, silence, TONES, unlockAudio, vibrate } from "@/lib/vision/audio";
import {
  addMicTrack,
  attachStream,
  isAppleMobile,
  layoutVideoCover,
  openCamera,
  raiseResolution,
  showsFrames,
  startFrameLoop,
  stopStream,
  type FrameTick,
} from "@/lib/vision/frames";
import { clamp, fitContain, fitCover, screenToVideo, type Fit } from "@/lib/vision/geometry";
import { MotionSensor, type MotionSample } from "@/lib/vision/motion";
import {
  backendDelegate,
  markNativeBroken,
  NativeCamera,
  nativeDebugShell,
  nativePoseFor,
  nextBackend,
  rectOf,
  releaseLeftoverCamera,
  storeBackend,
  storedBackend,
  type NativeFrame,
  type PoseBackend,
} from "@/lib/vision/nativePose";
import { AthletePipeline } from "@/lib/vision/pipeline";
import { getPoseEngine, releasePoseEngine, releasePoseEngines, type Delegate, type PoseEngine } from "@/lib/vision/runtime";
import { keepAwake, motionNeedsPermission, NO_TILT, requestTiltPermission, screenAngle, watchTilt, type Tilt } from "@/lib/vision/sensors";
import type { Pose, Vec } from "@/lib/vision/types";
import { ANCHOR, type GreyFrame } from "@/lib/vision/anchor";
import { prepareVoice, say, unlockVoice } from "@/lib/vision/speech";
import { ZoomAssist, type ZoomEngines } from "@/lib/vision/zoom";
import { LiveEngine } from "./liveEngine";
import { MarkKeeper, type Follow, type GreyGrab } from "./markKeeper";
import { canvasPainter, drawCalibration, drawSkeleton } from "./overlay";
import { greyFrame, liveSource, preciseCrop, preciseLook } from "./precise";

export interface CaptureResult {
  outcome: Outcome;
  /** JPEG data URL of the decisive frame with the measurement drawn on it. */
  keyFrame: string | null;
  /** Attempt video (MP4 where the phone supports it), when recording was on. */
  clip: Blob | null;
  source: "camera" | "file";
  calibration: Calibration;
}

type Stage = "opening" | "setup" | "calibrate" | "ready" | "announce" | "countdown" | "running" | "finishing" | "error";

/** Stages where an attempt is under way and the analyzer must not be rebuilt. */
const BUSY: ReadonlySet<Stage> = new Set<Stage>(["announce", "countdown", "running", "finishing"]);

interface Props {
  plan: CapturePlan;
  title: string;
  context: Omit<PlanContext, "calibration">;
  /** Analyse this recorded video instead of the live camera. */
  file?: File | null;
  /** Save the attempt as a video clip, with the coach's spoken announcement. */
  recordClip?: boolean;
  /** Line the coach reads out at the start of the clip. */
  announcement?: string;
  /** Calibration from the previous attempt in this session (same setup, same phone position). */
  initialCalibration?: Calibration | null;
  /** Another attempt in the same setup: go straight to the ready screen if the marks still hold. */
  resume?: boolean;
  /** Which attempt this is and the best so far, shown on the camera. */
  progress?: { attempt: number; of: number; best: string | null };
  onClose: () => void;
  onResult: (result: CaptureResult) => void;
}

interface RingFrame {
  t: number;
  canvas: HTMLCanvasElement;
}

/** A tap on the native path, waiting for the next frame's grey picture (MarkKeeper.tap). */
interface PendingTap {
  key: string;
  point: Vec;
  /** The frame size the point is in: a turn of the phone in between drops the tap. */
  w: number;
  h: number;
}

/** A frame's picture in grey, at the frame's time. */
interface GreyShot {
  frame: GreyFrame;
  t: number;
}

const ANNOUNCE_MS = 4000;
/** The press on the start button shakes a phone on a stand: this long passes before it is judged. */
const PRESS_SHAKE_MS = 250;
/** Time for "Ready" to be said before the countdown's first tick. */
const READY_LEAD_MS = 900;
/** From "Ready" to "Go" on the tests that start on the runner's first movement. */
const READY_TO_GO_MS = 1600;
/** A remote's button can bounce, or send a press twice. */
const KEY_DEBOUNCE_MS = 800;
const HEALTH_EVERY_MS = 20_000;
/**
 * Android's thermal status: moderate is where phones begin to slow down. A warm phone is not
 * told about on screen: the setup screens run the model less often (WARM_IDLE_POSE_MS) so it
 * cools, and the attempt itself runs as usual.
 */
const THERMAL_MODERATE = 2;
/** Severe: the phone itself limits the camera from here, which is worth one line to the coach. */
const THERMAL_SEVERE = 3;
/** On a warm phone, the setup screens run the model five times a second instead of ten. */
const WARM_IDLE_POSE_MS = 200;
/** On a warm phone, the ready screen (which measures nothing yet) runs it at most this often. */
const WARM_READY_FPS = 12;
/**
 * The phone held the test's way this long while the screen has not turned: the rotation lock.
 * A turning screen takes about half a second.
 */
const SCREEN_STUCK_MS = 1500;
/** Lying flatter than this, gravity says little about which way the phone is turned. */
const STUCK_MAX_PITCH = 60;
/**
 * Setup and marking screens measure nothing, so the pose model runs ten times a second there
 * instead of on every frame: the screen stays responsive on budget phones and the phone is not
 * already hot (and slowed down) when the attempt starts.
 */
const IDLE_POSE_MS = 100;
/**
 * On those screens a slow phone runs the model at most once per this many times its own frame
 * work, so the page keeps about half of each second for the sensors, the marks and the taps. On
 * a budget Android phone the model blocks the page for 130–230 ms a frame, and with nothing in
 * between, the tilt and motion readings reached the page 4–5 times a second instead of 60. A
 * phone whose frame work is under 50 ms keeps IDLE_POSE_MS.
 */
const IDLE_PACE = 2;
/** On <html> while this screen is open (app/globals.css). */
const CAMERA_OPEN_CLASS = "av-camera-open";
/**
 * Precise looks that fail in a row before the full model is made again (a lost GPU context). A
 * second remake in one session moves it to the other delegate.
 */
const PRECISE_FAILS = 3;
/** Native path: after a precise look that failed, the next waits this long. */
const PRECISE_RETRY_MS = 500;
/** Native path: a precise look asked for and not answered in this long is asked for again. */
const PRECISE_LOST_MS = 1500;
/** Native path: how long the start of an attempt waits for a grey picture of the marks. */
const GREY_WAIT_MS = 1000;
/**
 * Native path: a camera that sends no frames for this long is opened again (a warm phone can
 * close it for a moment). One that never sent a frame hands over to the WebView path.
 */
const NATIVE_STALL_MS = 4000;
/** A camera that stops is opened again this many times in a row before the screen gives up on it. */
const CAMERA_RESTARTS = 3;
/** Frames flowing this long after a reopen count the camera as well again (the restarts start over). */
const CAMERA_WELL_MS = 30_000;
/** The pose-backend switch (Android debug builds with the native plugin). Not translated: a test control. */
const BACKEND_LABEL: Record<PoseBackend, string> = {
  webview: "WebView",
  native: "Native auto",
  "native-cpu": "Native CPU",
  "native-gpu": "Native GPU",
};

export function CaptureScreen({
  plan,
  title,
  context,
  file = null,
  recordClip = false,
  announcement,
  initialCalibration = null,
  resume = false,
  progress,
  onClose,
  onResult,
}: Props) {
  const { t, lang } = useI18n();
  const source: "camera" | "file" = file ? "file" : "camera";
  const steps = plan.calibration;

  const [mounted, setMounted] = useState(false);
  const [stage, setStage] = useState<Stage>("opening");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modelState, setModelState] = useState<"loading" | "ready" | "failed" | "off">(plan.pose ? "loading" : "off");
  const [view, setView] = useState<LiveView | null>(null);
  const [calibration, setCalibration] = useState<Calibration>(() => initialCalibration ?? emptyCalibration());
  const [stepIndex, setStepIndex] = useState(0);
  const [lineStart, setLineStart] = useState<Vec | null>(null);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      plan.calibration
        .filter((s) => s.kind === "mark")
        .map((s) => [s.id, s.value == null ? "" : String(s.unit === "m" ? s.value / 100 : s.value)]),
    ),
  );
  const [countLeft, setCountLeft] = useState<number | null>(null);
  const [goFlash, setGoFlash] = useState(false);
  const [flash, setFlash] = useState<"good" | "bad" | null>(null);
  const [tilt, setTilt] = useState<Tilt>(NO_TILT);
  /** Null: this phone has no gyroscope to tell by. */
  const [steady, setSteady] = useState<boolean | null>(null);
  /** Bumped when iOS allows the motion sensors, so listening starts again. */
  const [motionAllowed, setMotionAllowed] = useState(0);
  /** Saved marks that cannot be checked against the picture: the coach decides. */
  const [savedChoice, setSavedChoice] = useState(false);
  const [health, setHealth] = useState<DeviceHealth | null>(null);
  const [light, setLight] = useState<number | null>(null);
  const [fps, setFps] = useState(0);
  /** Frames actually analysed a second, as measured (shown under the title). */
  const [measuredFps, setMeasuredFps] = useState(0);
  const [portrait, setPortrait] = useState(false);
  /** The phone is held the test's way but the screen has not turned with it (see SCREEN_STUCK_MS). */
  const [screenStuck, setScreenStuck] = useState(false);
  const [loupe, setLoupe] = useState<{ x: number; y: number } | null>(null);
  /** The wall-mark bar sits at the top; the assessor can move it to the bottom if it covers a mark. */
  const [markbarLow, setMarkbarLow] = useState(false);
  const [meta, setMeta] = useState("");
  const [recording, setRecording] = useState(false);
  const [analyzerVersion, setAnalyzerVersion] = useState(0);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [fileNote, setFileNote] = useState("");
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [switching, setSwitching] = useState(false);
  /** Bumped on every flip so React mounts a fresh <video> — WebView keeps letterbox on a
   *  video element that once had scaleX applied. */
  const [cameraKey, setCameraKey] = useState(0);
  const [fpsDismissed, setFpsDismissed] = useState(false);
  /** Bumped to open the camera again on the same path (restartCamera, the error card's Try again). */
  const [cameraRun, setCameraRun] = useState(0);
  /**
   * Where the live pose model runs (lib/vision/nativePose.ts). Android shells built with the
   * native plugin run it natively, on the CPU unless a debug build's switch says otherwise. When
   * the native path fails, the screen moves to the WebView path (leaveNative).
   */
  const nativeOk = nativePoseFor(source);
  const [backend, setBackend] = useState<PoseBackend>(() => (nativeOk ? storedBackend() : "webview"));
  const native = nativeOk && backend !== "webview";
  /** Debug builds of the Android shell show the engine switch and the plugin's error messages. */
  const [debugShell, setDebugShell] = useState(false);
  const debugShellRef = useRef(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const loupeRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** iOS: the clip's mic is opened with the camera. Turned off if that leaves the preview blank. */
  const micWithCameraRef = useRef(recordClip && isAppleMobile());
  const engineRef = useRef<PoseEngine | null>(null);
  /** Runs the live model on the faster delegate for this phone (timed once, then remembered). */
  const liveRef = useRef<LiveEngine | null>(null);
  const preciseRef = useRef<PoseEngine | null>(null);
  const preciseBusyRef = useRef(false);
  const preciseFailsRef = useRef(0);
  const preciseRemadeRef = useRef(0);
  /** Set when the full model kept failing on the live model's delegate. */
  const preciseDelegateRef = useRef<Delegate | null>(null);
  /** Last frame the pose model ran on (paced on the setup screens), and what full frames cost. */
  const poseAtRef = useRef(0);
  const workRef = useRef<number[]>([]);
  /** When each of the last 2 s of frames was analysed (not the camera frames the pacing skipped). */
  const analysedRef = useRef<number[]>([]);
  /** The live view last handed to React, as JSON: an unchanged view is not rendered again. */
  const viewSigRef = useRef("");
  /** Earliest time (performance.now) for the next precise look, and the last looks' cost. */
  const preciseNextRef = useRef(0);
  const preciseMsRef = useRef<number[]>([]);
  const preciseWholeRef = useRef(false);
  const pipelineRef = useRef<AthletePipeline | null>(null);
  const zoomRef = useRef<ZoomAssist | null>(null);
  const zoomEnginesRef = useRef<ZoomEngines | null>(null);
  const tickNoRef = useRef(0);
  const motionRef = useRef<MotionSensor | null>(null);
  const analyzerRef = useRef<Analyzer | null>(null);
  const stageStateRef = useRef<Stage>("opening");
  const calibrationRef = useRef<Calibration>(calibration);
  const lineStartRef = useRef<Vec | null>(null);
  const contextRef = useRef(context);
  const onResultRef = useRef(onResult);
  const onCloseRef = useRef(onClose);
  const goTimeRef = useRef<number | null>(null);
  const startedRef = useRef(false);
  const armRequestRef = useRef(false);
  const startedAtRef = useRef<number | null>(null);
  const finishingRef = useRef(false);
  const lastTickRef = useRef<FrameTick | null>(null);
  const trackedRef = useRef<{ athlete: Pose | null; others: Pose[] }>({ athlete: null, others: [] });
  const fitRef = useRef<Fit>({ scale: 1, ox: 0, oy: 0, w: 0, h: 0 });
  const fitSrcRef = useRef({ w: 0, h: 0 });
  const boxRef = useRef({ w: 0, h: 0, dpr: 1 });
  const framesRef = useRef<number[]>([]);
  const inferRef = useRef<number[]>([]);
  const viewAtRef = useRef(0);
  const lightAtRef = useRef(0);
  const portraitRef = useRef(false);
  const recorderRef = useRef<ClipRecorder | null>(null);
  const countdownRef = useRef<{ cancel: () => void } | null>(null);
  const announceDoneRef = useRef<(() => void) | null>(null);
  const rateRef = useRef(0.5);
  const dropsRef = useRef<number[]>([]);
  const ringRef = useRef<RingFrame[]>([]);
  const ringIndexRef = useRef(0);
  const onTickRef = useRef<(tick: FrameTick, nat?: NativeFrame) => void>(() => undefined);
  /** The native camera session while the plugin owns the camera and runs the model. */
  const nativeRef = useRef<NativeCamera | null>(null);
  const nativeOnRef = useRef(false);
  /** The header's frame line on the native path, so it is set only when it changes. */
  const nativeMetaRef = useRef("");
  /** Native path: when the last frame arrived, for the stall watchdog. */
  const nativeFrameAtRef = useRef(0);
  /** Native path: taps waiting for the next grey picture. */
  const pendingTapsRef = useRef<PendingTap[]>([]);
  /** Native path: the start of an attempt waiting for a fresh grey picture. */
  const greyWaitRef = useRef<((shot: GreyShot) => void) | null>(null);
  /** Native path: when the precise look now on its way was asked for; 0 when none is. */
  const preciseAskedRef = useRef(0);
  /** Native path: the loupe's latest wanted patch, and whether one is on its way. */
  const loupeAskRef = useRef<{ x: number; y: number; s: number } | null>(null);
  const loupeBusyRef = useRef(false);
  /** The camera the WebView path opens: the rear one, unless a flip moved off the native path. */
  const openFacingRef = useRef<"environment" | "user">("environment");
  /** Moves this screen to the WebView path (kept in a ref for the native effect's callbacks). */
  const leaveNativeRef = useRef<(broken: boolean, reason: string) => void>(() => undefined);
  /** Opens the stopped camera again on the same path, marks kept (restartCamera). */
  const restartCameraRef = useRef<() => void>(() => undefined);
  /** Where a reopened camera goes back to, instead of the setup screen. */
  const resumeStageRef = useRef<Stage | null>(null);
  /** Reopens in a row, and when the camera last came back (CAMERA_RESTARTS, CAMERA_WELL_MS). */
  const restartsRef = useRef(0);
  const reopenedAtRef = useRef(0);
  /** The camera now open has sent a frame: a stall after that is a stop, not a camera that never ran. */
  const framesSeenRef = useRef(false);
  /** The phone is warm (THERMAL_MODERATE): the setup screens run the model less often. */
  const warmRef = useRef(false);
  const tiltRef = useRef<Tilt>(NO_TILT);
  const facingRef = useRef<"environment" | "user">("environment");
  const profileRef = useRef<ReturnType<typeof classifyDevice> | null>(null);
  /** Keeps the marks on their spots as the phone moves, and stops an attempt if it does. */
  const keeperRef = useRef<MarkKeeper | null>(null);
  /** The first end of a line that is waiting for its second tap. */
  const lineStartKeyRef = useRef<string | null>(null);
  const beginningRef = useRef(false);
  const resumedRef = useRef(false);
  /** Set once "Ready" and "Go" have been started on a test that waits for the runner. */
  const cuedRef = useRef(false);
  /** Starts the attempt if it can start now: a volume key or remote lands here. */
  const startKeyRef = useRef<() => void>(() => undefined);

  contextRef.current = context;
  onResultRef.current = onResult;
  onCloseRef.current = onClose;
  facingRef.current = facing;
  nativeOnRef.current = native;
  if (!keeperRef.current && !file) keeperRef.current = new MarkKeeper(initialCalibration);
  /**
   * Only the live rear camera has the picture and the lens the marks are followed with. On the
   * native path the plugin sends the picture in grey when asked (askGrey).
   */
  const followsMarks = source === "camera" && facing === "environment" && plan.calibration.length > 0;
  const followsRef = useRef(followsMarks);
  followsRef.current = followsMarks;
  if (!profileRef.current) profileRef.current = classifyDevice();
  const profile = profileRef.current;
  /** Until this phone is timed (LiveEngine), the device class guesses the delegate. */
  const guessDelegate: Delegate = profile.preferCpu ? "CPU" : "GPU";

  const liveCameraRequest = useCallback(
    (nextFacing: "environment" | "user") => ({
      // No width/height — let the phone keep its native camera mode.
      audio: false as const,
      orientation: plan.orientation,
      facing: nextFacing,
    }),
    [plan.orientation],
  );

  const currentStep = steps[stepIndex] ?? null;
  const calibrated = isComplete(steps, calibration);

  const go = useCallback((next: Stage) => {
    stageStateRef.current = next;
    setStage(next);
  }, []);

  /** Where an opened camera goes: the setup screen, or back where a reopened one was. */
  const takeResumeStage = useCallback((): Stage => {
    const next = resumeStageRef.current ?? "setup";
    resumeStageRef.current = null;
    return next;
  }, []);

  const setCal = useCallback((next: Calibration) => {
    calibrationRef.current = next;
    setCalibration(next);
  }, []);

  useEffect(() => {
    lineStartRef.current = lineStart;
  }, [lineStart]);

  useEffect(() => {
    setMounted(true);
  }, []);

  // While the camera screen is open, globals.css drops the page-wide film grain: blended over a
  // moving picture, it is redrawn on every camera frame, and on a budget phone the GPU that draws
  // the preview also copies each frame in for the pose model.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add(CAMERA_OPEN_CLASS);
    return () => root.classList.remove(CAMERA_OPEN_CLASS);
  }, []);

  useEffect(() => {
    if (!nativeOk) return;
    let live = true;
    void nativeDebugShell().then((debug) => {
      if (!live) return;
      debugShellRef.current = debug;
      setDebugShell(debug);
    });
    return () => {
      live = false;
    };
  }, [nativeOk]);

  // Phone hold direction from the viewport — not the camera buffer. Many phones hand back a
  // landscape stream while the UI is upright; using frame size falsely warned on Height.
  useEffect(() => {
    if (!mounted) return;
    const read = () => {
      const next = window.innerHeight >= window.innerWidth;
      if (next !== portraitRef.current) {
        portraitRef.current = next;
        setPortrait(next);
      }
    };
    read();
    window.addEventListener("resize", read);
    window.addEventListener("orientationchange", read);
    return () => {
      window.removeEventListener("resize", read);
      window.removeEventListener("orientationchange", read);
    };
  }, [mounted]);

  // ---------- analyzer: one per attempt, built from the current calibration ----------
  const buildAnalyzer = useCallback(() => {
    const cal = calibrationRef.current;
    analyzerRef.current = isComplete(plan.calibration, cal) ? plan.make({ ...contextRef.current, calibration: cal }) : null;
    startedRef.current = false;
    goTimeRef.current = null;
    startedAtRef.current = null;
    armRequestRef.current = false;
    viewSigRef.current = "";
    setView(null);
    setAnalyzerVersion((v) => v + 1);
  }, [plan]);

  useEffect(() => {
    if (BUSY.has(stageStateRef.current)) return;
    buildAnalyzer();
  }, [calibration, buildAnalyzer]);

  // ---------- open the camera or the file ----------
  useEffect(() => {
    // The native path opens its own camera (the effect below).
    if (!mounted || native) return;
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    let releaseWake: (() => void) | null = null;

    (async () => {
      try {
        if (file) {
          objectUrl = URL.createObjectURL(file);
          video.srcObject = null;
          video.src = objectUrl;
          video.muted = true;
          await new Promise<void>((resolve, reject) => {
            video.onloadeddata = () => resolve();
            video.onerror = () => reject(new Error(t("This video could not be read. Use an MP4 or MOV file.")));
          });
          if (cancelled) return;
          video.pause();
          const short = Math.min(video.videoWidth, video.videoHeight);
          setDuration(Number.isFinite(video.duration) ? video.duration : 0);
          setMeta(`${video.videoWidth}×${video.videoHeight}`);
          if (short < 700) setFileNote(t("This video is below 720p, so the result may be less exact."));
        } else {
          // Same live path for every AI test (height included), orientation from the plan. On iOS
          // the mic for the clip's spoken announcement opens here, with the camera: adding it at
          // record time blanks the preview there. The rear camera, unless a flip on the native
          // path asked for the front one. The native camera, if it ran, is closed first.
          const facingNow = openFacingRef.current;
          await releaseLeftoverCamera();
          if (cancelled) return;
          const openLive = async (withMic: boolean) => {
            const next = await openCamera({ ...liveCameraRequest(facingNow), audio: withMic });
            if (cancelled) {
              stopStream(next.stream);
              return null;
            }
            streamRef.current = next.stream;
            if (plan.cameraLongSide) await raiseResolution(next.stream, plan.cameraLongSide);
            if (cancelled) return null;
            const box = boxRef.current;
            await attachStream(video, next.stream, "cover", {
              boxW: box.w || undefined,
              boxH: box.h || undefined,
            });
            return cancelled ? null : next;
          };
          let opened = await openLive(micWithCameraRef.current);
          if (!opened) return;
          if (opened.stream.getAudioTracks().length && !(await showsFrames(video))) {
            if (cancelled) return;
            // Mic and camera together left this phone's preview blank: reopen without the mic.
            micWithCameraRef.current = false;
            stopStream(opened.stream);
            opened = await openLive(false);
            if (!opened) return;
          }
          facingRef.current = facingNow;
          setFacing(facingNow);
          const shownW = video.videoWidth || opened.width;
          const shownH = video.videoHeight || opened.height;
          setMeta(`${shownW}×${shownH} · camera ${Math.round(opened.frameRate || plan.fps)} fps · ${facingNow === "user" ? t("Front") : t("Rear")}`);
          refit();
          draw();
          requestAnimationFrame(() => {
            refit();
            draw();
          });
        }
        releaseWake = await keepAwake();
        if (cancelled) {
          releaseWake();
          return;
        }
        // The location tag is asked for only now that the camera prompt has been answered: Android shows
        // one permission prompt at a time, and overlapping prompts used to close the app.
        warmGeo();
        go(takeResumeStage());
      } catch (err) {
        if (cancelled) return;
        resumeStageRef.current = null;
        setError(err instanceof Error ? t(err.message) : t("The camera could not be opened."));
        go("error");
      }
    })();

    return () => {
      cancelled = true;
      releaseWake?.();
      stopStream(streamRef.current);
      streamRef.current = null;
      video.pause();
      video.srcObject = null;
      if (objectUrl) {
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(objectUrl);
      }
    };
    // Opening runs once per mount, source and pose backend, and again when the camera is reopened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, file, native, cameraRun]);

  // ---------- or the native camera (Android shells with the plugin, docs/native-pose.md) ----------
  // The plugin owns the camera: CameraX draws the preview under the transparent WebView and runs
  // the models on each frame, which arrives in onTick as a NativeFrame with the poses, the motion,
  // and the precise look or grey picture asked for on the frame before.
  useEffect(() => {
    if (!mounted || !native) return;
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const pose = plan.pose;
    const cam = new NativeCamera();
    nativeRef.current = cam;
    let cancelled = false;
    let releaseWake: (() => void) | null = null;
    // A model that throws on every frame sends errors and no frames: the stall watchdog then
    // moves the screen to the WebView path. The message itself is for debug builds.
    const offError = cam.onError((message) => {
      if (debugShellRef.current) setNotice(message);
    });
    // "Native auto": the delegate timed on this phone, said in debug builds.
    const offDelegate = cam.onDelegate((delegate, why) => {
      if (debugShellRef.current) setNotice(`Native ${delegate}: ${why}.`);
    });
    setModelState(pose ? "loading" : "off");
    // The first native frame sets the fit and the size in the header.
    fitSrcRef.current = { w: 0, h: 0 };
    lastTickRef.current = null;
    nativeMetaRef.current = "";
    framesSeenRef.current = false;
    pendingTapsRef.current = [];
    preciseAskedRef.current = 0;
    preciseNextRef.current = 0;
    preciseWholeRef.current = false;
    preciseMsRef.current = [];
    // Nothing runs in WASM while the plugin has the camera. The WebView path keeps its engines
    // cached for the next test, each its own WASM heap: on a 3 GB phone that memory is needed.
    preciseRef.current = null;
    void releasePoseEngines();

    (async () => {
      try {
        await cam.start({
          facing: "environment",
          // Sprint has no pose model: the frames still bring the motion and the light.
          model: pose ? "lite" : "none",
          delegate: backendDelegate(backend),
          // Nothing is timed, and the model is not moved, while an attempt is on.
          busy: () => BUSY.has(stageStateRef.current),
          numPoses: pose?.numPoses ?? 1,
          // Setup screens: ten model runs a second, like IDLE_POSE_MS (the rate effect lifts it).
          maxFps: 1000 / IDLE_POSE_MS,
          rect: rectOf(stageEl),
          // Height reads the head against the wall marks on 1280 px frames, as the WebView path does.
          analysisLong: plan.cameraLongSide ?? 640,
          zoom: !!pose?.prefer,
          precise: !!plan.precise,
          clip: recordClip,
          motion: plan.motion,
          keyFrames: plan.keyFrames ?? 0,
          keyFrameGapMs: Math.max(RING_MIN_GAP_MS, plan.keyFrameGapMs ?? RING_MIN_GAP_MS),
        });
        if (cancelled) return;
        nativeFrameAtRef.current = performance.now();
        facingRef.current = "environment";
        setFacing("environment");
        setModelState(pose ? "ready" : "off");
        releaseWake = await keepAwake();
        if (cancelled) {
          releaseWake();
          return;
        }
        warmGeo();
        go(takeResumeStage());
      } catch (err) {
        if (cancelled) return;
        resumeStageRef.current = null;
        const code = (err as { code?: unknown } | null)?.code;
        // A GPU delegate that will not load (the debug switch's Native GPU) leaves the CPU one,
        // remembered so later screens don't try the GPU again.
        if (code === "MODEL" && backend === "native-gpu") {
          const why = err instanceof Error ? err.message : String(err);
          storeBackend("native-cpu");
          reopenOn("native-cpu", debugShellRef.current ? `Native GPU: ${why}. Using Native CPU.` : "");
          return;
        }
        // Model or camera trouble in the plugin: the WebView path may still work on this phone.
        // A refused permission would be refused there too, so that one is shown.
        if (code !== "PERMISSION" && code !== "STOPPED") {
          leaveNativeRef.current(code === "MODEL", err instanceof Error ? err.message : String(err));
          return;
        }
        setModelState(pose ? "failed" : "off");
        setError(err instanceof Error ? t(err.message) : t("The camera could not be opened."));
        go("error");
      }
    })();

    return () => {
      cancelled = true;
      offError();
      offDelegate();
      releaseWake?.();
      if (nativeRef.current === cam) nativeRef.current = null;
      void cam.stop();
    };
    // Opens once per mount and backend, and again when the camera is reopened; the plan and the
    // clip setting are fixed for this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, native, backend, cameraRun]);

  // The native model runs ten times a second on the setup screens and on every frame from the
  // ready screen on, as the WebView path paces itself in onTick. A warm phone runs it less often
  // before the attempt, so it cools while nothing is measured.
  const warm = health?.thermal != null && health.thermal >= THERMAL_MODERATE;
  warmRef.current = warm;
  useEffect(() => {
    if (!native) return;
    const idle = stage === "setup" || stage === "calibrate";
    nativeRef.current?.setRate(idle ? 1000 / (warm ? WARM_IDLE_POSE_MS : IDLE_POSE_MS) : warm && stage === "ready" ? WARM_READY_FPS : 0);
  }, [native, stage, warm]);

  // Severe heat: the phone itself starts limiting the camera. Said once, quietly.
  const severeHeat = health?.thermal != null && health.thermal >= THERMAL_SEVERE;
  const heatToldRef = useRef(false);
  useEffect(() => {
    if (!severeHeat || heatToldRef.current) return;
    heatToldRef.current = true;
    setNotice(t("The phone is hot. Keep it out of direct sun between attempts."));
  }, [severeHeat, t]);

  // A native camera that stops sending frames is opened again with the marks kept: a warm phone
  // can close its camera for a moment, and that is no reason to leave the native path. One that
  // never sent a frame (or a model that throws on every frame) hands the screen over to the
  // WebView path. A page that was itself stalled, or hidden, is not counted against the camera.
  const cameraOn = stage !== "opening" && stage !== "error";
  useEffect(() => {
    if (!native || !cameraOn) return;
    let checkedAt = performance.now();
    nativeFrameAtRef.current = checkedAt;
    const id = window.setInterval(() => {
      const now = performance.now();
      const pageStalled = now - checkedAt > 2500;
      checkedAt = now;
      if (document.visibilityState !== "visible" || pageStalled) {
        nativeFrameAtRef.current = now;
        return;
      }
      if (framesSeenRef.current && reopenedAtRef.current && now - reopenedAtRef.current > CAMERA_WELL_MS) restartsRef.current = 0;
      if (now - nativeFrameAtRef.current <= NATIVE_STALL_MS) return;
      if (stageStateRef.current === "finishing") return;
      if (framesSeenRef.current && restartsRef.current < CAMERA_RESTARTS) restartCameraRef.current();
      else leaveNativeRef.current(!framesSeenRef.current, "no camera frames");
    }, 1000);
    return () => window.clearInterval(id);
  }, [native, cameraOn]);

  // ---------- pose engines ----------
  // The full model runs on the delegate the live model was timed fastest on (the guess until then).
  const ensurePrecise = useCallback(() => {
    if (preciseRef.current || preciseBusyRef.current) return;
    preciseBusyRef.current = true;
    const wanted = () => preciseDelegateRef.current ?? liveRef.current?.delegate ?? guessDelegate;
    const delegate = wanted();
    getPoseEngine({ model: "full", mode: "IMAGE", numPoses: 2, segmentation: true, delegate })
      .then((engine) => {
        preciseBusyRef.current = false;
        if (wanted() !== delegate) {
          // The phone was timed while this loaded: load it on the faster delegate instead.
          releasePoseEngine(engine);
          ensurePrecise();
          return;
        }
        preciseFailsRef.current = 0;
        preciseRef.current = engine;
      })
      .catch(() => {
        preciseBusyRef.current = false;
      });
  }, [guessDelegate]);

  useEffect(() => {
    if (!plan.pose) return;
    const pose = plan.pose;
    let cancelled = false;
    pipelineRef.current = new AthletePipeline(pose.choose, { minCutoff: pose.minCutoff, beta: pose.beta }, { prefer: pose.prefer });
    const prefer = pose.prefer;
    zoomRef.current = prefer ? new ZoomAssist(prefer) : null;
    zoomEnginesRef.current = null;
    // On the native path the plugin runs the models, the closer look included.
    if (native) return;
    setModelState("loading");
    // Tests that prefer a pose (sit-ups: lying) also get a closer look for an athlete the
    // full-frame detector misses. Optional: without it the full-frame engine works alone.
    const loadZoom = (delegate: Delegate) => {
      if (!prefer) return;
      Promise.all([
        getPoseEngine({ model: "lite", mode: "IMAGE", numPoses: 2, delegate }),
        getPoseEngine({ model: "lite", mode: "VIDEO", numPoses: 2, delegate, slot: "zoom" }),
      ])
        .then(([search, follow]) => {
          if (!cancelled) zoomEnginesRef.current = { search, follow };
        })
        .catch(() => undefined);
    };
    const live = new LiveEngine(
      (delegate) => ({ model: "lite", mode: "VIDEO", numPoses: pose.numPoses, delegate }),
      guessDelegate,
      {
        onEngine: (engine) => {
          if (!cancelled) engineRef.current = engine;
        },
        onDecided: (delegate) => {
          if (cancelled) return;
          // The full model and the zoom move to the faster delegate too; the old ones are freed.
          const precise = preciseRef.current;
          if (precise && precise.delegate !== delegate && !preciseDelegateRef.current) {
            preciseRef.current = null;
            releasePoseEngine(precise);
            if (plan.precise) ensurePrecise();
          }
          const zoom = zoomEnginesRef.current;
          if (zoom && zoom.follow.delegate !== delegate) {
            zoomEnginesRef.current = null;
            releasePoseEngine(zoom.search);
            releasePoseEngine(zoom.follow);
            loadZoom(delegate);
          }
        },
        onFailed: () => {
          if (!cancelled) setModelState("failed");
        },
      },
    );
    liveRef.current = live;
    live
      .start()
      .then(() => {
        if (!cancelled) setModelState("ready");
      })
      .catch(() => {
        if (!cancelled) setModelState("failed");
      });
    loadZoom(live.delegate);
    return () => {
      cancelled = true;
      live.close();
      if (liveRef.current === live) liveRef.current = null;
      engineRef.current = null;
      zoomEnginesRef.current = null;
    };
  }, [plan, guessDelegate, ensurePrecise, native]);

  useEffect(() => {
    motionRef.current = plan.motion ? new MotionSensor(224, 20) : null;
  }, [plan.motion]);

  // Full model + mask (height, reach, landing): wait until the live preview is up. Starting the
  // GPU graph in the same beat as getUserMedia has blanked the camera on some WebViews. The
  // native plugin loads its own with the camera.
  useEffect(() => {
    if (!plan.precise || native) return;
    if (stage === "opening" || stage === "error") return;
    ensurePrecise();
  }, [plan.precise, ensurePrecise, stage, native]);

  // iOS pauses the preview when capture is interrupted and does not resume it by itself. A camera
  // the phone closed (a warm phone can) ends its track: it is opened again, marks kept.
  useEffect(() => {
    if (source !== "camera") return;
    const id = window.setInterval(() => {
      const video = videoRef.current;
      const track = streamRef.current?.getVideoTracks()[0];
      if (video?.paused && track?.readyState === "live" && !track.muted) void video.play().catch(() => undefined);
      if (track?.readyState === "ended" && !nativeOnRef.current && document.visibilityState === "visible") {
        const stageNow = stageStateRef.current;
        if (stageNow === "opening" || stageNow === "error" || stageNow === "finishing") return;
        if (reopenedAtRef.current && performance.now() - reopenedAtRef.current > CAMERA_WELL_MS) restartsRef.current = 0;
        if (restartsRef.current < CAMERA_RESTARTS) restartCameraRef.current();
        else {
          setError(t("The camera stopped. Let the phone cool for a minute, then try again."));
          go("error");
        }
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [source, go, t]);

  // ---------- phone tilt ----------
  useEffect(() => {
    if (!plan.level || source !== "camera") return;
    return watchTilt((next) => {
      tiltRef.current = next;
      setTilt(next);
    });
  }, [plan.level, source]);

  // ---------- how the phone is turned ----------
  useEffect(() => {
    if (source !== "camera") return;
    return keeperRef.current?.watch();
  }, [source, motionAllowed]);

  // On Android the screen turns with the phone while the camera is open, rotation lock or not.
  useEffect(() => {
    if (source !== "camera") return;
    return holdScreenFollowsPhone();
  }, [source]);

  // Where the app cannot turn the screen (an iPhone, a browser, an older app build), a phone held
  // the test's way while the screen stays as it was means the rotation lock is on: say so, rather
  // than asking for a turn the coach has already made.
  const screenWrongWay = source === "camera" && (plan.orientation === "landscape" ? portrait : !portrait);
  useEffect(() => {
    if (!screenWrongWay) return;
    let since: number | null = null;
    const stop = watchTilt((next) => {
      // Gravity gives the turn from the phone's natural position, which on a few tablets is landscape.
      const naturalLandscape = screenAngle() % 180 === 0 ? !portraitRef.current : portraitRef.current;
      const turned = next.orientation === "landscape";
      const held = turned !== naturalLandscape ? "landscape" : "portrait";
      const now = performance.now();
      since = next.available && next.pitch < STUCK_MAX_PITCH && held === plan.orientation ? (since ?? now) : null;
      setScreenStuck(since != null && now - since >= SCREEN_STUCK_MS);
    });
    return () => {
      stop();
      setScreenStuck(false);
    };
  }, [screenWrongWay, plan.orientation]);

  // ---------- voice, remote and the phone's condition ----------
  useEffect(() => {
    if (source === "camera") void prepareVoice(lang);
  }, [source, lang]);

  const cameraUp = stage !== "opening" && stage !== "error";
  useEffect(() => {
    if (source !== "camera" || !cameraUp) return;
    let stopped = false;
    const read = () => {
      void deviceHealth().then((next) => {
        if (!stopped) setHealth(next);
      });
    };
    read();
    const id = window.setInterval(read, HEALTH_EVERY_MS);
    return () => {
      stopped = true;
      window.clearInterval(id);
    };
  }, [source, cameraUp]);

  // Only on the ready screen: at any other time these keys do what they usually do.
  useEffect(() => {
    if (source !== "camera" || stage !== "ready") return;
    let last = -Infinity;
    return watchCaptureKeys(() => {
      const now = performance.now();
      if (now - last < KEY_DEBOUNCE_MS) return;
      last = now;
      startKeyRef.current();
    });
  }, [source, stage]);

  // ---------- drawing ----------
  const draw = useCallback(() => {
    const canvas = overlayRef.current;
    const g = canvas?.getContext("2d");
    if (!canvas || !g) return;
    g.clearRect(0, 0, canvas.width, canvas.height);
    const fit = fitRef.current;
    if (!fit.w) return;
    const painter = canvasPainter(g, fit, boxRef.current.dpr);
    const tracked = trackedRef.current;
    for (const other of tracked.others) drawSkeleton(painter, other, "guide", 0.45, true);
    if (tracked.athlete) drawSkeleton(painter, tracked.athlete, "good");
    const tick = lastTickRef.current;
    if (analyzerRef.current?.draw && tick) analyzerRef.current.draw(painter, tick.t);
    const keeper = followsRef.current && tick ? keeperRef.current : null;
    const startKey = lineStartKeyRef.current;
    // The marks go with the picture on screen now, which is newer than the frame the model just
    // finished: drawn at that frame's time, they trailed the picture by the model's run time.
    const shownAt = performance.now();
    drawCalibration(
      painter,
      plan.calibration,
      keeper ? keeper.live(calibrationRef.current, shownAt) : calibrationRef.current,
      lineStartRef.current ? ((keeper && startKey ? keeper.where(startKey, shownAt) : null) ?? lineStartRef.current) : null,
    );
  }, [plan.calibration]);

  const refit = useCallback(() => {
    const video = videoRef.current;
    const box = boxRef.current;
    // The native preview is not in the <video>: its frames carry their size, and the plugin
    // covers the stage with it the same way (fitCover).
    const nativeTick = nativeOnRef.current ? lastTickRef.current : null;
    const w = nativeTick ? nativeTick.width : video?.videoWidth ?? 0;
    const h = nativeTick ? nativeTick.height : video?.videoHeight ?? 0;
    if (!w || !h || !box.w) return;
    // Live camera fills the stage (cover). Uploaded clips stay contain so the whole frame is visible.
    fitRef.current = source === "camera" ? fitCover(w, h, box.w, box.h) : fitContain(w, h, box.w, box.h);
    fitSrcRef.current = { w, h };
    if (source === "camera" && !nativeTick && video) {
      layoutVideoCover(video, box.w, box.h);
    }
  }, [source]);

  useEffect(() => {
    const stageEl = stageRef.current;
    const canvas = overlayRef.current;
    if (!stageEl || !canvas) return;
    const resize = () => {
      const rect = stageEl.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      boxRef.current = { w: rect.width, h: rect.height, dpr };
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      nativeRef.current?.layout(rectOf(stageEl));
      refit();
      draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(stageEl);
    resize();
    return () => observer.disconnect();
  }, [mounted, draw, refit]);

  // ---------- ending an attempt ----------
  const stopRecorder = useCallback(async (): Promise<Blob | null> => {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    setRecording(false);
    if (!recorder) return null;
    try {
      return await recorder.stop();
    } catch {
      return null;
    }
  }, []);

  const finish = useCallback(async () => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    keeperRef.current?.disarm();
    countdownRef.current?.cancel();
    countdownRef.current = null;
    go("finishing");
    const video = videoRef.current;
    const analyzer = analyzerRef.current;
    const endT = lastTickRef.current?.t ?? performance.now();
    const outcome: Outcome =
      analyzer && startedRef.current
        ? analyzer.finish(endT)
        : recaptureOutcome(t("The attempt did not start."), plan.code, 0);
    const keyAt = analyzer?.keyFrameTime?.() ?? null;
    // The still is the newest frame: the <video>, or on the native path the plugin's copy of it.
    // The decisive frame comes from the ring of kept frames: this page's, or the plugin's.
    let still: LiveImage | null = null;
    let ring: ReadonlyArray<{ t: number; canvas: CanvasImageSource }> = ringRef.current;
    const cam = nativeRef.current;
    const lastTick = lastTickRef.current;
    if (cam) {
      const [shot, kept] = await Promise.all([cam.snapshot(), keyAt != null && plan.keyFrames ? cam.keyFrame(keyAt) : Promise.resolve(null)]);
      void cam.setRing(false);
      const image = shot?.image ?? kept?.image;
      if (image && lastTick) still = { image, width: lastTick.width, height: lastTick.height };
      ring = kept ? [{ t: kept.t, canvas: kept.image }] : [];
    } else if (video?.videoWidth) {
      still = { image: video, width: video.videoWidth, height: video.videoHeight };
    }
    const keyFrame = renderKeyFrame(still, ring, keyAt, analyzer, trackedRef.current.athlete);
    const clip = await stopRecorder();
    video?.pause();
    const keeper = followsRef.current ? keeperRef.current : null;
    onResultRef.current({ outcome, keyFrame, clip, source, calibration: keeper ? keeper.withAnchors(calibrationRef.current) : calibrationRef.current });
  }, [go, plan.code, plan.keyFrames, source, stopRecorder, t]);

  const cancelRun = useCallback(
    (message = "") => {
      keeperRef.current?.disarm();
      // Cancel during the announcement: end its wait now, or Start stays blocked until it runs out.
      announceDoneRef.current?.();
      countdownRef.current?.cancel();
      countdownRef.current = null;
      silence();
      void stopRecorder();
      void nativeRef.current?.setRing(false);
      if (source === "file") videoRef.current?.pause();
      finishingRef.current = false;
      setCountLeft(null);
      setNotice(message);
      go("ready");
      buildAnalyzer();
    },
    [buildAnalyzer, go, source, stopRecorder],
  );

  // ---------- per-frame work (kept in a ref so the frame loop never restarts) ----------
  // `nat`: the native path's frame, with the plugin's poses and readings for it.
  onTickRef.current = (tick: FrameTick, nat?: NativeFrame) => {
    if (finishingRef.current) return;
    const video = videoRef.current;
    if (!video) return;
    lastTickRef.current = tick;
    if (fitSrcRef.current.w !== tick.width || fitSrcRef.current.h !== tick.height || !fitRef.current.w) refit();
    if (nat) {
      const line = `${tick.width}×${tick.height} · ${t("Rear")}`;
      if (line !== nativeMetaRef.current) {
        nativeMetaRef.current = line;
        setMeta(line);
      }
    }

    // Turning the phone changes the frame, so taps made on the old frame no longer match.
    const cal = calibrationRef.current;
    if (cal.width && (cal.width !== tick.width || cal.height !== tick.height)) {
      setCal(emptyCalibration(tick.width, tick.height));
      setStepIndex(0);
      setLineStart(null);
      lineStartRef.current = null;
      lineStartKeyRef.current = null;
      setSavedChoice(false);
      if (BUSY.has(stageStateRef.current)) cancelRun(t("The phone was turned during the attempt. Mark the setup again and restart."));
      if (steps.length && stageStateRef.current === "ready") go("calibrate");
    }
    const now = performance.now();
    const frames = framesRef.current;
    frames.push(now);
    while (frames.length && now - frames[0] > 2000) frames.shift();

    // The marks follow the phone; during an attempt, the phone must not move at all. The picture
    // is the <video>'s on the WebView path. The native path sends it in grey with the frame after
    // an ask: taps and the start of an attempt wait for it, and the looks ask for it when due.
    const keeper = followsRef.current ? keeperRef.current : null;
    if (keeper) {
      keeper.size(tick.width, tick.height);
      if (nat?.grey) {
        for (const tap of pendingTapsRef.current.splice(0)) {
          if (tap.w === tick.width && tap.h === tick.height) keeper.tap(tap.key, tap.point, nat.grey, tick.t);
        }
        greyWaitRef.current?.({ frame: nat.grey, t: tick.t });
      }
      const natGrey = nat ? nat.grey : null;
      const grab: GreyGrab = nat ? () => natGrey : () => greyFrame(video, tick.width, tick.height);
      const stageNow = stageStateRef.current;
      const marking = stageNow === "setup" || stageNow === "calibrate" || stageNow === "ready";
      const guarding = stageNow !== "finishing" && BUSY.has(stageNow);
      if (marking) {
        const seen = trackedRef.current;
        applyFollow(keeper.follow(grab, tick, calibrationRef.current, seen.athlete ? [seen.athlete, ...seen.others] : seen.others, stageNow === "ready", now));
      } else if (guarding && keeper.moved(grab, tick, now)) {
        cancelRun(t("The phone moved during the attempt. Check the marks and start again."));
        beep(TONES.bad);
        vibrate([80, 60, 80]);
        say(t("Phone moved"), lang);
        draw();
        return;
      }
      if (nat && (marking || guarding) && (pendingTapsRef.current.length || greyWaitRef.current || keeper.wantsPicture(now))) {
        nativeRef.current?.askGrey();
      }
    }

    // Setup and marking screens: the model runs ten times a second (IDLE_POSE_MS), or less on a
    // phone where a frame's work is slow (IDLE_PACE), and the overlay (marks, loupe aim) on every
    // frame. The native camera paces itself (the rate effect) and never blocks the page. While
    // the phone's delegates are still being timed and somebody is in view (the only frames the
    // timing counts), a slow phone runs the model back to back as in an attempt: with gaps between
    // frames the GPU gets idle time it never gets during one, and the delegate kept should be the
    // faster one in an attempt.
    const idleStage = stageStateRef.current === "setup" || stageStateRef.current === "calibrate";
    if (!nat && idleStage) {
      const timedNow = !!liveRef.current?.timing && (!!trackedRef.current.athlete || trackedRef.current.others.length > 0);
      const work = workRef.current;
      const workMs = work.length ? work.reduce((a, b) => a + b, 0) / work.length : 0;
      const idleMs = warmRef.current ? WARM_IDLE_POSE_MS : IDLE_POSE_MS;
      const gap = timedNow ? idleMs : Math.max(idleMs, IDLE_PACE * workMs);
      if (now - poseAtRef.current < gap) {
        draw();
        return;
      }
    }
    poseAtRef.current = now;
    analysedRef.current.push(now);

    // Pose. While the zoom follows the athlete in a crop, the full frame (the partner, a
    // second athlete) is checked every third frame to keep the cost near one inference.
    let poses: Pose[] = [];
    let inferMs = 0;
    const engine = engineRef.current;
    const zoom = zoomRef.current;
    const tickNo = ++tickNoRef.current;
    if (nat) {
      // The plugin ran the models on this frame: the full frame (skipped on two frames in three
      // while the zoom follows, as below) and the crop the zoom asked for on an earlier frame.
      poses = nat.poses;
      inferMs = nat.inferMs;
      if (zoom) {
        zoom.observe(tick.width, tick.height, tick.t, poses);
        if (nat.zoom) poses = zoom.apply(nat.zoom, tick.width, tick.height, tick.t, poses);
        nativeRef.current?.setZoom(zoom.plan(tick.width, tick.height, tick.t));
      }
    } else {
      if (engine && plan.pose && !(zoom?.following && tickNo % 3 !== 0)) {
        try {
          const began = performance.now();
          const result = engine.detect(liveSource(video, tick.width, tick.height, engine.delegate), tick.width, tick.height, tick.t);
          poses = result.poses;
          inferMs += result.inferenceMs;
          // Times this phone's delegates between attempts, and swaps in the faster one.
          liveRef.current?.report(performance.now() - began, poses.length, BUSY.has(stageStateRef.current));
        } catch {
          poses = [];
          // A lost GPU context throws on every frame: after a few, the other delegate takes over.
          liveRef.current?.failed();
        }
      }
      const zoomEngines = zoomEnginesRef.current;
      if (zoom && zoomEngines && engine) {
        try {
          poses = zoom.step(video, tick.width, tick.height, tick.t, poses, zoomEngines);
          inferMs += zoom.lastMs;
        } catch {
          // The full-frame poses stand on their own.
        }
      }
    }
    if (inferMs) {
      inferRef.current.push(inferMs);
      if (inferRef.current.length > 30) inferRef.current.shift();
    }
    const tracked = pipelineRef.current?.process(poses, tick.t) ?? { athlete: null, raw: null, others: poses, athleteId: null };
    trackedRef.current = { athlete: tracked.athlete, others: tracked.others };

    let motion: MotionSample | null = null;
    if (nat) motion = nat.motion;
    else if (motionRef.current) motion = motionRef.current.sample(video, { x: 0, y: 0, w: tick.width, h: tick.height });

    // Starting an attempt empties the ring, so frames are kept only during one: before, each copy
    // only cost GPU time the camera preview and the model need on a budget phone. The native
    // plugin keeps its own ring (setRing), with the same size and gap.
    if (plan.keyFrames && !nat && BUSY.has(stageStateRef.current)) keepRingFrame(ringRef.current, ringIndexRef, plan.keyFrames, plan.keyFrameGapMs ?? RING_MIN_GAP_MS, video, tick);

    const analyzer = analyzerRef.current;
    const current = stageStateRef.current;
    if (analyzer) {
      if (!startedRef.current) {
        if (goTimeRef.current != null && tick.t >= goTimeRef.current) {
          analyzer.start(goTimeRef.current);
          startedRef.current = true;
          startedAtRef.current = tick.t;
        } else if (armRequestRef.current) {
          armRequestRef.current = false;
          analyzer.start(tick.t);
          startedRef.current = true;
          startedAtRef.current = tick.t;
        }
      }
      let precise: PreciseFrame | null = null;
      if (nat) {
        // The plugin ran the look asked for on the frame before on this frame, so the analyzer
        // reads it with this frame's poses and time, as on the WebView path.
        const look = nat.precise;
        if (look) {
          preciseAskedRef.current = 0;
          precise = look.frame;
          // A crop that loses the athlete is retried once on the whole frame.
          preciseWholeRef.current = !look.frame?.pose && !preciseWholeRef.current;
          preciseMsRef.current.push(look.inferMs);
          if (preciseMsRef.current.length > 10) preciseMsRef.current.shift();
          // It ran on the plugin's worker, which then has less time for the live model: precise
          // looks take at most their share, as below. A failed one (Java makes the model again)
          // is tried again a little later.
          const share = plan.preciseShare ?? 1 / 3;
          preciseNextRef.current = look.frame ? now + look.inferMs * (1 / share - 1) : now + PRECISE_RETRY_MS;
        }
      } else if (analyzer.needsPrecise?.(tick.t) && now >= preciseNextRef.current) {
        ensurePrecise();
        const preciseEngine = preciseRef.current;
        if (preciseEngine) {
          const began = performance.now();
          precise = preciseLook(preciseEngine, video, tick, tracked.athlete, analyzer.preciseGrey?.() ?? null, preciseWholeRef.current);
          // A crop that loses the athlete is retried once on the whole frame.
          preciseWholeRef.current = !precise?.pose && !preciseWholeRef.current;
          if (precise) preciseFailsRef.current = 0;
          else if (++preciseFailsRef.current >= PRECISE_FAILS) {
            // The full model keeps throwing (a lost GPU context): make a fresh one, and if that
            // fails too, make it on the other delegate.
            preciseFailsRef.current = 0;
            preciseRef.current = null;
            releasePoseEngine(preciseEngine);
            if (++preciseRemadeRef.current >= 2) preciseDelegateRef.current = preciseEngine.delegate === "GPU" ? "CPU" : "GPU";
            ensurePrecise();
          }
          const spent = performance.now() - began;
          preciseMsRef.current.push(spent);
          if (preciseMsRef.current.length > 10) preciseMsRef.current.shift();
          // Precise looks take at most their share of the time (a third by default), so tracking
          // stays smooth on slow phones.
          const share = plan.preciseShare ?? 1 / 3;
          preciseNextRef.current = performance.now() + spent * (1 / share - 1);
        }
      }
      const tiltNow = tiltRef.current;
      analyzer.push({
        t: tick.t,
        width: tick.width,
        height: tick.height,
        athlete: tracked.athlete,
        raw: tracked.raw,
        others: tracked.others,
        athleteId: tracked.athleteId,
        motion,
        precise,
        level: source === "camera" && tiltNow.available ? { pitch: tiltNow.pitch, roll: tiltNow.roll } : null,
      });
      // Native: the next precise look is asked for once this frame's is read, for the next frame.
      const preciseWaiting = preciseAskedRef.current > 0 && now - preciseAskedRef.current < PRECISE_LOST_MS;
      if (nat && !preciseWaiting && analyzer.needsPrecise?.(tick.t) && now >= preciseNextRef.current) {
        const crop = preciseWholeRef.current ? { x: 0, y: 0, w: tick.width, h: tick.height } : preciseCrop(tracked.athlete, tick.width, tick.height);
        nativeRef.current?.askPrecise(crop, analyzer.preciseGrey?.() ?? null, tracked.athlete, tick.width, tick.height);
        preciseAskedRef.current = now;
      }
      for (const event of analyzer.drainEvents()) {
        // A buzz can nudge a propped-up phone off its marks mid-attempt: only tests without marks buzz.
        if (event.ok) {
          beep(TONES.good);
          if (!followsRef.current) vibrate(35);
          setFlash("good");
        } else {
          beep(TONES.bad);
          if (!followsRef.current) vibrate([40, 50, 40]);
          setFlash("bad");
        }
      }
      if (now - viewAtRef.current > 90) {
        viewAtRef.current = now;
        // The screen is rendered again only when the view changed: on a slow phone each render
        // of this screen costs frames.
        const next = analyzer.view(tick.t);
        const sig = JSON.stringify(next);
        if (sig !== viewSigRef.current) {
          viewSigRef.current = sig;
          setView(next);
        }
      }
      if (current === "running" && startedRef.current) {
        // The clock starts at the runner's first movement; these words tell the starter when to send them.
        if (plan.cue === "ready-go" && !cuedRef.current && analyzer.readyForGo?.()) {
          cuedRef.current = true;
          readyThenGo();
        }
        const maxed = startedAtRef.current != null && tick.t - startedAtRef.current > plan.maxMs;
        if (analyzer.finished || maxed) {
          if (plan.start === "countdown") {
            beep(TONES.stop);
            say(t("Stop"), lang);
            if (!followsRef.current) vibrate(120);
          }
          void finish();
        }
      }
    }

    // Light and speed, twice a second.
    if (now - lightAtRef.current > 500) {
      lightAtRef.current = now;
      // Small changes in light do not render the screen again (the chip only cares about the limits).
      const luma = nat ? nat.luma : meanLuma(video);
      setLight((prev) => (prev != null && luma != null && Math.abs(prev - luma) < 4 ? prev : luma));
      setSteady(keeperRef.current?.steady(now) ?? null);
      const tickFps = frames.length > 1 ? Math.round(((frames.length - 1) * 1000) / Math.max(1, frames[frames.length - 1] - frames[0])) : 0;
      const work = workRef.current;
      const workMs = work.length ? work.reduce((a, b) => a + b, 0) / work.length : 0;
      // On the paced screens, the rate the phone would keep up during the attempt. The native
      // camera skips frames there, so the rate the plan asks the camera for stands in as the cap.
      setFps(idleStage && workMs > 0 ? Math.min(nat ? plan.fps : tickFps, Math.round(1000 / workMs)) : tickFps);
      const analysed = analysedRef.current;
      while (analysed.length && now - analysed[0] > 2000) analysed.shift();
      setMeasuredFps(analysed.length > 1 ? Math.round(((analysed.length - 1) * 1000) / Math.max(1, analysed[analysed.length - 1] - analysed[0])) : 0);
      if (source === "file") setPosition(video.currentTime);
    }

    // Uploaded video: slow playback when frames are being skipped, speed up when keeping up.
    if (source === "file" && current === "running") {
      const drops = dropsRef.current;
      drops.push(tick.dropped);
      if (drops.length > 30) drops.shift();
      const dropped = drops.reduce((a, b) => a + b, 0);
      if (dropped > 3 && rateRef.current > 0.2) rateRef.current = Math.max(0.2, rateRef.current * 0.8);
      else if (dropped === 0 && drops.length === 30 && rateRef.current < 1) rateRef.current = Math.min(1, rateRef.current * 1.1);
      if (Math.abs(video.playbackRate - rateRef.current) > 0.01) video.playbackRate = rateRef.current;
    }
    draw();
    const work = workRef.current;
    // What bounds the frame rate: this function on the WebView path, the plugin's worker natively.
    work.push(nat ? nat.workMs : performance.now() - now);
    if (work.length > 20) work.shift();
  };

  const active = stage !== "opening" && stage !== "error";
  useEffect(() => {
    if (!active) return;
    if (native) {
      const cam = nativeRef.current;
      if (!cam) return;
      return cam.onFrame((frame) => {
        nativeFrameAtRef.current = performance.now();
        framesSeenRef.current = true;
        onTickRef.current(frame.tick, frame);
      });
    }
    const video = videoRef.current;
    if (!video) return;
    return startFrameLoop(video, (tick) => onTickRef.current(tick), source === "file" ? "media" : "capture");
  }, [active, source, native]);

  // Uploaded video reaches its end: finish with what was seen.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || source !== "file") return;
    const ended = () => {
      if (stageStateRef.current === "running") void finish();
    };
    video.addEventListener("ended", ended);
    return () => video.removeEventListener("ended", ended);
  }, [finish, source]);

  // The app going to the background stops the camera: abandon the attempt rather than miscount.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden" && BUSY.has(stageStateRef.current) && source === "camera") {
        cancelRun(t("The app was closed during the attempt. Start again."));
      }
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [cancelRun, source, t]);

  // Android back gesture closes the camera instead of leaving the session.
  useEffect(() => {
    if (!mounted) return;
    const marker = { ...(window.history.state ?? {}), avCapture: true };
    window.history.pushState(marker, "");
    let popped = false;
    const onPop = () => {
      popped = true;
      onCloseRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      if (!popped && window.history.state?.avCapture) window.history.back();
    };
  }, [mounted]);

  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(null), 260);
    return () => window.clearTimeout(id);
  }, [flash]);

  useEffect(() => {
    if (!goFlash) return;
    const id = window.setTimeout(() => setGoFlash(false), 700);
    return () => window.clearTimeout(id);
  }, [goFlash]);

  useEffect(
    () => () => {
      countdownRef.current?.cancel();
      silence();
      void recorderRef.current?.stop();
      recorderRef.current = null;
    },
    [],
  );

  /** Same camera for every test: swap front/rear without leaving CaptureScreen. */
  async function flipCamera() {
    if (source !== "camera" || switching) return;
    const stageNow = stageStateRef.current;
    if (stageNow === "opening" || stageNow === "error" || BUSY.has(stageNow)) return;
    const next = facing === "environment" ? "user" : "environment";
    if (nativeOnRef.current) {
      // The native path runs the rear camera only: the front one opens on the WebView path.
      openFacingRef.current = next;
      toWebView(steps.length ? t("Camera switched. Mark the setup again.") : "");
      return;
    }
    setSwitching(true);
    setNotice("");
    try {
      const opened = await openCamera({ ...liveCameraRequest(next), audio: micWithCameraRef.current });
      if (plan.cameraLongSide) await raiseResolution(opened.stream, plan.cameraLongSide);
      const previous = streamRef.current;
      streamRef.current = opened.stream;
      stopStream(previous);
      facingRef.current = next;
      openFacingRef.current = next;
      setFacing(next);
      // Remount <video> before attach — reusing an element that was mirrored leaves letterbox.
      setCameraKey((key) => key + 1);
      keeperRef.current?.clear();
      pendingTapsRef.current = [];
      lineStartKeyRef.current = null;
      setSavedChoice(false);
      // Wall / tape marks are in the previous camera's pixels; ask for a fresh set-up when needed.
      if (steps.length) {
        setStepIndex(0);
        setLineStart(null);
        setNotice(t("Camera switched. Mark the setup again."));
        if (stageNow === "ready" || stageNow === "calibrate") go("calibrate");
      }
    } catch (err) {
      setNotice(err instanceof Error ? t(err.message) : t("The camera could not be opened."));
      setSwitching(false);
    }
  }

  /** Steps the pose backend native CPU → native GPU → WebView, and reopens the camera on it. */
  function switchBackend() {
    const stageNow = stageStateRef.current;
    if (!nativeOk || switching || stageNow === "opening" || BUSY.has(stageNow)) return;
    const next = nextBackend(backend);
    storeBackend(next);
    openFacingRef.current = "environment";
    reopenOn(next, "");
  }

  /**
   * Closes this camera and opens it again on `next`. Marks are in the old camera's pixels, which
   * need not be the new one's even when the sizes match, so they are placed again.
   */
  function reopenOn(next: PoseBackend, message: string) {
    pipelineRef.current?.reset();
    zoomRef.current?.reset();
    inferRef.current = [];
    workRef.current = [];
    analysedRef.current = [];
    preciseMsRef.current = [];
    keeperRef.current?.clear();
    pendingTapsRef.current = [];
    lineStartKeyRef.current = null;
    setSavedChoice(false);
    setCal(emptyCalibration());
    setStepIndex(0);
    setLineStart(null);
    lineStartRef.current = null;
    buildAnalyzer();
    setError("");
    setNotice(message);
    go("opening");
    setBackend(next);
  }

  /** This screen goes on with the camera and the model in the WebView. */
  function toWebView(message: string) {
    if (BUSY.has(stageStateRef.current)) cancelRun();
    reopenOn("webview", message);
  }

  /**
   * The native path failed: the WebView path takes over. `broken`: it will not work on this phone
   * (the model did not load, the camera sent no frames), so later screens skip it too. The reason
   * is shown in debug builds only.
   */
  leaveNativeRef.current = (broken: boolean, reason: string) => {
    if (!nativeOnRef.current) return;
    if (broken) markNativeBroken();
    toWebView(debugShellRef.current && reason ? `Native camera: ${reason}. Using the WebView.` : "");
  };

  /**
   * The camera stopped after it had been sending frames (a warm phone can close it for a moment):
   * it is opened again on the same path, back on the screen it was on, with the marks kept, since
   * the phone has not moved (the mark keeper still checks). An attempt under way is cancelled.
   */
  restartCameraRef.current = () => {
    const stageNow = stageStateRef.current;
    if (stageNow === "opening" || stageNow === "error" || stageNow === "finishing") return;
    const wasRunning = BUSY.has(stageNow);
    if (wasRunning) cancelRun();
    restartsRef.current += 1;
    reopenedAtRef.current = performance.now();
    resumeStageRef.current = stageNow === "setup" || stageNow === "calibrate" ? stageNow : "ready";
    pendingTapsRef.current = [];
    setError("");
    setNotice(wasRunning ? t("The camera stopped for a moment and was opened again. Start the attempt again.") : "");
    go("opening");
    setCameraRun((n) => n + 1);
  };

  /** The error card's Try again: the camera is opened again from the setup screen. */
  function retryCamera() {
    restartsRef.current = 0;
    resumeStageRef.current = null;
    setError("");
    setNotice("");
    go("opening");
    setCameraRun((n) => n + 1);
  }

  // After a flip remounts <video>, attach the pending stream to the fresh element.
  useEffect(() => {
    if (cameraKey === 0 || source !== "camera") return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) {
      setSwitching(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const box = boxRef.current;
        await attachStream(video, stream, "cover", {
          boxW: box.w || undefined,
          boxH: box.h || undefined,
        });
        if (cancelled) return;
        const shownW = video.videoWidth || 0;
        const shownH = video.videoHeight || 0;
        if (shownW && shownH) {
          setCal(emptyCalibration(shownW, shownH));
          setMeta(
            `${shownW}×${shownH} · camera ${Math.round(plan.fps)} fps · ${facingRef.current === "user" ? t("Front") : t("Rear")}`,
          );
        }
        refit();
        draw();
        requestAnimationFrame(() => {
          if (cancelled) return;
          refit();
          draw();
        });
      } catch (err) {
        if (!cancelled) {
          setNotice(err instanceof Error ? t(err.message) : t("The camera could not be opened."));
        }
      } finally {
        if (!cancelled) setSwitching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cameraKey, source, plan.fps, refit, draw, setCal, t]);

  // ---------- calibration taps ----------
  /** The camera frame's size in pixels: the <video>'s, or the native frames'. */
  function frameSize(): { w: number; h: number } {
    if (nativeOnRef.current) return fitSrcRef.current;
    const video = videoRef.current;
    return { w: video?.videoWidth ?? 0, h: video?.videoHeight ?? 0 };
  }

  function pointToVideo(clientX: number, clientY: number): Vec | null {
    const stageEl = stageRef.current;
    const size = frameSize();
    if (!stageEl || !size.w || !size.h || !fitRef.current.w) return null;
    const rect = stageEl.getBoundingClientRect();
    // Front camera preview is CSS-mirrored; undo that so taps hit the real video pixels.
    let x = clientX - rect.left;
    if (facingRef.current === "user") x = rect.width - x;
    const p = screenToVideo({ x, y: clientY - rect.top }, fitRef.current);
    if (p.x < 0 || p.y < 0 || p.x > size.w || p.y > size.h) return null;
    return p;
  }

  function drawLoupe(clientX: number, clientY: number) {
    const canvas = loupeRef.current;
    const video = videoRef.current;
    const p = pointToVideo(clientX, clientY);
    if (!canvas || !video) return;
    // Three times the on-screen size around the finger.
    const srcSize = canvas.width / 3 / Math.max(0.05, fitRef.current.scale);
    if (!p) {
      canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const cam = nativeRef.current;
    if (cam) {
      // The native preview is not in the <video>: the plugin sends that part of its newest frame.
      loupeAskRef.current = { x: p.x, y: p.y, s: srcSize };
      if (!loupeBusyRef.current) void loupeFromPlugin(cam);
      return;
    }
    paintLoupe(canvas, (g, size) => g.drawImage(video, p.x - srcSize / 2, p.y - srcSize / 2, srcSize, srcSize, 0, 0, size, size));
  }

  /** Native loupe: one patch on its way at a time, then the newest point the finger reached. */
  async function loupeFromPlugin(cam: NativeCamera) {
    loupeBusyRef.current = true;
    try {
      for (let want = loupeAskRef.current; want; want = loupeAskRef.current) {
        loupeAskRef.current = null;
        const { x, y, s } = want;
        const patch = await cam.framePatch(x - s / 2, y - s / 2, s, s);
        const canvas = loupeRef.current;
        if (!patch || !canvas) continue;
        paintLoupe(canvas, (g, size) => {
          const k = size / s;
          g.drawImage(patch.image, (patch.x - (x - s / 2)) * k, (patch.y - (y - s / 2)) * k, patch.width * k, patch.height * k);
        });
      }
    } finally {
      loupeBusyRef.current = false;
    }
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (stageStateRef.current !== "calibrate" || !currentStep) return;
    // Phone is the wrong way: the orient card is up; ignore mark taps until they rotate.
    const holdWrong =
      source === "camera" &&
      ((plan.orientation === "landscape" && portraitRef.current) ||
        (plan.orientation === "portrait" && !portraitRef.current));
    if (holdWrong) return;
    (event.target as Element).setPointerCapture?.(event.pointerId);
    setLoupe({ x: event.clientX, y: event.clientY });
    requestAnimationFrame(() => drawLoupe(event.clientX, event.clientY));
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!loupe) return;
    setLoupe({ x: event.clientX, y: event.clientY });
    drawLoupe(event.clientX, event.clientY);
  }

  function onPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (!loupe) return;
    setLoupe(null);
    const step = currentStep;
    const video = videoRef.current;
    const p = pointToVideo(event.clientX, event.clientY);
    if (!step || !p || !video) return;
    setNotice("");
    beep(TONES.mark);
    vibrate(15);
    const keeper = followsRef.current ? keeperRef.current : null;
    const tick = lastTickRef.current;
    const remember = (key: string, point: Vec) => {
      if (!keeper || !tick) return;
      if (nativeOnRef.current) {
        // The plugin sends the picture with the next frame (onTick asks for it).
        pendingTapsRef.current.push({ key, point, w: tick.width, h: tick.height });
        nativeRef.current?.askGrey();
      } else {
        keeper.tap(key, point, greyFrame(video, tick.width, tick.height), performance.now());
      }
    };
    const size = frameSize();
    const base = calibrationRef.current.width ? calibrationRef.current : emptyCalibration(size.w, size.h);
    if (step.kind === "mark") {
      const raw = Number(String(values[step.id] ?? "").replace(",", "."));
      if (step.editable && !(Number.isFinite(raw) && String(values[step.id] ?? "").trim() !== "")) {
        setNotice(t("Type the reading at this mark first."));
        return;
      }
      const value = Number.isFinite(raw) && String(values[step.id] ?? "").trim() !== "" ? (step.unit === "m" ? raw * 100 : raw) : step.value ?? 0;
      remember(markKey(step.id), p);
      const next = { ...base, marks: { ...base.marks, [step.id]: { x: p.x, y: p.y, value } } };
      setCal(next);
      advance(next);
    } else if (!lineStartRef.current) {
      const key = lineKey(step.id, "a");
      remember(key, p);
      lineStartKeyRef.current = key;
      setLineStart(p);
      lineStartRef.current = p;
    } else {
      remember(lineKey(step.id, "b"), p);
      // The phone may have turned between the two taps: the first end is where it is now.
      const a = (keeper && tick ? keeper.where(lineKey(step.id, "a"), performance.now()) : null) ?? lineStartRef.current;
      const next = { ...base, lines: { ...base.lines, [step.id]: { a, b: p } } };
      setCal(next);
      setLineStart(null);
      lineStartRef.current = null;
      lineStartKeyRef.current = null;
      advance(next);
    }
    draw();
  }

  /** What the last look at the picture found out about the marks. */
  function applyFollow(result: Follow | null) {
    if (!result) return;
    if (result.commit) setCal(result.commit);
    if (result.lost) {
      const next = dropPoints(calibrationRef.current, result.lost);
      setCal(next);
      setLineStart(null);
      lineStartRef.current = null;
      lineStartKeyRef.current = null;
      setStepIndex(Math.max(0, steps.findIndex((s) => (s.kind === "mark" ? !(s.id in next.marks) : !(s.id in next.lines)))));
      setNotice(t("A mark could not be found after the phone moved. Tap it again."));
      if (stageStateRef.current === "ready") go("calibrate");
    }
    if (result.saved === "changed") {
      const size = frameSize();
      setCal(emptyCalibration(size.w, size.h));
      setStepIndex(0);
      setNotice(t("The picture has changed since these marks were saved. Mark the setup again."));
      if (stageStateRef.current === "ready") go("calibrate");
    } else if (result.saved === "unknown") {
      if (stageStateRef.current === "setup" && isComplete(steps, calibrationRef.current)) setSavedChoice(true);
    }
    if (result.saved && result.saved !== "unknown" && resume && !resumedRef.current && stageStateRef.current === "setup") {
      resumedRef.current = true;
      void openSetup();
    }
  }

  function advance(next: Calibration) {
    const remaining = steps.findIndex((s) => (s.kind === "mark" ? !(s.id in next.marks) : !(s.id in next.lines)));
    if (remaining === -1) {
      setStepIndex(steps.length);
      go("ready");
    } else {
      setStepIndex(remaining);
    }
  }

  function undo() {
    setNotice("");
    if (lineStartRef.current) {
      if (lineStartKeyRef.current) forgetPoints(lineStartKeyRef.current);
      lineStartKeyRef.current = null;
      setLineStart(null);
      lineStartRef.current = null;
      draw();
      return;
    }
    const placed = [...steps].reverse().find((s) => (s.kind === "mark" ? s.id in calibration.marks : s.id in calibration.lines));
    if (!placed) return;
    forgetPoints(markKey(placed.id), lineKey(placed.id, "a"), lineKey(placed.id, "b"));
    const next: Calibration = {
      ...calibration,
      marks: Object.fromEntries(Object.entries(calibration.marks).filter(([id]) => id !== placed.id)),
      lines: Object.fromEntries(Object.entries(calibration.lines).filter(([id]) => id !== placed.id)),
    };
    setCal(next);
    setStepIndex(steps.indexOf(placed));
    go("calibrate");
    draw();
  }

  /** Undo: the points go from the keeper, and from the taps still waiting for a native picture. */
  function forgetPoints(...keys: string[]) {
    keeperRef.current?.forget(...keys);
    pendingTapsRef.current = pendingTapsRef.current.filter((tap) => !keys.includes(tap.key));
  }

  function recalibrate() {
    keeperRef.current?.clear();
    pendingTapsRef.current = [];
    lineStartKeyRef.current = null;
    setSavedChoice(false);
    const size = frameSize();
    setCal(emptyCalibration(size.w, size.h));
    setStepIndex(0);
    setLineStart(null);
    lineStartRef.current = null;
    setNotice("");
    go("calibrate");
    draw();
  }

  // ---------- uploaded video: pick the start point ----------
  function seek(seconds: number) {
    const video = videoRef.current;
    if (!video) return;
    const target = clamp(seconds, 0, Math.max(0, (video.duration || duration) - 0.05));
    video.currentTime = target;
    setPosition(target);
    pipelineRef.current?.reset();
    zoomRef.current?.reset();
    buildAnalyzer();
  }

  // ---------- start ----------
  /** iOS allows the motion sensors only in answer to a tap, so this comes first in a tap's work. */
  function askForMotion() {
    if (source !== "camera" || !motionNeedsPermission()) return;
    void requestTiltPermission().then((allowed) => {
      if (allowed) setMotionAllowed((n) => n + 1);
    });
  }

  async function openSetup() {
    askForMotion();
    await unlockAudio();
    if (steps.length && !isComplete(steps, calibrationRef.current)) {
      const first = steps.findIndex((s) => (s.kind === "mark" ? !(s.id in calibration.marks) : !(s.id in calibration.lines)));
      setStepIndex(Math.max(0, first));
      go("calibrate");
    } else {
      go("ready");
    }
  }

  /**
   * Waits for the press on the button to die away, puts the marks where the picture now shows them
   * and arms the guard. False: the coach went somewhere else in the meantime.
   */
  async function holdStill(video: HTMLVideoElement): Promise<boolean> {
    const keeper = followsRef.current ? keeperRef.current : null;
    if (!keeper) return true;
    const sleep = (ms: number) => new Promise((done) => window.setTimeout(done, ms));
    await sleep(PRESS_SHAKE_MS);
    if (stageStateRef.current !== "ready") return false;
    // The "Phone steady" chip's limit. The looser "settled" one let a slow turn through, and the
    // guard then stopped the attempt a moment after it began.
    const steady = () => keeper.steady(performance.now()) !== false;
    if (!steady()) {
      setNotice(t("Hold the phone still…"));
      const deadline = performance.now() + ANCHOR.settleWaitMs;
      while (!steady() && performance.now() < deadline) {
        await sleep(50);
        if (stageStateRef.current !== "ready") return false;
      }
      setNotice("");
    }
    const tick = lastTickRef.current;
    if (!tick) return true;
    // The picture now: the <video>'s, or the plugin's next frame, taken after the phone settled.
    let shot: GreyShot | null = null;
    if (nativeRef.current) {
      shot = await nextGrey(performance.now(), GREY_WAIT_MS);
      if (stageStateRef.current !== "ready") return false;
    } else {
      const frame = greyFrame(video, tick.width, tick.height);
      shot = frame ? { frame, t: performance.now() } : null;
    }
    const moved = keeper.refresh(shot?.frame ?? null, shot?.t ?? performance.now(), calibrationRef.current);
    if (moved) {
      setCal(moved);
      buildAnalyzer();
    }
    keeper.arm(nativeRef.current && shot ? shot.t : performance.now());
    return true;
  }

  /** Native path: the grey picture of the first frame taken at or after `after`, or null after `ms`. */
  function nextGrey(after: number, ms: number): Promise<GreyShot | null> {
    return new Promise((resolve) => {
      const done = (shot: GreyShot | null) => {
        window.clearTimeout(timer);
        if (greyWaitRef.current === take) greyWaitRef.current = null;
        resolve(shot);
      };
      // A picture asked for earlier can come from before the phone settled: then one more is asked for.
      const take = (shot: GreyShot) => {
        if (shot.t >= after) done(shot);
        else nativeRef.current?.askGrey();
      };
      const timer = window.setTimeout(() => done(null), ms);
      greyWaitRef.current = take;
      nativeRef.current?.askGrey();
    });
  }

  async function begin() {
    if (beginningRef.current) return;
    beginningRef.current = true;
    try {
      await startAttempt();
    } finally {
      beginningRef.current = false;
    }
  }

  /** "Ready", then "Go": the tones work even where the phone has no voice for the language. */
  function readyThenGo() {
    beep(TONES.tick);
    say(t("Ready"), lang);
    const timer = window.setTimeout(() => {
      if (stageStateRef.current !== "running") return;
      beep(TONES.go);
      say(t("Go"), lang);
      setGoFlash(true);
    }, READY_TO_GO_MS);
    countdownRef.current = { cancel: () => window.clearTimeout(timer) };
  }

  async function startAttempt() {
    unlockVoice();
    await unlockAudio();
    const video = videoRef.current;
    if (!video) return;
    setNotice("");
    if (source === "camera" && !(await holdStill(video))) return;
    // Keep an analyzer that has been watching the setup (it learns the start pose), but never reuse one.
    if (!analyzerRef.current || startedRef.current) buildAnalyzer();
    finishingRef.current = false;
    startedRef.current = false;
    cuedRef.current = false;
    goTimeRef.current = null;
    ringRef.current = [];
    ringIndexRef.current = 0;
    preciseAskedRef.current = 0;
    // The plugin's ring starts empty with the attempt too.
    if (plan.keyFrames) void nativeRef.current?.setRing(true);

    if (source === "file") {
      rateRef.current = 0.5;
      dropsRef.current = [];
      video.playbackRate = 0.5;
      armRequestRef.current = true;
      go("running");
      await video.play().catch(() => undefined);
      return;
    }

    const cam = nativeRef.current;
    if (recordClip && (cam || streamRef.current)) {
      let withSound = true;
      if (cam) {
        // The plugin records the MP4, and asks for the microphone the first time.
        recorderRef.current = (await cam.startClip(true)) ? nativeClip(cam) : null;
      } else if (streamRef.current) {
        withSound = await addMicTrack(streamRef.current);
        recorderRef.current = startClip(streamRef.current);
        if (video.paused) await video.play().catch(() => undefined);
      }
      setRecording(!!recorderRef.current);
      // The spoken name and test are only worth the wait when the clip records sound.
      if (recorderRef.current && announcement && withSound) {
        go("announce");
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            announceDoneRef.current = null;
            window.clearTimeout(timer);
            resolve();
          };
          announceDoneRef.current = finish;
          const timer = window.setTimeout(finish, ANNOUNCE_MS);
        });
        if (finishingRef.current || stageStateRef.current === "ready" || stageStateRef.current === "setup") return;
      }
    }

    if (plan.start === "countdown") {
      go("countdown");
      setCountLeft(null);
      // The word comes first, so it does not talk over the ticks the athlete is timing from.
      if (say(t("Ready"), lang)) {
        await new Promise((done) => window.setTimeout(done, READY_LEAD_MS));
        if (stageStateRef.current !== "countdown") return;
      }
      setCountLeft(3);
      const run = countdown(3, (left) => {
        if (stageStateRef.current !== "countdown") return;
        setCountLeft(left);
        if (left === 0) {
          setGoFlash(true);
          go("running");
          say(t("Go"), lang);
          if (!followsRef.current) vibrate(120);
        }
      });
      countdownRef.current = run;
      goTimeRef.current = run.go;
    } else {
      armRequestRef.current = true;
      go("running");
    }
  }

  function skipAnnounce() {
    announceDoneRef.current?.();
  }

  // Another attempt with nothing to re-check (no marks on this test): straight to the ready screen.
  useEffect(() => {
    if (!resume || stage !== "setup" || resumedRef.current || followsMarks) return;
    resumedRef.current = true;
    void openSetup();
    // Runs when the stage arrives at setup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume, stage, followsMarks]);

  if (!mounted) return null;

  // ---------- view ----------
  const engine = engineRef.current;
  const avgInfer = inferRef.current.length ? Math.round(inferRef.current.reduce((a, b) => a + b, 0) / inferRef.current.length) : 0;
  const avgPrecise = preciseMsRef.current.length
    ? Math.round(preciseMsRef.current.reduce((a, b) => a + b, 0) / preciseMsRef.current.length)
    : 0;
  const levelOk = !plan.level || !tilt.available ? null : tilt.pitch <= 2.5 && tilt.roll <= 2.5;
  const lightOk = light == null ? null : light > 45 && light < 230;
  const speedOk = !plan.pose || modelState !== "ready" || fps === 0 ? null : fps >= 12;
  const deviceChips: Array<Check & { params?: Record<string, string | number> }> = [
    ...(plan.level && source === "camera"
      ? [
          tilt.available
            ? { id: "level", label: "Phone level ({deg}°)", params: { deg: Math.round(Math.max(tilt.pitch, tilt.roll)) }, ok: levelOk }
            : { id: "level", label: "Phone level", ok: null },
        ]
      : []),
    ...(steady != null && source === "camera" ? [{ id: "steady", label: steady ? "Phone steady" : "Phone moving", ok: steady }] : []),
    { id: "light", label: light != null && light <= 45 ? "Too dark" : light != null && light >= 230 ? "Too bright" : "Light", ok: lightOk },
    // The frame rate is for debug builds: a coach cannot do anything about it.
    ...(plan.pose && debugShell ? [{ id: "speed", label: fps ? "{fps} fps" : "Speed", params: { fps }, ok: speedOk }] : []),
  ];
  const wrongWay = screenWrongWay;
  const running = stage === "running" || stage === "countdown" || stage === "announce";
  const analyzerReady = analyzerVersion >= 0 && !!analyzerRef.current;
  const canStart = stage === "ready" && (!plan.pose || modelState === "ready") && analyzerReady && !wrongWay;
  startKeyRef.current = () => {
    if (canStart) void begin();
  };
  // The native path runs the rear camera only: a flip to the front one moves to the WebView path.
  const canFlip = source === "camera" && !switching && stage !== "opening" && stage !== "error" && stage !== "finishing" && !running;
  const canSwitchBackend = nativeOk && debugShell && !switching && stage !== "opening" && !BUSY.has(stage);
  const nativeDelegate = nativeRef.current?.delegate ?? backendDelegate(backend);
  const promptStep = stage === "calibrate" ? currentStep : null;
  // Before the attempt the reading shows only when it says something (a live reach or height),
  // not a clock or count still at zero.
  const hasReading = !!view && !/^[\s0.:—-]*$/.test(view.primary);
  const showReadout = !!view && (stage === "running" || stage === "finishing" || (stage === "ready" && hasReading));
  const lowFps = debugShell && speedOk === false && (stage === "ready" || stage === "running");
  // Frames analysed a second as measured, under the title in every build. On the setup screens the
  // model is paced (IDLE_POSE_MS, IDLE_PACE), so it reads lower there than in an attempt.
  const fpsLine = measuredFps > 0 && stage !== "opening" && stage !== "error" ? t("{fps} fps", { fps: measuredFps }) : "";
  const guide = walkthroughView({
    stage,
    wrongWay,
    hasCalibrationSteps: steps.length > 0,
    calibrated,
    source,
    lowFps: lowFps && !fpsDismissed,
    hasNotice: !!notice,
    orientation: plan.orientation,
  });

  // The marks' readings, so a wrong one is seen before the attempt (a wall mark typed as the
  // other's value reads every height wrong).
  const markSteps = steps.filter((s) => s.kind === "mark");
  const scaleLine =
    calibrated && markSteps.length && stage === "ready"
      ? markSteps.map((s) => `${t(s.tag)} ${formatReading(calibration.marks[s.id]?.value ?? 0, s.unit)}`).join(" · ")
      : "";

  let underLabel = "";
  if (modelState === "loading") underLabel = t("Loading pose model…");
  else if (modelState === "failed") underLabel = t("Pose model failed");
  else if (source === "file") underLabel = t("Analyse from here");
  else underLabel = plan.start === "countdown" ? t("Start · 3-2-1 GO") : t("Start, then the athlete goes");

  // The one thing to fix, from the analyzer, while the athlete gets ready and during the attempt.
  const coachLine =
    view?.coach && !guide.showOrientBlock && (stage === "ready" || stage === "countdown" || stage === "running") ? view.coach : null;

  // Only what needs fixing, and only before the attempt: two at most, the analyzer's own first.
  // Checks that pass are not listed (the coach line says when all is set), nothing sits over the
  // picture during the attempt, and the analyzer's checks give way to a coach line that already
  // names its top problem (the phone's level too, when that is what it says).
  const coachTalks = !!coachLine && coachLine.tone !== "good";
  const chips: Array<Check & { params?: Record<string, string | number> }> = running
    ? []
    : [...(coachTalks ? [] : (view?.checks ?? [])), ...deviceChips.filter((chip) => !(chip.id === "level" && coachLine?.id === "notLevel"))]
        .filter((chip) => chip.ok === false)
        .slice(0, 2);
  const showChips = guide.showChips && chips.length > 0;

  const readout =
    showReadout && view && !guide.showOrientBlock ? (
      <div className="capture-readout" aria-live="polite">
        <b>{view.primary}</b>
        {view.unit ? <i>{t(view.unit)}</i> : null}
        <span>{t(view.caption, view.captionParams)}</span>
        {view.gauge != null && stage === "running" ? (
          <span className="capture-gauge" aria-hidden="true">
            <span style={{ height: `${Math.round(clamp(view.gauge, 0, 1) * 100)}%` }} />
          </span>
        ) : null}
      </div>
    ) : null;

  // Wall and tape marks: a slim bar instead of a card, so the picture stays free to tap.
  const markbar =
    guide.showCalibrate && promptStep ? (
      <div className={`capture-markbar${markbarLow ? " is-low" : ""}`} role="group" aria-label={t("Mark the setup")}>
        <div className="capture-markbar-head">
          <span className="capture-markbar-step">{t("{n}/{total}", { n: stepIndex + 1, total: steps.length })}</span>
          <p>
            {t(promptStep.prompt)}
            {promptStep.kind === "line" ? ` · ${lineStart ? t("tap the far end") : t("tap the near end")}` : ""}
          </p>
          <button
            className="cam-mini"
            type="button"
            onClick={() => setMarkbarLow((v) => !v)}
            aria-label={markbarLow ? t("Move this bar to the top") : t("Move this bar to the bottom")}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 4v16M7 9l5-5 5 5M7 15l5 5 5-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        <div className="capture-markbar-tools">
          {promptStep.kind === "mark" && promptStep.editable ? (
            <label className="capture-markbar-value">
              <span>{t("Mark reads")}</span>
              <input
                inputMode="decimal"
                enterKeyHint="done"
                value={values[promptStep.id] ?? ""}
                onChange={(event) => setValues((current) => ({ ...current, [promptStep.id]: event.target.value }))}
                aria-label={t("Reading at this mark")}
              />
              <span>{promptStep.unit ?? "cm"}</span>
            </label>
          ) : stepIndex === 0 && !lineStart ? (
            <span className="capture-markbar-hint">{t("Touch, slide to aim, lift to place")}</span>
          ) : (
            <span className="capture-spacer" />
          )}
          <button
            className="cam-chip"
            type="button"
            onClick={undo}
            disabled={!lineStart && !Object.keys(calibration.marks).length && !Object.keys(calibration.lines).length}
          >
            {t("Undo")}
          </button>
          <button className="cam-chip" type="button" onClick={() => go("setup")}>
            {t("Back")}
          </button>
        </div>
      </div>
    ) : null;

  return createPortal(
    <div
      className={`capture${flash ? ` flash-${flash}` : ""}${portrait ? " is-portrait" : " is-landscape"}${native && stage !== "error" ? " is-native" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${title} · ${t("camera")}`}
    >
      <div
        className={`capture-stage${source === "camera" ? " is-live" : ""}${stage === "calibrate" ? " is-marking" : ""}${facing === "user" ? " is-mirrored" : ""}`}
        ref={stageRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => setLoupe(null)}
      >
        <div className="capture-media">
          <div className="capture-mirror">
            <video
              key={cameraKey}
              ref={videoRef}
              playsInline
              muted
              autoPlay={!file}
              disablePictureInPicture
            />
          </div>
          <canvas ref={overlayRef} className="capture-overlay" aria-hidden="true" />
        </div>
      </div>
      {loupe ? (
        <canvas
          ref={loupeRef}
          className="capture-loupe"
          width={160}
          height={160}
          style={{
            left: clamp(loupe.x - 80, 8, window.innerWidth - 168),
            top: loupe.y - 200 < 8 ? loupe.y + 40 : loupe.y - 200,
          }}
          aria-hidden="true"
        />
      ) : null}

      <header className="capture-top">
        <button className="cam-close" type="button" onClick={onClose} aria-label={t("Close camera")}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M7 7l10 10M17 7L7 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <div className="capture-title">
          <p>
            {title}
            {progress && (progress.of > 1 || progress.best) ? (
              <strong className="capture-progress-line">
                {progress.of > 1 ? t("Attempt {n} of {total}", { n: progress.attempt, total: progress.of }) : ""}
                {progress.best ? `${progress.of > 1 ? " · " : ""}${t("Best {value}", { value: progress.best })}` : ""}
              </strong>
            ) : null}
          </p>
          {/* Frame size and model timings are for debug builds; every build shows the frame rate. */}
          {debugShell ? (
            <span>
              {source === "file" ? `${t("Recorded video")} · ${meta}` : meta}
              {native
                ? ` · Native${plan.pose ? " Lite" : ""} ${nativeDelegate}${avgInfer ? ` ${avgInfer} ms` : ""}`
                : engine
                  ? ` · ${engine.model === "lite" ? "Lite" : "Full"} ${engine.delegate}${avgInfer ? ` ${avgInfer} ms` : ""}`
                  : ""}
              {fpsLine ? ` · ${fpsLine}` : ""}
              {/* The plugin runs precise looks on the CPU whatever the live model runs on. */}
              {avgPrecise && native ? ` · Full CPU ${avgPrecise} ms` : ""}
              {avgPrecise && !native && preciseRef.current ? ` · Full ${preciseRef.current.delegate} ${avgPrecise} ms` : ""}
            </span>
          ) : source === "file" ? (
            <span>
              {t("Recorded video")}
              {fpsLine ? ` · ${fpsLine}` : ""}
            </span>
          ) : fpsLine ? (
            <span className="capture-fps">{fpsLine}</span>
          ) : null}
          {scaleLine ? <span className="capture-scale">{scaleLine}</span> : null}
        </div>
        {nativeOk && debugShell ? (
          <button
            className="cam-chip"
            type="button"
            disabled={!canSwitchBackend}
            onClick={switchBackend}
            title="Where the pose model runs: native on the delegate timed for this phone, native CPU, native GPU, WebView"
          >
            {BACKEND_LABEL[backend]}
          </button>
        ) : null}
        {source === "camera" ? (
          <button
            className="cam-flip"
            type="button"
            disabled={!canFlip}
            onClick={() => void flipCamera()}
            aria-label={facing === "environment" ? t("Switch to front camera") : t("Switch to rear camera")}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M7 7h7.5a4.5 4.5 0 0 1 0 9H9"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path d="M9 4.5L7 7l2 2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              <path
                d="M17 17H9.5a4.5 4.5 0 0 1 0-9H15"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path d="M15 19.5L17 17l-2-2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ) : null}
        {recording ? <span className="rec-dot">{t("REC")}</span> : null}
      </header>

      {showChips || coachLine || readout || (markbar && !markbarLow) ? (
        <div className={`capture-hud${loupe ? " is-aiming" : ""}`}>
          {markbar && !markbarLow ? markbar : null}
          {coachLine ? (
            <div className={`capture-coach tone-${coachLine.tone}`} role="status" aria-live="polite" key={coachLine.id}>
              <span className="capture-coach-icon" aria-hidden="true">
                {coachLine.tone === "good" ? "✓" : "!"}
              </span>
              <p>{t(coachLine.text, coachLine.params)}</p>
            </div>
          ) : null}
          {showChips || readout ? (
            <div className="capture-hud-row">
              {showChips ? (
                <ul className="capture-chips" aria-label={t("Readiness")}>
                  {chips.map((chip) => (
                    <li key={chip.id} className={chip.ok == null ? "" : chip.ok ? "is-ok" : "is-bad"}>
                      {t(chip.label, chip.params)}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="capture-spacer" />
              )}
              {readout}
            </div>
          ) : null}
        </div>
      ) : null}
      {markbar && markbarLow ? markbar : null}

      {guide.showFpsHint ? (
        <div className="capture-banner is-soft capture-banner-action" role="status">
          <p>{t("This phone is running slowly. Close other apps or use a better-lit spot.")}</p>
          <button className="cam-text" type="button" onClick={() => setFpsDismissed(true)}>
            {t("Dismiss")}
          </button>
        </div>
      ) : null}

      {stage === "countdown" && countLeft == null ? <div className="capture-count is-go">{t("Ready")}</div> : null}
      {stage === "countdown" && countLeft != null && countLeft > 0 ? (
        <div className="capture-count" aria-live="assertive" key={countLeft}>
          {countLeft}
        </div>
      ) : null}
      {goFlash ? <div className="capture-count is-go">{t("GO")}</div> : null}

      {view?.cue && stage === "running" ? (
        <p className={`capture-cue tone-${view.cue.tone}`} key={view.cue.at}>
          {t(view.cue.text)}
        </p>
      ) : null}

      {guide.showNotice ? (
        <div className="capture-banner is-soft capture-banner-action" role="status">
          <p>{notice}</p>
          <button className="cam-text" type="button" onClick={() => setNotice("")}>
            {t("Dismiss")}
          </button>
        </div>
      ) : null}

      {guide.showAnnounce ? (
        <div className="capture-card capture-announce" role="status">
          <p className="capture-card-kicker">{t("Recording")}</p>
          <p className="capture-card-title">{t("Say this out loud")}</p>
          <p className="capture-announce-line">{announcement}</p>
          <span className="capture-progress" aria-hidden="true">
            <span style={{ animationDuration: `${ANNOUNCE_MS}ms` }} />
          </span>
          <div className="capture-actions">
            <button className="cam-text" type="button" onClick={skipAnnounce}>
              {t("Skip")}
            </button>
          </div>
        </div>
      ) : null}

      {stage === "opening" ? <p className="capture-status">{source === "file" ? t("Opening the video…") : t("Opening the camera…")}</p> : null}

      {guide.showError ? (
        <div className="capture-card" role="alert">
          <p className="capture-card-kicker">{t("Something went wrong")}</p>
          <p className="capture-card-title">{source === "file" ? t("Video unavailable") : t("Camera unavailable")}</p>
          <p className="capture-hint">{error}</p>
          <div className="capture-actions">
            {source === "camera" ? (
              <>
                <button className="cam-text" type="button" onClick={onClose}>
                  {t("Close")}
                </button>
                <button className="cam-primary" type="button" onClick={retryCamera}>
                  {t("Try again")}
                </button>
              </>
            ) : (
              <button className="cam-primary" type="button" onClick={onClose}>
                {t("Close")}
              </button>
            )}
          </div>
        </div>
      ) : null}

      {guide.showOrientBlock ? (
        <div className="capture-card capture-card-mini capture-orient" role="alertdialog" aria-labelledby="capture-orient-title">
          <p className="capture-card-title" id="capture-orient-title">
            {screenStuck
              ? t("The screen did not turn. Turn off the phone's rotation lock.")
              : plan.orientation === "portrait"
                ? t("Hold the phone upright for this test.")
                : t("Turn the phone sideways for this test.")}
          </p>
          <div className="capture-actions">
            <button className="cam-text" type="button" onClick={onClose}>
              {t("Close")}
            </button>
          </div>
        </div>
      ) : null}

      {guide.showSetup ? (
        // Close is the × in the top bar, so this stays one line of text and one button.
        <div className="capture-setupbar">
          <div className="capture-setupbar-text">
            <p className="capture-card-kicker">{t("Set up")}</p>
            <p>
              {savedChoice && calibrated
                ? t("These marks were saved earlier and cannot be checked against the picture. Keep them only if the phone has not moved.")
                : t(plan.placement)}
            </p>
            {fileNote ? <p className="capture-warn">{fileNote}</p> : null}
            {modelState === "failed" ? <p className="capture-warn">{t("The pose model did not load on this phone. Close and enter the result by hand.")}</p> : null}
          </div>
          {savedChoice && calibrated ? (
            <div className="capture-setupbar-actions">
              <button
                className="cam-text"
                type="button"
                onClick={() => {
                  askForMotion();
                  recalibrate();
                }}
              >
                {t("Mark again")}
              </button>
              <button
                className="cam-primary"
                type="button"
                onClick={() => {
                  setSavedChoice(false);
                  void openSetup();
                }}
              >
                {t("Keep marks")}
              </button>
            </div>
          ) : (
            <button className="cam-primary" type="button" onClick={() => void openSetup()}>
              {steps.length && !calibrated ? t("Mark the setup") : t("Continue")}
            </button>
          )}
        </div>
      ) : null}

      {source === "file" && stage === "ready" && duration > 0 ? (
        <div className="capture-scrub">
          <span>{t("Move to the start of the attempt, then press start.")}</span>
          <div>
            <button className="cam-mini" type="button" onClick={() => seek(position - 1 / 30)} aria-label={t("Back one frame")}>
              ‹
            </button>
            <input
              type="range"
              min={0}
              max={duration}
              step={1 / 30}
              value={position}
              onChange={(event) => seek(Number(event.target.value))}
              aria-label={t("Start point")}
            />
            <button className="cam-mini" type="button" onClick={() => seek(position + 1 / 30)} aria-label={t("Forward one frame")}>
              ›
            </button>
            <output>{position.toFixed(2)} s</output>
          </div>
        </div>
      ) : null}

      <footer className="capture-bottom">
        {guide.showReadyChrome ? (
          <>
            {steps.length ? (
              <button className="cam-text" type="button" onClick={recalibrate}>
                {t("Re-mark")}
              </button>
            ) : (
              <span className="capture-spacer" />
            )}
            <button className="cam-shutter" type="button" disabled={!canStart} onClick={() => void begin()} aria-label={t("Start")}>
              <span />
            </button>
            <span className="capture-under">
              {wrongWay
                ? screenStuck
                  ? t("The screen did not turn. Turn off the phone's rotation lock.")
                  : plan.orientation === "portrait"
                    ? t("Hold the phone upright for this test.")
                    : t("Turn the phone sideways for this test.")
                : underLabel}
            </span>
          </>
        ) : guide.showRunningChrome || stage === "announce" ? (
          <>
            <button className="cam-text" type="button" onClick={() => cancelRun()}>
              {t("Cancel")}
            </button>
            <button
              className="cam-shutter is-on"
              type="button"
              onClick={() => (stage === "running" ? void finish() : cancelRun())}
              aria-label={t("Stop")}
            >
              <span />
            </button>
            <span className="capture-under">{stage === "running" ? t("Stop and score") : t("Stop")}</span>
          </>
        ) : stage === "finishing" ? (
          <p className="capture-status is-inline">{t("Working out the result…")}</p>
        ) : null}
      </footer>

    </div>,
    document.body,
  );
}

// ---------- helpers ----------

/** The native camera's recording, behind the same interface as the WebView's MediaRecorder clip. */
function nativeClip(cam: NativeCamera): ClipRecorder {
  return { type: "video/mp4", stop: () => cam.stopClip() };
}

let lumaCanvas: HTMLCanvasElement | null = null;
/** Mean brightness 0..255 from a 32×18 copy of the frame. */
function meanLuma(video: HTMLVideoElement): number | null {
  if (!video.videoWidth) return null;
  if (!lumaCanvas) {
    lumaCanvas = document.createElement("canvas");
    lumaCanvas.width = 32;
    lumaCanvas.height = 18;
  }
  const g = lumaCanvas.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  try {
    g.drawImage(video, 0, 0, 32, 18);
    const data = g.getImageData(0, 0, 32, 18).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    return sum / (data.length / 4);
  } catch {
    return null;
  }
}

/** Long side of the kept frames; 640 px keeps a 40-frame ring under ~40 MB in portrait. */
const RING_LONG_SIDE = 640;
/** At 60 fps every other frame is enough for an evidence still, and the ring covers twice as long. Plans can ask for more. */
const RING_MIN_GAP_MS = 30;

/** Keeps the last few frames at low resolution so the decisive one can be shown afterwards. */
function keepRingFrame(
  ring: RingFrame[],
  index: { current: number },
  size: number,
  gapMs: number,
  video: HTMLVideoElement,
  tick: FrameTick,
) {
  const newest = index.current > 0 ? ring[(index.current - 1) % size] : null;
  if (newest && tick.t - newest.t < Math.max(RING_MIN_GAP_MS, gapMs) && tick.t >= newest.t) return;
  const scale = Math.min(1, RING_LONG_SIDE / Math.max(1, tick.width, tick.height));
  const w = Math.round(tick.width * scale);
  const h = Math.round(tick.height * scale);
  let slot = ring[index.current % size];
  if (!slot) {
    slot = { t: 0, canvas: document.createElement("canvas") };
    ring[index.current % size] = slot;
  }
  if (slot.canvas.width !== w) slot.canvas.width = w;
  if (slot.canvas.height !== h) slot.canvas.height = h;
  slot.canvas.getContext("2d")?.drawImage(video, 0, 0, w, h);
  slot.t = tick.t;
  index.current += 1;
}

/** The newest camera frame, sized in the pixels the poses use. */
interface LiveImage {
  image: CanvasImageSource;
  width: number;
  height: number;
}

/** The marking loupe: a circle with the picture `picture` draws in it, and a crosshair. */
function paintLoupe(canvas: HTMLCanvasElement, picture: (g: CanvasRenderingContext2D, size: number) => void) {
  const g = canvas.getContext("2d");
  if (!g) return;
  const size = canvas.width;
  g.clearRect(0, 0, size, size);
  g.save();
  g.beginPath();
  g.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  g.clip();
  g.fillStyle = "#000";
  g.fillRect(0, 0, size, size);
  picture(g, size);
  g.strokeStyle = "#fbbf24";
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(size / 2, size / 2 - 18);
  g.lineTo(size / 2, size / 2 - 5);
  g.moveTo(size / 2, size / 2 + 5);
  g.lineTo(size / 2, size / 2 + 18);
  g.moveTo(size / 2 - 18, size / 2);
  g.lineTo(size / 2 - 5, size / 2);
  g.moveTo(size / 2 + 5, size / 2);
  g.lineTo(size / 2 + 18, size / 2);
  g.stroke();
  g.restore();
}

/** Evidence still: the decisive frame (or the last one) with the analyzer's marks drawn on it. */
function renderKeyFrame(
  live: LiveImage | null,
  ring: ReadonlyArray<{ t: number; canvas: CanvasImageSource }>,
  at: number | null,
  analyzer: Analyzer | null,
  athlete: Pose | null,
): string | null {
  if (!live || !live.width || !live.height) return null;
  const srcW = live.width;
  const srcH = live.height;
  let source: CanvasImageSource = live.image;
  let frameT: number | null = null;
  let fromRing = false;
  if (at != null && ring.length) {
    let best: { t: number; canvas: CanvasImageSource } | null = null;
    for (const frame of ring) if (!best || Math.abs(frame.t - at) < Math.abs(best.t - at)) best = frame;
    if (best && Math.abs(best.t - at) < 400) {
      source = best.canvas;
      frameT = best.t;
      fromRing = true;
    }
  }
  const scale = Math.min(1, 960 / Math.max(srcW, srcH));
  const w = Math.round(srcW * scale);
  const h = Math.round(srcH * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (!g) return null;
  try {
    g.drawImage(source, 0, 0, w, h);
  } catch {
    return null;
  }
  const painter: Painter = canvasPainter(g, { scale, ox: 0, oy: 0, w, h }, 1);
  if (athlete && !fromRing) drawSkeleton(painter, athlete, "good");
  try {
    analyzer?.draw?.(painter, frameT ?? Number.MAX_SAFE_INTEGER);
  } catch {
    // Annotations are optional.
  }
  try {
    return canvas.toDataURL("image/jpeg", 0.82);
  } catch {
    return null;
  }
}
