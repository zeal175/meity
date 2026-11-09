"use client";

/**
 * CameraView – camera preview with:
 *  1. Front / Rear camera toggle
 *  2. MediaPipe Pose real-time skeleton overlay
 *  3. Human-silhouette positioning guide
 *  4. Alignment status (GREEN / YELLOW / RED) + guidance messages
 *  5. Debug panel (pose status, landmark count, fps)
 *
 * KEY FIX over previous version:
 *  – Canvas pixel dimensions are set to the canvas's DISPLAY size (via
 *    getBoundingClientRect), NOT to the raw video resolution. This ensures
 *    landmark coordinates (normalised 0-1) map exactly onto visible pixels.
 *  – Live video uses pixel cover layout (layoutVideoCover); canvas
 *    coordinates are remapped to match the cropped video view.
 *  – Draw loop runs independently of poseReady so debug info always shows.
 *  – aliveRef never set false on effect cleanup so Strict-Mode double-mount
 *    doesn't kill the loop.
 */

import { useT } from "@/lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { attachStream, layoutVideoCover, openCamera, stopStream } from "@/lib/vision/frames";
import { FrameCorners } from "./Icons";
import type { PoseLandmark } from "../lib/situps";

// ─── MediaPipe landmark indices ───────────────────────────────────────────────
const LM = {
  NOSE: 0,
  L_EYE_INNER: 1,  L_EYE: 2,  L_EYE_OUTER: 3,
  R_EYE_INNER: 4,  R_EYE: 5,  R_EYE_OUTER: 6,
  L_EAR: 7,  R_EAR: 8,
  MOUTH_L: 9, MOUTH_R: 10,
  L_SHOULDER: 11, R_SHOULDER: 12,
  L_ELBOW: 13,    R_ELBOW: 14,
  L_WRIST: 15,    R_WRIST: 16,
  L_PINKY: 17,    R_PINKY: 18,
  L_INDEX: 19,    R_INDEX: 20,
  L_THUMB: 21,    R_THUMB: 22,
  L_HIP: 23,      R_HIP: 24,
  L_KNEE: 25,     R_KNEE: 26,
  L_ANKLE: 27,    R_ANKLE: 28,
  L_HEEL: 29,     R_HEEL: 30,
  L_FOOT: 31,     R_FOOT: 32,
} as const;

// Required skeleton connections
const CONNECTIONS: [number, number][] = [
  // Head
  [LM.NOSE, LM.L_SHOULDER], [LM.NOSE, LM.R_SHOULDER],
  // Shoulders
  [LM.L_SHOULDER, LM.R_SHOULDER],
  // Left arm
  [LM.L_SHOULDER, LM.L_ELBOW], [LM.L_ELBOW, LM.L_WRIST],
  // Right arm
  [LM.R_SHOULDER, LM.R_ELBOW], [LM.R_ELBOW, LM.R_WRIST],
  // Torso
  [LM.L_SHOULDER, LM.L_HIP], [LM.R_SHOULDER, LM.R_HIP],
  [LM.L_HIP, LM.R_HIP],
  // Left leg
  [LM.L_HIP, LM.L_KNEE], [LM.L_KNEE, LM.L_ANKLE],
  // Right leg
  [LM.R_HIP, LM.R_KNEE], [LM.R_KNEE, LM.R_ANKLE],
];

// Landmark dots to render (subset of key joints)
const DOT_INDICES = [
  LM.NOSE,
  LM.L_SHOULDER, LM.R_SHOULDER,
  LM.L_ELBOW,    LM.R_ELBOW,
  LM.L_WRIST,    LM.R_WRIST,
  LM.L_HIP,      LM.R_HIP,
  LM.L_KNEE,     LM.R_KNEE,
  LM.L_ANKLE,    LM.R_ANKLE,
  LM.L_HEEL,     LM.R_HEEL,
  LM.L_FOOT,     LM.R_FOOT,
];

type AlignStatus = "green" | "yellow" | "red";

const LANDMARK_NAMES = [
  "nose", "left eye inner", "left eye", "left eye outer", "right eye inner", "right eye",
  "right eye outer", "left ear", "right ear", "mouth left", "mouth right", "left shoulder",
  "right shoulder", "left elbow", "right elbow", "left wrist", "right wrist", "left pinky",
  "right pinky", "left index", "right index", "left thumb", "right thumb", "left hip",
  "right hip", "left knee", "right knee", "left ankle", "right ankle", "left heel",
  "right heel", "left foot", "right foot",
];

