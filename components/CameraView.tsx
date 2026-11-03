"use client";

/**
 * CameraView – drop-in replacement for the bare <video> + <FrameCorners> block
 * in the assessment capture step.
 *
 * Adds:
 *  1. Front / Rear camera toggle button
 *  2. MediaPipe Pose real-time skeleton overlay (canvas drawn on top of video)
 *  3. Human-silhouette positioning guide
 *  4. Alignment status indicator (GREEN / YELLOW / RED) + guidance messages
 *
 * Rules:
 *  – Does NOT modify any other component or page.
 *  – Preserves the existing videoRef contract: the parent still owns the <video>
 *    element ref so it can stop/start the stream exactly as before.
 *  – The parent passes `cameraState` ("off"|"live"|"blocked") and
 *    `onStreamReady` so it can remain in control of the stream lifecycle.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { FrameCorners } from "./Icons";

// ─── MediaPipe landmark indices ───────────────────────────────────────────────
const LM = {
  NOSE: 0,
  L_SHOULDER: 11, R_SHOULDER: 12,
  L_ELBOW: 13,    R_ELBOW: 14,
  L_WRIST: 15,    R_WRIST: 16,
  L_HIP: 23,      R_HIP: 24,
  L_KNEE: 25,     R_KNEE: 26,
  L_ANKLE: 27,    R_ANKLE: 28,
} as const;

// Skeleton connections to draw
const CONNECTIONS: [number, number][] = [
  [LM.NOSE, LM.L_SHOULDER], [LM.NOSE, LM.R_SHOULDER],
  [LM.L_SHOULDER, LM.R_SHOULDER],
  [LM.L_SHOULDER, LM.L_ELBOW], [LM.L_ELBOW, LM.L_WRIST],
  [LM.R_SHOULDER, LM.R_ELBOW], [LM.R_ELBOW, LM.R_WRIST],
  [LM.L_SHOULDER, LM.L_HIP],  [LM.R_SHOULDER, LM.R_HIP],
  [LM.L_HIP, LM.R_HIP],
  [LM.L_HIP, LM.L_KNEE], [LM.L_KNEE, LM.L_ANKLE],
  [LM.R_HIP, LM.R_KNEE], [LM.R_KNEE, LM.R_ANKLE],
];

type AlignStatus = "green" | "yellow" | "red";

interface PoseLandmark {
  x: number; y: number; z: number; visibility?: number;
}

// ─── Helper: compute alignment from landmarks ────────────────────────────────
function computeAlignment(
  landmarks: PoseLandmark[],
  canvasW: number,
  canvasH: number,
): { status: AlignStatus; message: string } {
  const VIS_THRESHOLD = 0.5;
  const requiredIndices = [
    LM.NOSE, LM.L_SHOULDER, LM.R_SHOULDER,
    LM.L_HIP, LM.R_HIP, LM.L_KNEE, LM.R_KNEE,
    LM.L_ANKLE, LM.R_ANKLE,
  ];

  const visible = requiredIndices.filter(
    (i) => (landmarks[i]?.visibility ?? 0) > VIS_THRESHOLD,
  );

  if (visible.length < 5) {
    return { status: "red", message: "Keep your full body visible" };
  }

  const nose = landmarks[LM.NOSE];
  const lShoulder = landmarks[LM.L_SHOULDER];
  const rShoulder = landmarks[LM.R_SHOULDER];
  const lAnkle = landmarks[LM.L_ANKLE];
  const rAnkle = landmarks[LM.R_ANKLE];

  // Pixel coords
  const nosePx    = { x: nose.x * canvasW,    y: nose.y * canvasH };
  const lAnklePx  = { x: lAnkle?.x * canvasW, y: lAnkle?.y * canvasH };
  const rAnklePx  = { x: rAnkle?.x * canvasW, y: rAnkle?.y * canvasH };
  const shoulderMidX = ((lShoulder?.x ?? 0.5) + (rShoulder?.x ?? 0.5)) / 2;

  // Centre check: shoulder midpoint should be in middle third of frame
  const centreZone = { left: 0.3, right: 0.7 };
  if (shoulderMidX < centreZone.left)
    return { status: "yellow", message: "Move slightly right" };
  if (shoulderMidX > centreZone.right)
    return { status: "yellow", message: "Move slightly left" };

  // Head too high (too close)
  if (nosePx.y < canvasH * 0.05)
    return { status: "yellow", message: "Move backward" };

  // Ankles not visible or too low (too far / cut off)
  const ankleVis =
    (lAnkle?.visibility ?? 0) > VIS_THRESHOLD ||
    (rAnkle?.visibility ?? 0) > VIS_THRESHOLD;
  if (!ankleVis) return { status: "yellow", message: "Move closer" };

  // Ankles near bottom edge → good
  const ankleY = Math.max(lAnklePx?.y ?? 0, rAnklePx?.y ?? 0);
  if (ankleY < canvasH * 0.6)
    return { status: "yellow", message: "Move closer" };

  // Body not upright (shoulder/hip vertical ratio off)
  const lHip  = landmarks[LM.L_HIP];
  const rHip  = landmarks[LM.R_HIP];
  if (lHip && rHip && lShoulder && rShoulder) {
    const shoulderY = ((lShoulder.y + rShoulder.y) / 2) * canvasH;
    const hipY      = ((lHip.y    + rHip.y)    / 2) * canvasH;
    if (hipY - shoulderY < canvasH * 0.1)
      return { status: "yellow", message: "Stand straight" };
  }

  if (visible.length < requiredIndices.length)
    return { status: "yellow", message: "Position yourself in the center" };

  return { status: "green", message: "Alignment correct" };
}

// ─── Silhouette SVG guide ────────────────────────────────────────────────────
function SilhouetteGuide() {
  return (
    <svg
      aria-hidden="true"
      style={{
        position: "absolute", inset: 0, width: "100%", height: "100%",
        pointerEvents: "none", zIndex: 1,
      }}
      viewBox="0 0 100 75"
      preserveAspectRatio="xMidYMid meet"
    >
      {/* Head */}
      <ellipse cx="50" cy="11" rx="5" ry="6" stroke="rgba(255,255,255,0.25)" strokeWidth="0.6" fill="none" strokeDasharray="2 1.5" />
      {/* Torso */}
      <rect x="43" y="17" width="14" height="22" rx="3" stroke="rgba(255,255,255,0.20)" strokeWidth="0.6" fill="none" strokeDasharray="2 1.5" />
      {/* Left arm */}
      <path d="M43 19 Q37 26 36 33" stroke="rgba(255,255,255,0.20)" strokeWidth="0.6" fill="none" strokeDasharray="2 1.5" strokeLinecap="round" />
      {/* Right arm */}
      <path d="M57 19 Q63 26 64 33" stroke="rgba(255,255,255,0.20)" strokeWidth="0.6" fill="none" strokeDasharray="2 1.5" strokeLinecap="round" />
      {/* Left leg */}
      <path d="M47 39 Q45 52 44 65" stroke="rgba(255,255,255,0.20)" strokeWidth="0.6" fill="none" strokeDasharray="2 1.5" strokeLinecap="round" />
      {/* Right leg */}
      <path d="M53 39 Q55 52 56 65" stroke="rgba(255,255,255,0.20)" strokeWidth="0.6" fill="none" strokeDasharray="2 1.5" strokeLinecap="round" />
    </svg>
  );
}

