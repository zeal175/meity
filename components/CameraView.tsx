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
 *  – objectFit:"cover" is applied only to <video>; canvas fills the same
 *    container and coordinates are remapped to match the cropped video view.
 *  – Draw loop runs independently of poseReady so debug info always shows.
 *  – aliveRef never set false on effect cleanup so Strict-Mode double-mount
 *    doesn't kill the loop.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { FrameCorners } from "./Icons";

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
];

type AlignStatus = "green" | "yellow" | "red";

interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility?: number;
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
  if (!lAnkVis && !rAnkVis) return { status: "yellow", message: "Move closer" };

  const ankY = Math.max(lms[LM.L_ANKLE]?.y ?? 0, lms[LM.R_ANKLE]?.y ?? 0);
  if (ankY < 0.6) return { status: "yellow", message: "Move closer" };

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
}

// ─── Main component ───────────────────────────────────────────────────────────
export function CameraView({ videoRef, cameraState, onCameraState }: CameraViewProps) {
  const canvasRef   = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [alignment, setAlignment] = useState<{ status: AlignStatus; message: string }>({
    status: "yellow", message: "Enable camera to begin",
  });

  // Debug state
  const [debugInfo, setDebugInfo] = useState({
    poseStatus: "Loading MediaPipe…",
    landmarks: 0,
    fps: 0,
    frameCount: 0,
  });

  // Internal refs (not state — avoid re-render churn)
  const poseRef       = useRef<{
    detectForVideo: (
      video: HTMLVideoElement,
      ts: number,
    ) => { landmarks: PoseLandmark[][] };
  } | null>(null);
  const poseStatusRef = useRef<string>("Loading MediaPipe…");
  const rafRef        = useRef<number>(0);
  const runningRef    = useRef(false);
  const lastTsRef     = useRef(0);
  const fpsCountRef   = useRef(0);
  const fpsTimerRef   = useRef(0);

  // ── Load MediaPipe once ────────────────────────────────────────────────────
  useEffect(() => {
    // Guard: don't load twice (React Strict Mode double-invoke)
    if (poseRef.current) return;

    let mounted = true;

    async function load() {
      try {
        poseStatusRef.current = "Importing @mediapipe/tasks-vision…";

        const { PoseLandmarker, FilesetResolver } =
          await import("@mediapipe/tasks-vision");

        if (!mounted) return;
        poseStatusRef.current = "Fetching WASM fileset…";

        const vision = await FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm",
        );

        if (!mounted) return;
        poseStatusRef.current = "Loading pose model…";

        const landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });

        if (!mounted) return;
        poseRef.current = landmarker as typeof poseRef.current;
        poseStatusRef.current = "✅ Pose ready";
        setDebugInfo((d) => ({ ...d, poseStatus: "✅ Pose ready" }));
      } catch (err) {
        if (!mounted) return;
        const msg = `❌ MediaPipe error: ${err instanceof Error ? err.message : String(err)}`;
        poseStatusRef.current = msg;
        setDebugInfo((d) => ({ ...d, poseStatus: msg }));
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
      rafRef.current = requestAnimationFrame(drawLoop);
      return;
    }

    if (video.readyState < 2 || video.paused) {
      rafRef.current = requestAnimationFrame(drawLoop);
      return;
    }

    // ── Step 1: size canvas to its CSS display dimensions ──
    // This is the critical fix: canvas pixel space = displayed pixel space.
    const rect = canvas.getBoundingClientRect();
    const dw = Math.round(rect.width);
    const dh = Math.round(rect.height);
    if (dw === 0 || dh === 0) {
      rafRef.current = requestAnimationFrame(drawLoop);
      return;
    }
    if (canvas.width !== dw || canvas.height !== dh) {
      canvas.width  = dw;
      canvas.height = dh;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) { rafRef.current = requestAnimationFrame(drawLoop); return; }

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

    if (pose) {
      try {
        const result = pose.detectForVideo(video, now);
        if (result?.landmarks?.length > 0) {
          const lms = result.landmarks[0] as PoseLandmark[];
          detectedCount = lms.filter((l) => (l.visibility ?? 0) > 0.1).length;

          // ── Step 3: map normalised coordinates → canvas display pixels ──
          // For object-fit:cover the video may be cropped. We correct for that.
          const vAspect = video.videoWidth / video.videoHeight;
          const cAspect = dw / dh;

          let scaleX = 1, scaleY = 1, offsetX = 0, offsetY = 0;
          if (vAspect > cAspect) {
            // Video wider than container → cropped left/right
            scaleY  = dh / video.videoHeight;
            scaleX  = scaleY;
            offsetX = (dw - video.videoWidth * scaleX) / 2;
            offsetY = 0;
          } else {
            // Video taller than container → cropped top/bottom
            scaleX  = dw / video.videoWidth;
            scaleY  = scaleX;
            offsetX = 0;
            offsetY = (dh - video.videoHeight * scaleY) / 2;
          }

          // Front camera: mirror x
          const mirror = facingMode === "user";

          function lx(nx: number) {
            const raw = mirror ? 1 - nx : nx;
            return raw * video.videoWidth * scaleX + offsetX;
          }
          function ly(ny: number) {
            return ny * video.videoHeight * scaleY + offsetY;
          }

          drawSkeleton(ctx, lms, lx, ly, dw);
          setAlignment(computeAlignment(lms));
        } else {
          setAlignment({ status: "red", message: "No person detected" });
        }
      } catch (err) {
        poseStatusRef.current = `⚠ detect error: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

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
        fps,
        frameCount: Math.round(now / 1000),
      });
    }

    rafRef.current = requestAnimationFrame(drawLoop);
  }, [videoRef, facingMode]);

  // ── Start/stop loop when camera goes live ──────────────────────────────────
  useEffect(() => {
    if (cameraState === "live") {
      runningRef.current = true;
      fpsTimerRef.current = performance.now();
      fpsCountRef.current = 0;
      rafRef.current = requestAnimationFrame(drawLoop);
    } else {
      runningRef.current = false;
      cancelAnimationFrame(rafRef.current);
      // Clear canvas
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
      setAlignment({ status: "yellow", message: "Enable camera to begin" });
    }
    return () => {
      runningRef.current = false;
      cancelAnimationFrame(rafRef.current);
    };
  }, [cameraState, drawLoop]);

  // ── Camera switch ──────────────────────────────────────────────────────────
  async function switchCamera() {
    const next: "environment" | "user" =
      facingMode === "environment" ? "user" : "environment";

    const video = videoRef.current;
    if (video?.srcObject instanceof MediaStream) {
      video.srcObject.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: next } },
        audio: false,
      });
      if (video) {
        video.srcObject = stream;
        await video.play();
      }
      setFacingMode(next);
      onCameraState("live");
    } catch {
      onCameraState("blocked");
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
      {/* Live video – mirrored for front camera */}
      <video
        ref={videoRef as React.RefObject<HTMLVideoElement>}
        playsInline
        muted
        style={{
          position: "absolute", inset: 0,
          width: "100%", height: "100%",
          objectFit: "cover",
          transform: facingMode === "user" ? "scaleX(-1)" : "none",
        }}
      />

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
      {cameraState === "live" && (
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
          <div>Landmarks: {debugInfo.landmarks}</div>
          <div>FPS: {debugInfo.fps}</div>
        </div>
      )}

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
    const visA = la.visibility ?? 1;
    const visB = lb.visibility ?? 1;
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
    const vis = lm.visibility ?? 1;
    if (vis < VIS) continue;

    ctx.beginPath();
    ctx.arc(lx(lm.x), ly(lm.y), dotR, 0, Math.PI * 2);
    ctx.fillStyle   = `rgba(74,222,128,${(vis * 0.95).toFixed(2)})`;
    ctx.fill();

    // Dark outline for contrast
    ctx.beginPath();
    ctx.arc(lx(lm.x), ly(lm.y), dotR, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(0,10,0,0.55)";
    ctx.lineWidth   = 1.5;
    ctx.stroke();
  }
}