export interface PoseDebugState {
  movementState: string;
  validReps: number;
  invalidReps: number;
  lastEvent: string;
}

// ─── Alignment logic ─────────────────────────────────────────────────────────
function computeAlignment(lms: PoseLandmark[]): { status: AlignStatus; message: string } {
  const vis = (i: number) => lms[i]?.visibility ?? 0;
  const VT = 0.45;

  const keyJoints = [LM.L_SHOULDER, LM.R_SHOULDER, LM.L_HIP, LM.R_HIP];
  const visibleKey = keyJoints.filter((i) => vis(i) > VT).length;

  if (visibleKey < 2) return { status: "red", message: "Keep your full body visible" };

  const lSx = lms[LM.L_SHOULDER]?.x ?? 0.5;
  const rSx = lms[LM.R_SHOULDER]?.x ?? 0.5;
  const midX = (lSx + rSx) / 2;

  if (midX < 0.28) return { status: "yellow", message: "Move slightly right" };
  if (midX > 0.72) return { status: "yellow", message: "Move slightly left" };

  const noseY = lms[LM.NOSE]?.y ?? 0.5;
  if (noseY < 0.06) return { status: "yellow", message: "Move backward" };

  const lAnkVis = vis(LM.L_ANKLE) > VT;
  const rAnkVis = vis(LM.R_ANKLE) > VT;
  if (!lAnkVis && !rAnkVis) {
    return { status: "yellow", message: "Move back or tilt the camera to include your feet" };
  }

  const ankY = Math.max(lms[LM.L_ANKLE]?.y ?? 0, lms[LM.R_ANKLE]?.y ?? 0);
  if (ankY < 0.6) return { status: "yellow", message: "Aim the camera lower to include your feet" };

  const shoulderY = ((lms[LM.L_SHOULDER]?.y ?? 0) + (lms[LM.R_SHOULDER]?.y ?? 0)) / 2;
  const hipY = ((lms[LM.L_HIP]?.y ?? 0) + (lms[LM.R_HIP]?.y ?? 0)) / 2;
  if (hipY - shoulderY < 0.1) return { status: "yellow", message: "Stand straight" };

  const totalVis = DOT_INDICES.filter((i) => vis(i) > VT).length;
  if (totalVis < DOT_INDICES.length * 0.8)
    return { status: "yellow", message: "Position yourself in the center" };

  return { status: "green", message: "Alignment correct ✓" };
}

// ─── SVG silhouette ───────────────────────────────────────────────────────────
function SilhouetteGuide() {
  return (
    <svg
      aria-hidden="true"
      style={{
        position: "absolute", inset: 0,
        width: "100%", height: "100%",
        pointerEvents: "none", zIndex: 1,
      }}
      viewBox="0 0 100 75"
      preserveAspectRatio="xMidYMid meet"
    >
      <ellipse cx="50" cy="10" rx="4.5" ry="5.5" stroke="rgba(255,255,255,0.22)" strokeWidth="0.5" fill="none" strokeDasharray="2 1.5" />
      <rect x="44" y="16" width="12" height="20" rx="3" stroke="rgba(255,255,255,0.18)" strokeWidth="0.5" fill="none" strokeDasharray="2 1.5" />
      <path d="M44 18 Q38 25 37 32" stroke="rgba(255,255,255,0.18)" strokeWidth="0.5" fill="none" strokeDasharray="2 1.5" strokeLinecap="round" />
      <path d="M56 18 Q62 25 63 32" stroke="rgba(255,255,255,0.18)" strokeWidth="0.5" fill="none" strokeDasharray="2 1.5" strokeLinecap="round" />
      <path d="M48 36 Q46 52 45 66" stroke="rgba(255,255,255,0.18)" strokeWidth="0.5" fill="none" strokeDasharray="2 1.5" strokeLinecap="round" />
      <path d="M52 36 Q54 52 55 66" stroke="rgba(255,255,255,0.18)" strokeWidth="0.5" fill="none" strokeDasharray="2 1.5" strokeLinecap="round" />
    </svg>
  );
}