// ─── Camera-flip icon ─────────────────────────────────────────────────────────
function IconFlipCamera() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M20 7h-3.5l-1.5-2h-6L7.5 7H4a1 1 0 00-1 1v11a1 1 0 001 1h16a1 1 0 001-1V8a1 1 0 00-1-1z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M12 10v6M9.5 13.5L12 16l2.5-2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ─── Status colours ───────────────────────────────────────────────────────────
const STATUS_COLOUR: Record<AlignStatus, string> = {
  green:  "#22c55e",
  yellow: "#f59e0b",
  red:    "#ef4444",
};
const STATUS_BG: Record<AlignStatus, string> = {
  green:  "rgba(34,197,94,0.15)",
  yellow: "rgba(245,158,11,0.15)",
  red:    "rgba(239,68,68,0.15)",
};

// ─── Main component ───────────────────────────────────────────────────────────
export interface CameraViewHandle {
  videoElement: HTMLVideoElement | null;
}

export interface CameraViewProps {
  /** Passed from parent – same ref the parent uses to start/stop stream */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  cameraState: "off" | "live" | "blocked";
  onCameraState: (state: "off" | "live" | "blocked") => void;
}

export function CameraView({ videoRef, cameraState, onCameraState }: CameraViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [poseReady, setPoseReady] = useState(false);
  const [alignment, setAlignment] = useState<{ status: AlignStatus; message: string }>({
    status: "yellow", message: "Position yourself in the center",
  });
  const poseRef = useRef<{
    detectForVideo: (video: HTMLVideoElement, ts: number) => { landmarks: PoseLandmark[][] };
  } | null>(null);
  const rafRef   = useRef<number>(0);
  const aliveRef = useRef(true);

  // ── Load MediaPipe PoseLandmarker lazily ──────────────────────────────────
  useEffect(() => {
    aliveRef.current = true;
    let cancelled = false;

    async function loadMediaPipe() {
      try {
        const { PoseLandmarker, FilesetResolver } =
          await import("@mediapipe/tasks-vision");

        const vision = await FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm",
        );
        const landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });

        if (!cancelled) {
          poseRef.current = landmarker as typeof poseRef.current;
          setPoseReady(true);
        }
      } catch {
        // MediaPipe failed (e.g. no network). Skeleton overlay simply won't show.
      }
    }

    loadMediaPipe();
    return () => { cancelled = true; aliveRef.current = false; };
  }, []);

  // ── Draw loop: run pose on each animation frame ───────────────────────────
  const drawLoop = useCallback(() => {
    if (!aliveRef.current) return;
    const video  = videoRef.current;
    const canvas = canvasRef.current;
    const pose   = poseRef.current;

    if (!video || !canvas || video.readyState < 2) {
      rafRef.current = requestAnimationFrame(drawLoop);
      return;
    }

    const { videoWidth: vw, videoHeight: vh } = video;
    if (vw === 0 || vh === 0) {
      rafRef.current = requestAnimationFrame(drawLoop);
      return;
    }

    // Match canvas to video dimensions
    if (canvas.width !== vw || canvas.height !== vh) {
      canvas.width  = vw;
      canvas.height = vh;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) { rafRef.current = requestAnimationFrame(drawLoop); return; }

    ctx.clearRect(0, 0, vw, vh);

    if (pose) {
      try {
        const result = pose.detectForVideo(video, performance.now());
        if (result.landmarks?.length > 0) {
          const lms = result.landmarks[0] as PoseLandmark[];
          drawSkeleton(ctx, lms, vw, vh);
          setAlignment(computeAlignment(lms, vw, vh));
        } else {
          setAlignment({ status: "red", message: "Keep your full body visible" });
        }
      } catch {
        // Silently skip a bad frame
      }
    }

    rafRef.current = requestAnimationFrame(drawLoop);
  }, [videoRef]);

  // Start/stop the draw loop based on camera state
  useEffect(() => {
    if (cameraState === "live" && poseReady) {
      rafRef.current = requestAnimationFrame(drawLoop);
    } else {
      cancelAnimationFrame(rafRef.current);
    }
    return () => cancelAnimationFrame(rafRef.current);
  }, [cameraState, poseReady, drawLoop]);

  // ── Camera switch ─────────────────────────────────────────────────────────
  async function switchCamera() {
    const next: "environment" | "user" =
      facingMode === "environment" ? "user" : "environment";
    setFacingMode(next);

    // Stop current stream
    const video = videoRef.current;
    if (video?.srcObject instanceof MediaStream) {
      video.srcObject.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: next },
        audio: false,
      });
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      onCameraState("live");
    } catch {
      onCameraState("blocked");
    }
  }

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <div
      style={{
        position: "relative",
        background: "var(--frame)",
        borderRadius: 18,
        aspectRatio: "4 / 3",
        overflow: "hidden",
        display: "grid",
        placeItems: "center",
      }}
    >
      {/* Live video */}
      <video
        ref={videoRef as React.RefObject<HTMLVideoElement>}
        playsInline
        muted
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }}
      />

      {/* Pose skeleton canvas */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        style={{
          position: "absolute", inset: 0, width: "100%", height: "100%",
          objectFit: "cover", pointerEvents: "none", zIndex: 2,
        }}
      />

      {/* Silhouette positioning guide */}
      <SilhouetteGuide />

      {/* Frame corner decorations */}
      <FrameCorners />

      {/* Placeholder when camera is off */}
      {cameraState !== "live" && (
        <p
          style={{
            position: "relative", zIndex: 3,
            maxWidth: "36ch", textAlign: "center",
            padding: 24, lineHeight: 1.5,
            color: "rgba(244,241,235,0.86)",
          }}
        >
          {cameraState === "blocked"
            ? "Camera unavailable. You can still finish the flow. This build does not read the frames."
            : "The preview stays on this device. Nothing is uploaded."}
        </p>
      )}

      {/* ── Alignment indicator (shown only when live) ── */}
      {cameraState === "live" && (
        <div
          aria-live="polite"
          style={{
            position: "absolute", bottom: 10, left: "50%",
            transform: "translateX(-50%)",
            zIndex: 4,
            display: "flex", alignItems: "center", gap: 6,
            background: STATUS_BG[alignment.status],
            border: `1px solid ${STATUS_COLOUR[alignment.status]}`,
            borderRadius: 999,
            padding: "4px 12px",
            backdropFilter: "blur(6px)",
            whiteSpace: "nowrap",
          }}
        >
          <span
            style={{
              width: 8, height: 8, borderRadius: "50%",
              background: STATUS_COLOUR[alignment.status],
              flexShrink: 0,
              boxShadow: `0 0 6px ${STATUS_COLOUR[alignment.status]}`,
            }}
          />
          <span style={{ fontSize: 12, fontWeight: 500, color: STATUS_COLOUR[alignment.status] }}>
            {alignment.message}
          </span>
        </div>
      )}

      {/* ── Camera switch button ── */}
      {cameraState === "live" && (
        <button
          type="button"
          aria-label={`Switch to ${facingMode === "environment" ? "front" : "rear"} camera`}
          onClick={switchCamera}
          style={{
            position: "absolute", top: 10, right: 10,
            zIndex: 5,
            width: 36, height: 36,
            borderRadius: "50%",
            border: "1px solid rgba(255,255,255,0.25)",
            background: "rgba(0,0,0,0.45)",
            color: "#fff",
            display: "flex", alignItems: "center", justifyContent: "center",
            backdropFilter: "blur(6px)",
            cursor: "pointer",
            transition: "background 0.15s",
          }}
        >
          <IconFlipCamera />
        </button>
      )}
    </div>
  );
}

// ─── Skeleton drawing helper ──────────────────────────────────────────────────
function drawSkeleton(
  ctx: CanvasRenderingContext2D,
  landmarks: PoseLandmark[],
  w: number,
  h: number,
) {
  const VIS = 0.4;

  // Draw connections
  ctx.lineWidth = Math.max(2, w * 0.006);
  ctx.lineCap   = "round";

  for (const [a, b] of CONNECTIONS) {
    const la = landmarks[a];
    const lb = landmarks[b];
    if (!la || !lb) continue;
    if ((la.visibility ?? 1) < VIS || (lb.visibility ?? 1) < VIS) continue;
    ctx.beginPath();
    ctx.strokeStyle = "rgba(34,197,94,0.85)";
    ctx.moveTo(la.x * w, la.y * h);
    ctx.lineTo(lb.x * w, lb.y * h);
    ctx.stroke();
  }

  // Draw landmark dots
  const dotR = Math.max(4, w * 0.012);
  for (const [, idx] of Object.entries(LM)) {
    const lm = landmarks[idx as number];
    if (!lm || (lm.visibility ?? 1) < VIS) continue;
    ctx.beginPath();
    ctx.arc(lm.x * w, lm.y * h, dotR, 0, Math.PI * 2);
    ctx.fillStyle = "#4ade80";
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.6)";
    ctx.lineWidth   = 1.5;
    ctx.stroke();
  }
}