function IconFlipCamera() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M20 5h-3.2L15 3H9L7.2 5H4a1 1 0 00-1 1v13a1 1 0 001 1h16a1 1 0 001-1V6a1 1 0 00-1-1z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M12 9v7M9 13l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const STATUS_COLOR: Record<AlignStatus, string> = {
  green:  "#22c55e",
  yellow: "#f59e0b",
  red:    "#ef4444",
};
const STATUS_BG: Record<AlignStatus, string> = {
  green:  "rgba(34,197,94,0.18)",
  yellow: "rgba(245,158,11,0.18)",
  red:    "rgba(239,68,68,0.18)",
};

// ─── Props ────────────────────────────────────────────────────────────────────
export interface CameraViewProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  cameraState: "off" | "live" | "blocked";
  onCameraState: (state: "off" | "live" | "blocked") => void;
  onCameraError?: (message: string) => void;
  onPoseFrame?: (landmarks: PoseLandmark[] | null, timestampMs: number) => void;
  onPoseStatus?: (ready: boolean, status: string) => void;
  poseDebugState?: PoseDebugState;
  guideLineFraction?: number;
  allowCameraSwitch?: boolean;
}

// ─── Main component ───────────────────────────────────────────────────────────
export function CameraView({
  videoRef,
  cameraState,
  onCameraState,
  onCameraError,
  onPoseFrame,
  onPoseStatus,
  poseDebugState,
  guideLineFraction,
  allowCameraSwitch = true,
}: CameraViewProps) {
  const t = useT();
  const canvasRef   = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const poseFrameCallbackRef = useRef(onPoseFrame);
  const poseStatusCallbackRef = useRef(onPoseStatus);
  const cameraErrorCallbackRef = useRef(onCameraError);
  poseFrameCallbackRef.current = onPoseFrame;
  poseStatusCallbackRef.current = onPoseStatus;
  cameraErrorCallbackRef.current = onCameraError;
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraKey, setCameraKey] = useState(0);
  const streamRef = useRef<MediaStream | null>(null);
  const facingRef = useRef<"environment" | "user">("environment");
  facingRef.current = facingMode;
  const [alignment, setAlignment] = useState<{ status: AlignStatus; message: string }>({
    status: "yellow", message: "Enable camera to begin",
  });
  const alignmentRef = useRef(alignment);
  const [debugOpen, setDebugOpen] = useState(false);

  // Debug state
  const [debugInfo, setDebugInfo] = useState({
    poseStatus: "Loading MediaPipe…",
    landmarks: 0,
    visibleLandmarks: 0,
    fps: 0,
    inferenceMs: 0,
    frameCount: 0,
    resolution: "—",
    cameraFrameRate: 0,
    points: [] as PoseLandmark[],
  });

  // Internal refs (not state — avoid re-render churn)
  const poseRef       = useRef<{
    detectForVideo: (
      video: HTMLVideoElement,
      ts: number,
    ) => { landmarks: PoseLandmark[][] };
  } | null>(null);
  const poseStatusRef = useRef<string>("Loading MediaPipe…");
  const poseReadyStatusRef = useRef<string | null>(null);
  const rafRef        = useRef<number>(0);
  const runningRef    = useRef(false);
  const lastTsRef     = useRef(0);
  const lastVideoTimeRef = useRef(-1);
  const fpsCountRef   = useRef(0);
  const fpsTimerRef   = useRef(0);
  const inferenceErrorRef = useRef<string | null>(null);
  const updateAlignment = useCallback((next: { status: AlignStatus; message: string }) => {
    const previous = alignmentRef.current;
    if (previous.status === next.status && previous.message === next.message) return;
    alignmentRef.current = next;
    setAlignment(next);
  }, []);

  // Same live path as Recorder / CaptureScreen: native facing, px cover, remount on flip.
  useEffect(() => {
    if (cameraState !== "live") {
      stopStream(streamRef.current);
      streamRef.current = null;
      const video = videoRef.current;
      if (video) video.srcObject = null;
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    const handleEnded = () => {
      const message = "Camera stream ended. Re-enable the camera to continue.";
      cameraErrorCallbackRef.current?.(message);
      poseStatusCallbackRef.current?.(false, message);
      onCameraState("blocked");
    };
    (async () => {
      try {
        let stream = streamRef.current;
        if (!stream || stream.getVideoTracks()[0]?.readyState !== "live") {
          const opened = await openCamera({ facing: facingRef.current });
          if (cancelled) {
            stopStream(opened.stream);
            return;
          }
          stopStream(streamRef.current);
          streamRef.current = opened.stream;
          stream = opened.stream;
        }
        const parent = video.parentElement;
        await attachStream(video, stream, "cover", {
          boxW: parent?.clientWidth || undefined,
          boxH: parent?.clientHeight || undefined,
        });
        if (cancelled) return;
        layoutVideoCover(video, parent?.clientWidth ?? 0, parent?.clientHeight ?? 0);
        stream.getVideoTracks()[0]?.addEventListener("ended", handleEnded);
      } catch (cameraError) {
        if (cancelled) return;
        onCameraState("blocked");
        const message =
          cameraError instanceof Error
            ? cameraError.name === "NotAllowedError" || cameraError.name === "SecurityError"
              ? "Camera access denied. Allow the camera for AthleteVision, then tap Start camera."
              : `Camera failed: ${cameraError.message}`
            : "Camera access denied. Allow the camera for AthleteVision, then tap Start camera.";
        cameraErrorCallbackRef.current?.(message);
        poseStatusCallbackRef.current?.(false, message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cameraState, cameraKey, videoRef, onCameraState]);

  // ── Load MediaPipe once ────────────────────────────────────────────────────
  useEffect(() => {
    // Guard: don't load twice (React Strict Mode double-invoke)
    if (poseRef.current) return;

    let mounted = true;

    async function load() {
      try {
        poseStatusRef.current = "Importing @mediapipe/tasks-vision…";
        poseStatusCallbackRef.current?.(false, poseStatusRef.current);

        const { PoseLandmarker, FilesetResolver } =
          await import("@mediapipe/tasks-vision");

        if (!mounted) return;
        poseStatusRef.current = "Fetching WASM fileset…";
        poseStatusCallbackRef.current?.(false, poseStatusRef.current);

        // Bundle path so the height preview works offline in the Capacitor shell.
        const vision = await FilesetResolver.forVisionTasks("/mediapipe");

        if (!mounted) return;
        poseStatusRef.current = "Loading pose model…";
        poseStatusCallbackRef.current?.(false, poseStatusRef.current);

        const options = {
          baseOptions: {
            modelAssetPath: "/mediapipe/pose_landmarker_lite.task",
          },
          runningMode: "VIDEO",
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        } as const;
        let landmarker;
        let delegateStatus = "CPU";
        try {
          landmarker = await PoseLandmarker.createFromOptions(vision, {
            ...options,
            baseOptions: { ...options.baseOptions, delegate: "CPU" },
          });
        } catch (cpuError) {
          if (!mounted) return;
          delegateStatus = "GPU fallback";
          poseStatusRef.current = `CPU unavailable; retrying on GPU: ${cpuError instanceof Error ? cpuError.message : String(cpuError)}`;
          poseStatusCallbackRef.current?.(false, poseStatusRef.current);
          try {
            landmarker = await PoseLandmarker.createFromOptions(vision, {
              ...options,
              baseOptions: { ...options.baseOptions, delegate: "GPU" },
            });
          } catch (gpuError) {
            throw new Error(
              `CPU initialization failed (${cpuError instanceof Error ? cpuError.message : String(cpuError)}); GPU fallback failed (${gpuError instanceof Error ? gpuError.message : String(gpuError)})`,
            );
          }
        }

        if (!mounted) return;
        poseRef.current = landmarker as typeof poseRef.current;
        poseStatusRef.current = `✅ Pose ready · ${delegateStatus}`;
        poseReadyStatusRef.current = poseStatusRef.current;
        setDebugInfo((d) => ({ ...d, poseStatus: poseStatusRef.current }));
        poseStatusCallbackRef.current?.(true, poseStatusRef.current);
      } catch (err) {
        if (!mounted) return;
        const msg = `❌ MediaPipe error: ${err instanceof Error ? err.message : String(err)}`;
        poseStatusRef.current = msg;
        setDebugInfo((d) => ({ ...d, poseStatus: msg }));
        poseStatusCallbackRef.current?.(false, msg);
      }
    }

    load();
    return () => { mounted = false; };
  }, []);

  // ── Main draw loop ─────────────────────────────────────────────────────────
  const drawLoop = useCallback(() => {
    if (!runningRef.current) return;

    const video     = videoRef.current;
    const canvas    = canvasRef.current;
    const container = containerRef.current;

    if (!video || !canvas || !container) {
      poseFrameCallbackRef.current?.(null, performance.now());
      rafRef.current = requestAnimationFrame(drawLoop);
      return;
    }

    if (video.readyState < 2 || video.paused) {
      poseFrameCallbackRef.current?.(null, performance.now());
      rafRef.current = requestAnimationFrame(drawLoop);
      return;
    }

    if (video.currentTime <= lastVideoTimeRef.current) {
      rafRef.current = requestAnimationFrame(drawLoop);
      return;
    }
    lastVideoTimeRef.current = video.currentTime;

    // ── Step 1: size canvas to its CSS display dimensions ──
    // This is the critical fix: canvas pixel space = displayed pixel space.
    const rect = canvas.getBoundingClientRect();
    const dw = Math.round(rect.width);
    const dh = Math.round(rect.height);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    if (dw === 0 || dh === 0) {
      rafRef.current = requestAnimationFrame(drawLoop);
      return;
    }
    if (
      canvas.width !== Math.round(dw * pixelRatio) ||
      canvas.height !== Math.round(dh * pixelRatio)
    ) {
      canvas.width = Math.round(dw * pixelRatio);
      canvas.height = Math.round(dh * pixelRatio);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) { rafRef.current = requestAnimationFrame(drawLoop); return; }

    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, dw, dh);

    // ── Step 2: run pose detection ──
    const now = performance.now();
    // MediaPipe requires strictly increasing timestamps
    if (now <= lastTsRef.current) {
      rafRef.current = requestAnimationFrame(drawLoop);
      return;
    }
    lastTsRef.current = now;

    const pose = poseRef.current;
    let detectedCount = 0;
    let visibleLandmarkCount = 0;
    let inferenceMs = 0;
    let detectedLandmarks: PoseLandmark[] | null = null;

    if (pose) {
      try {
        const inferenceStartedAt = performance.now();
        const result = pose.detectForVideo(video, now);
        inferenceMs = performance.now() - inferenceStartedAt;
        if (inferenceErrorRef.current && poseReadyStatusRef.current) {
          poseStatusRef.current = poseReadyStatusRef.current;
          poseStatusCallbackRef.current?.(true, poseStatusRef.current);
        }
        inferenceErrorRef.current = null;
        if (result?.landmarks?.length > 0) {
          const lms = result.landmarks[0] as PoseLandmark[];
          detectedLandmarks = lms;
          detectedCount = lms.filter((l) => (l.visibility ?? 0) > 0.1).length;
          visibleLandmarkCount = lms.filter((l) => (l.visibility ?? 0) >= 0.5).length;

          // ── Step 3: map normalised coordinates → canvas display pixels ──
          // For object-fit:cover the video may be cropped. We correct for that.
          const videoWidth = video.videoWidth;
          const videoHeight = video.videoHeight;
          const vAspect = videoWidth / videoHeight;
          const cAspect = dw / dh;

          let scaleX = 1, scaleY = 1, offsetX = 0, offsetY = 0;
          if (vAspect > cAspect) {
            // Video wider than container → cropped left/right
            scaleY  = dh / videoHeight;
            scaleX  = scaleY;
            offsetX = (dw - videoWidth * scaleX) / 2;
            offsetY = 0;
          } else {
            // Video taller than container → cropped top/bottom
            scaleX  = dw / videoWidth;
            scaleY  = scaleX;
            offsetX = 0;
            offsetY = (dh - videoHeight * scaleY) / 2;
          }

          // Front camera: mirror x
          const mirror = facingMode === "user";

          function lx(nx: number) {
            const raw = mirror ? 1 - nx : nx;
            return raw * videoWidth * scaleX + offsetX;
          }
          function ly(ny: number) {
            return ny * videoHeight * scaleY + offsetY;
          }

          drawSkeleton(ctx, lms, lx, ly, dw);
          updateAlignment(computeAlignment(lms));
        } else {
          updateAlignment({ status: "red", message: "No person detected" });
        }
      } catch (err) {
        const message = `Pose detection failed: ${err instanceof Error ? err.message : String(err)}`;
        poseStatusRef.current = message;
        if (inferenceErrorRef.current !== message) {
          inferenceErrorRef.current = message;
          poseStatusCallbackRef.current?.(false, message);
        }
        updateAlignment({ status: "red", message: "Pose inference failed" });
      }
    }
    poseFrameCallbackRef.current?.(detectedLandmarks, now);

    // ── FPS counter ──
    fpsCountRef.current += 1;
    const elapsed = now - fpsTimerRef.current;
    if (elapsed >= 1000) {
      const fps = Math.round((fpsCountRef.current * 1000) / elapsed);
      fpsCountRef.current = 0;
      fpsTimerRef.current = now;
      setDebugInfo({
        poseStatus: poseStatusRef.current,
        landmarks:  detectedCount,
        visibleLandmarks: visibleLandmarkCount,
        fps,
        inferenceMs: Math.round(inferenceMs * 10) / 10,
        frameCount: Math.round(now / 1000),
        resolution: `${video.videoWidth}×${video.videoHeight}`,
        cameraFrameRate: Math.round(
          (video.srcObject instanceof MediaStream
            ? video.srcObject.getVideoTracks()[0]?.getSettings().frameRate
            : 0) ?? 0,
        ),
        points: detectedLandmarks ? [...detectedLandmarks] : [],
      });
    }

    rafRef.current = requestAnimationFrame(drawLoop);
  }, [videoRef, facingMode, updateAlignment]);

  // ── Start/stop loop when camera goes live ──────────────────────────────────
  useEffect(() => {
    if (cameraState === "live") {
      runningRef.current = true;
      lastVideoTimeRef.current = -1;
      fpsTimerRef.current = performance.now();
      fpsCountRef.current = 0;
      rafRef.current = requestAnimationFrame(drawLoop);
    } else {
      runningRef.current = false;
      cancelAnimationFrame(rafRef.current);
      // Clear canvas
      const canvas = canvasRef.current;
      lastVideoTimeRef.current = -1;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
      updateAlignment({ status: "yellow", message: "Enable camera to begin" });
    }
    return () => {
      runningRef.current = false;
      cancelAnimationFrame(rafRef.current);
    };
  }, [cameraState, drawLoop, updateAlignment]);

  // ── Camera switch ──────────────────────────────────────────────────────────
  async function switchCamera() {
    const next: "environment" | "user" =
      facingMode === "environment" ? "user" : "environment";
    try {
      const opened = await openCamera({ facing: next });
      stopStream(streamRef.current);
      streamRef.current = opened.stream;
      facingRef.current = next;
      setFacingMode(next);
      setCameraKey((key) => key + 1);
      onCameraState("live");
    } catch (cameraError) {
      onCameraState("blocked");
      cameraErrorCallbackRef.current?.(
        cameraError instanceof Error
          ? `Camera switch failed: ${cameraError.message}`
          : "Camera switch failed. Check browser permission and device availability.",
      );
    }
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        background: "var(--frame)",
        borderRadius: 18,
        aspectRatio: "4 / 3",
        overflow: "hidden",
        display: "grid",
        placeItems: "center",
        marginTop: 24,
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          overflow: "hidden",
          transform: facingMode === "user" ? "scaleX(-1)" : undefined,
        }}
      >
        <video
          key={cameraKey}
          ref={videoRef as React.RefObject<HTMLVideoElement>}
          playsInline
          muted
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            transform: "none",
          }}
        />
      </div>

      {/* Skeleton canvas – same display size as container, z above video */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{
          position: "absolute", inset: 0,
          width: "100%", height: "100%",
          pointerEvents: "none",
          zIndex: 2,
        }}
      />

      {guideLineFraction != null ? (
        <div
          aria-hidden="true"
          style={{
            position: "absolute",
            top: `${guideLineFraction * 100}%`,
            left: 0,
            right: 0,
            borderTop: "2px dashed #00e676",
            pointerEvents: "none",
            zIndex: 3,
          }}
        >
          <span
            style={{
              position: "absolute",
              left: 8,
              top: 4,
              padding: "2px 6px",
              borderRadius: 4,
              background: "rgba(0, 0, 0, 0.75)",
              color: "#00e676",
              fontSize: 12,
            }}
          >
            {t("Feet baseline")}
          </span>
        </div>
      ) : null}

      {/* Faint silhouette guide */}
      <SilhouetteGuide />

      {/* Frame corners decoration */}
      <FrameCorners />

      {/* Offline placeholder text */}
      {cameraState !== "live" && (
        <p
          style={{
            position: "relative", zIndex: 3,
            maxWidth: "32ch", textAlign: "center",
            padding: 24, lineHeight: 1.5,
            color: "rgba(230,244,230,0.8)",
            fontSize: 14,
          }}
        >
          {cameraState === "blocked"
            ? "Camera access denied. You can still enter results manually."
            : "The preview stays on this device. Nothing is uploaded."}
        </p>
      )}

      {/* Debug panel – top-left, always visible when camera is live */}
      {allowCameraSwitch && cameraState === "live" && (
        <div
          style={{
            position: "absolute", top: 8, left: 8, zIndex: 6,
            background: "rgba(0,0,0,0.65)",
            borderRadius: 8, padding: "5px 8px",
            fontSize: 10, lineHeight: 1.6,
            color: "#a3e635", fontFamily: "monospace",
            pointerEvents: "none",
            backdropFilter: "blur(4px)",
          }}
        >
          <div>{debugInfo.poseStatus}</div>
          <div>Landmarks: {debugInfo.visibleLandmarks}/33 · {debugInfo.fps} FPS</div>
          <div>{debugInfo.resolution} · {debugInfo.inferenceMs} ms inference</div>
        </div>
      )}

      {cameraState === "live" && process.env.NODE_ENV !== "production" ? (
        <>
          <button
            type="button"
            aria-expanded={debugOpen}
            onClick={() => setDebugOpen((open) => !open)}
            style={{
              position: "absolute", top: 52, left: 8, zIndex: 7,
              border: "1px solid rgba(255,255,255,0.3)",
              borderRadius: 8, padding: "4px 8px",
              background: "rgba(0,0,0,0.7)", color: "#fff",
              fontSize: 10, fontFamily: "monospace",
            }}
          >
            {debugOpen ? "Hide pose debug" : "Pose debug"}
          </button>
          {debugOpen ? (
            <div
              role="region"
              aria-label="Developer pose debug"
              style={{
                position: "absolute", top: 84, left: 8, zIndex: 7,
                width: "min(360px, calc(100% - 16px))", maxHeight: "55%",
                overflow: "auto", padding: 10, borderRadius: 8,
                background: "rgba(0,0,0,0.85)", color: "#e6f4e6",
                fontSize: 10, lineHeight: 1.5, fontFamily: "monospace",
              }}
            >
              <div>Model: {debugInfo.poseStatus}</div>
              <div>Frame: {debugInfo.frameCount}s · {debugInfo.fps} FPS · {debugInfo.inferenceMs} ms inference</div>
              <div>Video: {debugInfo.resolution} · camera {debugInfo.cameraFrameRate} FPS</div>
              <div>Visible landmarks (visibility ≥ 0.5): {debugInfo.visibleLandmarks}/33 · detected: {debugInfo.landmarks}/33</div>
              {poseDebugState ? (
                <>
                  <div>Movement state: {poseDebugState.movementState}</div>
                  <div>Valid reps: {poseDebugState.validReps} · Invalid reps: {poseDebugState.invalidReps}</div>
                  <div>Last event: {poseDebugState.lastEvent}</div>
                </>
              ) : null}
              <div>Joint angles (image plane): elbow {formatAngle(jointAngle(debugInfo.points, 11, 13, 15))}° · hip {formatAngle(jointAngle(debugInfo.points, 11, 23, 25))}° · knee {formatAngle(jointAngle(debugInfo.points, 23, 25, 27))}°</div>
              <div style={{ marginTop: 6, fontWeight: 700 }}>MediaPipe normalized landmarks (x, y, z, visibility)</div>
              {LANDMARK_NAMES.map((name, index) => {
                const point = debugInfo.points[index];
                return (
                  <div key={name}>
                    {index} {name}:{" "}
                    {point
                      ? `${point.x.toFixed(3)}, ${point.y.toFixed(3)}, ${point.z.toFixed(3)}, ${(point.visibility ?? 0).toFixed(2)}`
                      : "missing"}
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}

      {/* Alignment indicator */}
      {cameraState === "live" && (
        <div
          aria-live="polite"
          style={{
            position: "absolute", bottom: 10, left: "50%",
            transform: "translateX(-50%)",
            zIndex: 5,
            display: "flex", alignItems: "center", gap: 6,
            background: STATUS_BG[alignment.status],
            border: `1px solid ${STATUS_COLOR[alignment.status]}`,
            borderRadius: 999,
            padding: "4px 12px",
            backdropFilter: "blur(6px)",
            whiteSpace: "nowrap",
            maxWidth: "90%",
          }}
        >
          <span
            style={{
              width: 8, height: 8, borderRadius: "50%",
              background: STATUS_COLOR[alignment.status],
              flexShrink: 0,
              boxShadow: `0 0 6px ${STATUS_COLOR[alignment.status]}`,
            }}
          />
          <span style={{ fontSize: 11, fontWeight: 600, color: STATUS_COLOR[alignment.status] }}>
            {alignment.message}
          </span>
        </div>
      )}

      {/* Camera switch button */}
      {cameraState === "live" && (
        <button
          type="button"
          aria-label={`Switch to ${facingMode === "environment" ? "front" : "rear"} camera`}
          onClick={switchCamera}
          style={{
            position: "absolute", top: 8, right: 8, zIndex: 6,
            width: 36, height: 36, borderRadius: "50%",
            border: "1px solid rgba(255,255,255,0.3)",
            background: "rgba(0,0,0,0.5)",
            color: "#fff",
            display: "flex", alignItems: "center", justifyContent: "center",
            backdropFilter: "blur(6px)",
            cursor: "pointer",
          }}
        >
          <IconFlipCamera />
        </button>
      )}
    </div>
  );
}

// ─── Skeleton drawing ─────────────────────────────────────────────────────────
function drawSkeleton(
  ctx: CanvasRenderingContext2D,
  landmarks: PoseLandmark[],
  lx: (nx: number) => number,
  ly: (ny: number) => number,
  canvasW: number,
) {
  const VIS = 0.35;
  const lineW = Math.max(2.5, canvasW * 0.007);
  const dotR  = Math.max(5,   canvasW * 0.014);

  // Draw connections first (under dots)
  ctx.lineWidth = lineW;
  ctx.lineCap   = "round";
  ctx.lineJoin  = "round";

  for (const [a, b] of CONNECTIONS) {
    const la = landmarks[a];
    const lb = landmarks[b];
    if (!la || !lb) continue;
    const visA = la.visibility ?? 0;
    const visB = lb.visibility ?? 0;
    if (visA < VIS || visB < VIS) continue;

    const alpha = Math.min(visA, visB);
    ctx.beginPath();
    ctx.strokeStyle = `rgba(34,197,94,${(alpha * 0.9).toFixed(2)})`;
    ctx.shadowColor  = "rgba(34,197,94,0.6)";
    ctx.shadowBlur   = 6;
    ctx.moveTo(lx(la.x), ly(la.y));
    ctx.lineTo(lx(lb.x), ly(lb.y));
    ctx.stroke();
  }

  // Draw landmark dots on top
  ctx.shadowBlur = 0;
  for (const idx of DOT_INDICES) {
    const lm = landmarks[idx];
    if (!lm) continue;
    const vis = lm.visibility ?? 0;
    if (![lm.x, lm.y].every(Number.isFinite)) continue;

    ctx.beginPath();
    ctx.arc(lx(lm.x), ly(lm.y), dotR, 0, Math.PI * 2);
    if (vis >= 0.5) {
      ctx.fillStyle = `rgba(74,222,128,${(vis * 0.95).toFixed(2)})`;
      ctx.fill();
    } else {
      ctx.strokeStyle = vis >= VIS ? "#fbbf24" : "#f87171";
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Dark outline for contrast
    ctx.beginPath();
    ctx.arc(lx(lm.x), ly(lm.y), dotR, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(0,10,0,0.55)";
    ctx.lineWidth   = 1.5;
    ctx.stroke();
  }
}

function jointAngle(
  landmarks: PoseLandmark[],
  first: number,
  vertex: number,
  last: number,
): number | null {
  const a = landmarks[first];
  const b = landmarks[vertex];
  const c = landmarks[last];
  if (!a || !b || !c) return null;
  const ax = a.x - b.x;
  const ay = a.y - b.y;
  const cx = c.x - b.x;
  const cy = c.y - b.y;
  const denominator = Math.hypot(ax, ay) * Math.hypot(cx, cy);
  if (!denominator) return null;
  const cosine = Math.max(-1, Math.min(1, (ax * cx + ay * cy) / denominator));
  return (Math.acos(cosine) * 180) / Math.PI;
}

function formatAngle(value: number | null): string {
  return value == null ? "n/a" : value.toFixed(1);
}
