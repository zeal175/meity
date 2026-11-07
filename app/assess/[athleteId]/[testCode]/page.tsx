"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FrameCorners } from "@/components/Icons";
import { CameraView } from "@/components/CameraView";
import { Screen } from "@/components/Screen";
import { saveAttempt } from "@/lib/actions";
import {
  CONFIDENCE_THRESHOLD,
  deviceLabel,
  formatMeasurement,
  getHeightCalibration,
  getProtocol,
  isValidHeightCalibration,
  methodLabel,
  parseMeasurement,
  pickBest,
  resolveVariant,
  saveHeightCalibration,
  scoringLabel,
  statusLabel,
} from "@/lib/domain";
import { attemptsFor, canCapture, consentFor, resumableAssessment } from "@/lib/select";
import {
  DEFAULT_SIT_UP_CONFIG,
  SitUpAssessmentProcessor,
  type AIEvent,
} from "@/lib/assessment-ai";
import type { PoseLandmark, SitUpSnapshot } from "@/lib/situps";
import { SIT_UP_DURATION_MS } from "@/lib/situps";
import { useStore } from "@/lib/store";
import { calibrateFromCanvas, estimateHeightFromCanvas } from "@/lib/heightEstimation";
import type { Draft, HeightCalibration, Protocol } from "@/lib/types";

const CHECKS = [
  ["athlete", "Athlete is in frame"],
  ["body", "Full body is visible"],
  ["angle", "Camera angle matches the protocol"],
  ["light", "Lighting is even"],
  ["marks", "Required markings are visible"],
] as const;

type CheckId = (typeof CHECKS)[number][0];
type Step = "brief" | "checks" | "capture" | "review" | "pose-preview";

export default function AssessmentPage() {
  const params = useParams<{ athleteId: string; testCode: string }>();
  const protocol = getProtocol(params.testCode);
  const { db } = useStore();
  const athlete = db?.athletes.find((item) => item.id === params.athleteId);

  useEffect(() => {
    document.title = protocol ? `${protocol.name} · AthleteVision` : "Assessment · AthleteVision";
  }, [protocol]);

  return (
    <Screen>
      {!athlete ? (
        <section>
          <h1>Athlete profile not found</h1>
          <p className="note">
            This profile is not saved in this browser. Athlete profiles are stored on the device where they were
            created, so this link may refer to another browser or an old profile.
          </p>
          <div className="actions" style={{ marginTop: 20 }}>
            <Link className="btn btn-primary" href="/athletes">
              Choose a profile on this device
            </Link>
            <Link className="btn btn-ghost" href="/athletes/new">
              Create a profile
            </Link>
          </div>
        </section>
      ) : !protocol ? (
        <section>
          <h1>Test not found</h1>
          <p className="note">This test link is invalid or no longer supported.</p>
          <Link className="btn btn-primary" href={`/assess/${athlete.id}`}>
            Return to test selection
          </Link>
        </section>
      ) : protocol.code === "shuttle" ? (
        <section>
          <h1>4 × 10 m shuttle run unavailable</h1>
          <p className="note">
            AI measurement unavailable — manual assessment required. Line-touch detection and timing are not
            implemented, and this build cannot record the shuttle result.
          </p>
          <Link className="btn btn-ghost" href={`/assess/${athlete.id}`}>
            Return to test selection
          </Link>
        </section>
      ) : (
        <Session athleteId={athlete.id} protocol={protocol} />
      )}
    </Screen>
  );
}

function Session({ athleteId, protocol }: { athleteId: string; protocol: Protocol }) {
  const router = useRouter();
  const { db, commit } = useStore();
  const athlete = db?.athletes.find((item) => item.id === athleteId);
  const [step, setStep] = useState<Step>("brief");
  const [checks, setChecks] = useState<Record<CheckId, boolean>>({
    athlete: false,
    body: false,
    angle: false,
    light: false,
    marks: false,
  });
  const [camera, setCamera] = useState<"off" | "live" | "blocked">("off");
  const [poseReady, setPoseReady] = useState(false);
  const [poseStatus, setPoseStatus] = useState("Pose model is loading.");
  const [poseStartReady, setPoseStartReady] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [sitUpSnapshot, setSitUpSnapshot] = useState<SitUpSnapshot>({
    phase: "ready",
    validReps: 0,
    invalidReps: 0,
    trackedFrames: 0,
    observedFrames: 0,
    coverage: 0,
  });
  const [lastAIEvent, setLastAIEvent] = useState<AIEvent | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [manualValue, setManualValue] = useState("");
  const [heightMethodChoice, setHeightMethodChoice] = useState<"ai" | "manual" | null>(null);
  const [heightCalibration, setHeightCalibration] = useState<HeightCalibration | null>(null);
  const [heightReferenceInput, setHeightReferenceInput] = useState("170");
  const [heightProcessing, setHeightProcessing] = useState(false);
  const [heightAnnotatedImage, setHeightAnnotatedImage] = useState<string | null>(null);
  const [heightQualityScore, setHeightQualityScore] = useState<number | null>(null);
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const elapsedRef = useRef(0);
  const recordingStartedAtRef = useRef(0);
  const finishRecordingRef = useRef<(() => void) | null>(null);
  const sitUpProcessorRef = useRef(new SitUpAssessmentProcessor(DEFAULT_SIT_UP_CONFIG));
  const finishingRef = useRef(false);
  const booted = useRef(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopStream(videoRef.current);
    };
  }, []);

  useEffect(() => {
    if (!db || booted.current || !athlete) return;
    booted.current = true;
    const open = resumableAssessment(db, athlete.id, protocol.code);
    if (open) {
      setAssessmentId(open.id);
      setNotice("Continuing the open session from the last two hours.");
    }
  }, [db, athlete, protocol.code]);

  useEffect(() => {
    if (protocol.code !== "height") return;
    try {
      setHeightCalibration(getHeightCalibration());
    } catch (calibrationError) {
      setError(
        calibrationError instanceof Error
          ? calibrationError.message
          : "Saved height calibration could not be loaded. Recalibrate before measuring.",
      );
    }
  }, [protocol.code]);

  useEffect(() => {
    if (db && athlete && !canCapture(consentFor(db, athlete.id))) {
      router.replace(`/athletes/${athlete.id}`);
    }
  }, [db, athlete, router]);

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => {
      const actualElapsed = Date.now() - recordingStartedAtRef.current;
      const ms =
        protocol.code === "sit-ups"
          ? Math.min(actualElapsed, SIT_UP_DURATION_MS)
          : actualElapsed;
      elapsedRef.current = ms;
      setElapsed(ms);
      if (protocol.code === "sit-ups" && ms >= SIT_UP_DURATION_MS) {
        finishRecordingRef.current?.();
      }
    }, 100);
    return () => window.clearInterval(id);
  }, [protocol.code, recording]);

  if (!db || !athlete || !db.session) return null;
  if (!canCapture(consentFor(db, athlete.id))) return null;

  const variant = resolveVariant(protocol.code, athlete.dob, athlete.sex);
  const attempts = assessmentId ? attemptsFor(db, assessmentId) : [];
  const best = pickBest(attempts, protocol.higherIsBetter);
  const full = attempts.length >= protocol.attempts;
  const frameReady = CHECKS.every(([id]) => checks[id]);
  const heightAIMode = protocol.code === "height" && heightMethodChoice === "ai";
  const stepNames = heightAIMode
    ? ["Protocol", "Capture", "Result"]
    : protocol.capture === "ai"
      ? ["Protocol", "Frame", "Record", "Result"]
      : ["Protocol", "Result"];
  const stepIndex = heightAIMode
    ? step === "brief" || step === "pose-preview"
      ? 0
      : step === "capture"
        ? 1
        : 2
    : step === "brief" || step === "pose-preview"
      ? 0
      : step === "checks"
        ? 1
        : step === "capture"
          ? 2
          : protocol.capture === "ai"
            ? 3
            : 1;

  async function enableCamera() {
    if (protocol.code === "sit-ups") setPoseStartReady(false);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Camera access requires HTTPS or localhost and a supported browser.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "user" },
          width: { ideal: 480 },
          height: { ideal: 360 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      if (alive.current) {
        setError("");
        setCamera("live");
      }
    } catch (cameraError) {
      if (alive.current) {
        setCamera("blocked");
        setError(
          cameraError instanceof Error
            ? `Camera could not start (${cameraError.name}): ${cameraError.message}`
            : "Camera could not start. Check browser permission and device availability.",
        );
      }
    }
  }

  function finishRecording() {
    if (finishingRef.current) return;
    finishingRef.current = true;
    const ms =
      protocol.code === "sit-ups"
        ? Math.min(Date.now() - recordingStartedAtRef.current, SIT_UP_DURATION_MS)
        : elapsedRef.current;
    setRecording(false);
    stopStream(videoRef.current);
    setCamera("off");
    if (protocol.code === "sit-ups") {
      setPoseStartReady(false);
      elapsedRef.current = ms;
      setElapsed(ms);
      const completion = sitUpProcessorRef.current.complete(ms, performance.now());
      const event = completion.events.find((item) => item.type === "TEST_COMPLETED");
      setSitUpSnapshot(completion.snapshot);
      if (event) setLastAIEvent(event);
      const measuredValue = event?.value ?? null;
      const reliable = measuredValue !== null;
      setDraft({
        value: measuredValue,
        confidence: null,
        validity: reliable ? "valid" : "recapture",
        method: "ai",
        invalidReason: event?.reason ?? null,
        feedback: reliable
          ? `${measuredValue} complete repetitions counted from MediaPipe pose landmarks. This experimental heuristic cannot verify clasped fingers or partner foot restraint and is not validated for official scoring.`
          : event?.reason ?? "No reliable AI measurement was produced.",
        modelVersion: "mediapipe-situp-heuristic-1",
        durationMs: ms,
      });
      setStep("review");
      return;
    }
    setDraft({
      value: null,
      confidence: null,
      validity: "recapture",
      method: "ai",
      invalidReason: "Automated measurement is not implemented for this test.",
      feedback:
        "This recording was not scored. No measurement was generated. Enter an instrument-measured result manually only if the test protocol permits it.",
      modelVersion: null,
      durationMs: ms,
    });
    setStep("review");
  }
  finishRecordingRef.current = finishRecording;

  async function captureHeight() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setError("Camera feed is not ready. Wait for the full-body preview, then try again.");
      return;
    }
    if (!heightCalibration || !isValidHeightCalibration(heightCalibration)) {
      setError("Calibrate with a person of known measured height before estimating.");
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("The camera frame could not be captured. Try again or use manual entry.");
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    setError("");
    setHeightProcessing(true);
    try {
      const result = await estimateHeightFromCanvas(canvas, heightCalibration);
      if (!result.success || result.heightCm == null) {
        setError(result.errorMessage || "Height could not be estimated from this frame. Adjust the setup and retry.");
        return;
      }

      stopStream(video);
      setCamera("off");
      setHeightAnnotatedImage(result.annotatedImageUrl ?? null);
      setHeightQualityScore(result.qualityScore ?? null);
      setDraft({
        value: result.heightCm,
        confidence: null,
        validity: "valid",
        method: "ai",
        invalidReason: null,
        feedback:
          "Camera-based estimate using the calibrated silhouette and feet baseline. This heuristic has not been validated against a stadiometer and is not a certified measurement.",
        modelVersion: "mediapipe-height-silhouette-calibration-1",
        durationMs: null,
      });
      setStep("review");
    } catch (heightError) {
      setError(
        heightError instanceof Error
          ? `Height inference failed: ${heightError.message}`
          : "Height inference failed. Retry capture or enter a manual measurement.",
      );
    } finally {
      setHeightProcessing(false);
    }
  }

  async function calibrateHeight() {
    const video = videoRef.current;
    const knownHeightCm = Number(heightReferenceInput);
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setError("Camera feed is not ready. Wait for the live preview, then calibrate.");
      return;
    }
    if (!Number.isFinite(knownHeightCm) || knownHeightCm < 50 || knownHeightCm > 250) {
      setError("Enter the reference person's measured height from 50 to 250 cm.");
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("The camera frame could not be captured for calibration.");
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    setError("");
    setHeightProcessing(true);
    try {
      const result = await calibrateFromCanvas(canvas, knownHeightCm);
      if (!result.success || !result.calibration) {
        setError(result.errorMessage || "Calibration failed. Adjust framing and try again.");
        return;
      }
      saveHeightCalibration(result.calibration);
      setHeightCalibration(result.calibration);
      setNotice(
        `Calibration saved using a ${knownHeightCm} cm reference at ${canvas.width} × ${canvas.height}.`,
      );
    } catch (calibrationError) {
      setError(
        calibrationError instanceof Error
          ? `Calibration could not be saved: ${calibrationError.message}`
          : "Calibration could not be saved. Check browser storage and retry.",
      );
    } finally {
      setHeightProcessing(false);
    }
  }

  function onPoseFrame(landmarks: PoseLandmark[] | null, timestampMs: number) {
    if (protocol.code !== "sit-ups") return;
    const result = sitUpProcessorRef.current.processFrame(landmarks, timestampMs);
    if (!recording) {
      setPoseStartReady(result.snapshot.phase === "down");
      setSitUpSnapshot((previous) =>
        previous.phase === result.snapshot.phase &&
        Math.abs(previous.coverage - result.snapshot.coverage) < 5
          ? previous
          : {
              ...result.snapshot,
              validReps: 0,
              invalidReps: 0,
            },
      );
      return;
    }
    const event =
      result.events.find(
        (item) =>
          item.type === "VALID_REPETITION" ||
          item.type === "INVALID_REPETITION" ||
          item.type === "MOVEMENT_DETECTED" ||
          item.type === "DETECTION_LOST" ||
          item.type === "READY",
      ) ?? null;
    if (event) setLastAIEvent(event);
    setSitUpSnapshot((previous) =>
      previous.phase === result.snapshot.phase &&
      previous.validReps === result.snapshot.validReps &&
      previous.invalidReps === result.snapshot.invalidReps &&
      Math.abs(previous.coverage - result.snapshot.coverage) < 5
        ? previous
        : result.snapshot,
    );
  }

  function beginManual() {
    setDraft({
      value: null,
      confidence: null,
      validity: "valid",
      method: "manual",
      invalidReason: null,
      feedback: "Entered by the assessor. The app did not measure this attempt.",
      modelVersion: null,
      durationMs: null,
    });
    setManualValue("");
    setError("");
    setStep("review");
  }

  function save(next: Draft) {
    if (!db?.session || !athlete) return;
    if (next.method === "demo") {
      setError("Demonstration values cannot be saved as assessment results.");
      return;
    }
    let value = next.value;
    if (next.method === "manual") {
      const parsed = parseMeasurement(manualValue, protocol);
      if (parsed == null) {
        setError(
          protocol.code === "endurance"
            ? "Enter the finish time in seconds."
            : protocol.code === "height"
              ? "Enter a height from 30 to 300 cm."
              : `Enter a value in ${protocol.unit}.`,
        );
        return;
      }
      value = parsed;
    }
    if (value == null || next.validity === "recapture") {
      setError("There is no result to save.");
      return;
    }
    if (attempts.length >= protocol.attempts) {
      setError("This session already has every attempt the protocol allows.");
      return;
    }
    const newId = assessmentId ?? crypto.randomUUID();
    commit((current) =>
      saveAttempt(current, {
        id: crypto.randomUUID(),
        assessmentId,
        newAssessmentId: newId,
        athleteId: athlete.id,
        assessorName: current.session?.name || "Coach",
        testCode: protocol.code,
        variantLabel: variant.label,
        deviceInfo: deviceLabel(),
        value,
        confidence: next.confidence,
        validity: next.validity,
        method: next.method,
        invalidReason: next.invalidReason,
        feedback: next.feedback,
        durationMs: next.durationMs,
        modelVersion: next.modelVersion,
        mediaId: null,
      }),
    );
    setAssessmentId(newId);
    setDraft(null);
    setManualValue("");
    setStep("brief");
    setError("");
    setNotice("Attempt saved on this device.");
  }

  return (
    <>
      <p className="kicker">
        <Link href={`/athletes/${athlete.id}`}>{athlete.name}</Link>
        {" · "}
        {athlete.externalId}
      </p>
      <div className="page-head">
        <div>
          <h1>{protocol.name}</h1>
          <p className="lede">
            {variant.label}. {scoringLabel(protocol)}. {variant.detail}
          </p>
        </div>
        {assessmentId && attempts.length > 0 ? (
          <Link className="btn btn-ghost" href={`/report/${assessmentId}`}>
            Open report
          </Link>
        ) : null}
      </div>

      <div className="steps" aria-label="Assessment steps">
        {stepNames.map((name, index) => (
          <span key={name} className={index === stepIndex ? "is-on" : undefined}>
            {name}
          </span>
        ))}
      </div>

      {notice ? (
        <p className="note" aria-live="polite" style={{ marginBottom: 24 }}>
          {notice}
        </p>
      ) : null}

      {step === "brief" ? (
        <>
          <Brief
            protocol={protocol}
            full={full}
            showPrimary={protocol.code !== "height"}
            onNext={() => {
              setError("");
              if (protocol.capture === "ai") setStep("checks");
              else beginManual();
            }}
            onSeparate={
              assessmentId
                ? () => {
                    setAssessmentId(null);
                    setDraft(null);
                    setHeightMethodChoice(null);
                    setNotice("New session. Earlier attempts stay in their own report.");
                  }
                : undefined
            }
            onPosePreview={() => {
              setError("");
              setPoseReady(false);
              setPoseStatus("Pose model is loading.");
              setStep("pose-preview");
            }}
          />
          {protocol.code === "height" ? (
            <section style={{ marginTop: 24 }}>
              <h2>Choose measurement method</h2>
              <p className="note" style={{ marginTop: 12 }}>
                Camera estimation requires an on-device calibration with a person whose height was measured
                independently. It is an experimental estimate, not a stadiometer replacement.
              </p>
              <div className="actions" style={{ marginTop: 18 }}>
                <button
                  className="btn btn-ghost"
                  type="button"
                  disabled={full}
                  aria-pressed={heightMethodChoice === "ai"}
                  onClick={() => {
                    setHeightMethodChoice("ai");
                    setHeightAnnotatedImage(null);
                    setHeightQualityScore(null);
                    setError("");
                    setStep("capture");
                    void enableCamera();
                  }}
                >
                  AI Measurement
                </button>
                <button
                  className="btn btn-primary"
                  type="button"
                  disabled={full}
                  aria-pressed={heightMethodChoice === "manual"}
                  onClick={() => {
                    setHeightMethodChoice("manual");
                    setError("");
                    setHeightAnnotatedImage(null);
                    setHeightQualityScore(null);
                    beginManual();
                  }}
                >
                  Manual Entry
                </button>
              </div>
            </section>
          ) : null}
        </>
      ) : null}

      {step === "pose-preview" ? (
        <section>
          <h2>Live pose preview</h2>
          <p className="note" style={{ marginTop: 12 }}>
            Camera frames are processed on this device to display detected landmarks and the skeleton
            overlay. This preview does not calculate or save an assessment result.
          </p>
          <CameraView
            videoRef={videoRef}
            cameraState={camera}
            onCameraState={setCamera}
            onCameraError={setError}
            onPoseStatus={(ready, status) => {
              setPoseReady(ready);
              setPoseStatus(status);
            }}
          />
          <p className="note" aria-live="polite" style={{ marginTop: 12 }}>
            Pose detection: {poseStatus}
          </p>
          {error ? <p className="error">{error}</p> : null}
          <div className="actions" style={{ marginTop: 20 }}>
            {camera !== "live" ? (
              <button className="btn btn-primary" type="button" onClick={enableCamera}>
                Enable camera
              </button>
            ) : null}
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => {
                stopStream(videoRef.current);
                setCamera("off");
                setStep("brief");
              }}
            >
              Close preview
            </button>
          </div>
          {!poseReady && camera === "live" ? (
            <p className="field-hint" style={{ marginTop: 12 }}>
              Waiting for the pose model. Check the detection status above; no score will be produced.
            </p>
          ) : null}
        </section>
      ) : null}

      {step === "checks" ? (
        <section>
          <h2>Frame</h2>
          <p className="note" style={{ marginTop: 12 }}>
            Confirm the setup before recording. {protocol.framing} These checks are assessor-confirmed; pose
            alignment feedback appears in the camera preview.
          </p>
          <div style={{ marginTop: 12 }}>
            {CHECKS.map(([id, label]) => (
              <label key={id} className="check">
                <input
                  type="checkbox"
                  checked={checks[id]}
                  onChange={() => setChecks((current) => ({ ...current, [id]: !current[id] }))}
                />
                {label}
              </label>
            ))}
          </div>
          <div className="actions" style={{ marginTop: 24 }}>
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() =>
                setChecks({ athlete: true, body: true, angle: true, light: true, marks: true })
              }
            >
              Mark frame ready
            </button>
            <button className="btn btn-primary" type="button" disabled={!frameReady} onClick={() => setStep("capture")}>
              Continue to recording
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setStep("brief")}>
              Back
            </button>
          </div>
        </section>
      ) : null}

      {step === "capture" ? (
        <section>
          <h2>{protocol.code === "height" ? "Height camera capture" : "Record"}</h2>
          <p className="note" style={{ marginTop: 12 }}>
            {protocol.code === "height"
              ? "Stand barefoot, fully in frame, with both feet on the green baseline. Calibrate and measure at the same camera position, level angle, and distance; do not move or switch the camera after calibration."
              : `${protocol.framing} Official window: ${variant.label}. The camera preview stays on this device; this build does not save a video recording.`}
          </p>
          {protocol.code === "height" ? (
            <section className="block" style={{ marginTop: 18 }}>
              <h3>Camera calibration</h3>
              <p className="field-hint" style={{ marginTop: 8 }}>
                Use a person with a separately measured height. They must stand where the athlete will stand,
                barefoot, with the feet aligned to the baseline. Keep the camera level and fixed. Calibration
                only establishes a pixel scale for this setup; it does not correct perspective or distance changes.
              </p>
              <label className="field" style={{ maxWidth: 360, marginTop: 14 }}>
                <span className="field-label">Reference height (cm)</span>
                <input
                  className="input"
                  type="number"
                  min="50"
                  max="250"
                  step="0.1"
                  inputMode="decimal"
                  value={heightReferenceInput}
                  onChange={(event) => setHeightReferenceInput(event.target.value)}
                />
              </label>
              {heightCalibration ? (
                <p className="field-hint" style={{ marginTop: 10 }}>
                  Saved reference: {heightCalibration.referenceHeightCm} cm · {heightCalibration.referencePixelHeight} px ·
                  {" "}captured {heightCalibration.referenceImageWidth} × {heightCalibration.referenceImageHeight} on{" "}
                  {new Date(heightCalibration.calibratedAt).toLocaleString()}
                </p>
              ) : (
                <p className="note" style={{ marginTop: 10 }}>
                  No calibration is saved on this device. AI estimation stays disabled until calibration succeeds.
                </p>
              )}
              <button
                className="btn btn-ghost"
                type="button"
                disabled={camera !== "live" || heightProcessing}
                onClick={() => void calibrateHeight()}
                style={{ marginTop: 12 }}
              >
                {heightProcessing ? "Processing camera frame…" : heightCalibration ? "Recalibrate from live frame" : "Calibrate from live frame"}
              </button>
            </section>
          ) : null}
          <CameraView
            videoRef={videoRef}
            cameraState={camera}
            onCameraState={setCamera}
            onCameraError={setError}
            allowCameraSwitch={protocol.code !== "height"}
            guideLineFraction={
              protocol.code === "height" ? heightCalibration?.feetLineFrac ?? 0.92 : undefined
            }
            onPoseFrame={onPoseFrame}
            poseDebugState={
              protocol.code === "sit-ups"
                ? {
                    movementState: sitUpSnapshot.phase,
                    validReps: sitUpSnapshot.validReps,
                    invalidReps: sitUpSnapshot.invalidReps,
                    lastEvent: lastAIEvent?.type ?? "Waiting for movement",
                  }
                : undefined
            }
            onPoseStatus={(ready, status) => {
              setPoseReady(ready);
              setPoseStatus(status);
            }}
          />
          {protocol.code !== "height" ? <p className="timer">{(elapsed / 1000).toFixed(1)}s</p> : null}
          {protocol.code === "sit-ups" ? (
            <section className="block" aria-live="polite">
              <p className="section-label">Live sit-up count</p>
              <p className="result-value">{sitUpSnapshot.validReps}</p>
              <p className="note">
                {sitUpSnapshot.invalidReps} invalid or incomplete movements · State: {sitUpSnapshot.phase}
              </p>
              <p className="meta">Pose frame coverage: {sitUpSnapshot.coverage}%</p>
            </section>
          ) : null}
          <p className="note" aria-live="polite" style={{ marginTop: 12 }}>
            Pose detection: {poseStatus}
          </p>
          <div className="actions" style={{ marginTop: 20 }}>
            {camera !== "live" ? (
              <button className="btn btn-ghost" type="button" onClick={enableCamera}>
                Enable camera
              </button>
            ) : null}
            {protocol.code === "height" ? (
              <button
                className="btn btn-primary"
                type="button"
                disabled={camera !== "live" || !heightCalibration || heightProcessing}
                onClick={() => void captureHeight()}
              >
                {heightProcessing ? "Estimating from captured frame…" : "Capture and estimate height"}
              </button>
            ) : !recording ? (
              <button
                className="btn btn-primary"
                type="button"
                disabled={
                  camera !== "live" ||
                  !poseReady ||
                  (protocol.code === "sit-ups" && !poseStartReady)
                }
                onClick={() => {
                  elapsedRef.current = 0;
                  recordingStartedAtRef.current = Date.now();
                  setElapsed(0);
                  finishingRef.current = false;
                  if (protocol.code === "sit-ups") {
                    setPoseStartReady(false);
                    setSitUpSnapshot(sitUpProcessorRef.current.reset());
                    setLastAIEvent(null);
                  }
                  setRecording(true);
                }}
              >
                {protocol.code === "sit-ups" && !poseStartReady
                  ? "Waiting for start position"
                  : "Start attempt"}
              </button>
            ) : (
              <button
                className="btn btn-primary"
                type="button"
                onClick={finishRecording}
              >
                Stop attempt
              </button>
            )}
            <button
              className="btn btn-ghost"
              type="button"
              disabled={recording || heightProcessing}
              onClick={() => {
                stopStream(videoRef.current);
                setCamera("off");
                setPoseStartReady(false);
                setStep(protocol.code === "height" ? "brief" : "checks");
              }}
            >
              Back
            </button>
            {protocol.code === "height" ? (
              <button
                className="btn btn-ghost"
                type="button"
                disabled={heightProcessing}
                onClick={() => {
                  stopStream(videoRef.current);
                  setCamera("off");
                  setHeightAnnotatedImage(null);
                  setHeightQualityScore(null);
                  setHeightMethodChoice("manual");
                  beginManual();
                }}
              >
                Enter manually
              </button>
            ) : null}
            {protocol.code === "sit-ups" && !recording ? (
              <button
                className="btn btn-ghost"
                type="button"
                onClick={() => {
                  stopStream(videoRef.current);
                  setCamera("off");
                  setPoseStartReady(false);
                  beginManual();
                }}
              >
                Enter assessor-counted result
              </button>
            ) : null}
          </div>
          <p className="note" style={{ marginTop: 18 }}>
            {protocol.code === "sit-ups"
              ? "Experimental pose-based counting is not validated for official scoring and cannot verify all SAI form rules."
              : protocol.code === "height"
                ? "The estimate comes from the captured camera frame and saved reference calibration. No photo or video is stored; verify the result with a stadiometer."
                : "Automatic scoring is not available for this test. No AI score will be fabricated; use an instrument-measured manual result only where the protocol permits."}
          </p>
        </section>
      ) : null}

      {step === "review" && draft ? (
        <Review
          protocol={protocol}
          draft={draft}
          manualValue={manualValue}
          onManual={setManualValue}
          onRetake={() => {
            setDraft(null);
            setError("");
            setHeightAnnotatedImage(null);
            setHeightQualityScore(null);
            if (protocol.code === "height" && draft.method === "ai") {
              setStep("capture");
              void enableCamera();
            } else {
              setStep(protocol.capture === "ai" && draft.method === "ai" ? "capture" : "brief");
            }
          }}
          onManualInstead={() => {
            setDraft({
              value: null,
              confidence: null,
              validity: "valid",
              method: "manual",
              invalidReason: null,
              feedback: "Entered by the assessor after the measured attempt was set aside.",
              modelVersion: null,
              durationMs: draft.durationMs,
            });
            setManualValue("");
            setHeightAnnotatedImage(null);
            setHeightQualityScore(null);
            setError("");
          }}
          previewImageUrl={draft.method === "ai" ? heightAnnotatedImage : null}
          measurementQuality={draft.method === "ai" ? heightQualityScore : null}
          calibrationInfo={
            protocol.code === "height" && draft.method === "ai" && heightCalibration
              ? `Calibration reference ${heightCalibration.referenceHeightCm} cm · Feet baseline ${(heightCalibration.feetLineFrac * 100).toFixed(0)}% · Camera estimate; validate against a stadiometer.`
              : null
          }
          onSave={save}
          error={error}
        />
      ) : null}

      {attempts.length > 0 ? (
        <section className="block">
          <h2>This session</h2>
          <AttemptTable protocol={protocol} attempts={attempts} bestId={best?.id ?? null} />
          {full ? (
            <div className="actions" style={{ marginTop: 20 }}>
              <Link className="btn btn-primary" href={`/report/${assessmentId}`}>
                Finish and open report
              </Link>
            </div>
          ) : null}
        </section>
      ) : null}
      {error && step !== "review" ? <p className="error">{error}</p> : null}
    </>
  );
}

function Brief({
  protocol,
  full,
  showPrimary = true,
  onNext,
  onSeparate,
  onPosePreview,
}: {
  protocol: Protocol;
  full: boolean;
  showPrimary?: boolean;
  onNext: () => void;
  onSeparate?: () => void;
  onPosePreview: () => void;
}) {
  return (
    <div className="grid-2">
      <section>
        <p className="section-label">Objective</p>
        <p>{protocol.objective}</p>
        <div className="block">
          <p className="section-label">Procedure</p>
          <ol className="quiet-list">
            {protocol.procedure.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ol>
        </div>
        <div className="actions" style={{ marginTop: 28 }}>
          {showPrimary ? (
            <button className="btn btn-primary" type="button" disabled={full} onClick={onNext}>
              {full ? "Session complete" : protocol.capture === "ai" ? "Check the frame" : "Enter result"}
            </button>
          ) : null}
          <button className="btn btn-ghost" type="button" onClick={onPosePreview}>
            Preview pose detection
          </button>
          {onSeparate ? (
            <button className="btn btn-ghost" type="button" onClick={onSeparate}>
              Start a separate session
            </button>
          ) : null}
        </div>
      </section>
      <section>
        <p className="section-label">Equipment</p>
        <ul className="quiet-list">
          {protocol.equipment.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <div className="block">
          <p className="section-label">A valid attempt</p>
          <ul className="quiet-list">
            {protocol.valid.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
        {protocol.invalid.length > 0 ? (
          <div className="block">
            <p className="section-label">Fouls</p>
            <ul className="quiet-list">
              {protocol.invalid.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function Review({
  protocol,
  draft,
  manualValue,
  previewImageUrl,
  measurementQuality,
  calibrationInfo,
  onManual,
  onRetake,
  onManualInstead,
  onSave,
  error,
}: {
  protocol: Protocol;
  draft: Draft;
  manualValue: string;
  previewImageUrl?: string | null;
  measurementQuality?: number | null;
  calibrationInfo?: string | null;
  onManual: (value: string) => void;
  onRetake: () => void;
  onManualInstead: () => void;
  onSave: (draft: Draft) => void;
  error: string;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState(protocol.invalid[0] ?? "Invalid attempt");
  const [manualValidityConfirmed, setManualValidityConfirmed] = useState(false);
  const recapture = draft.validity === "recapture";
  const manual = draft.method === "manual";
  const low = draft.confidence != null && draft.confidence < CONFIDENCE_THRESHOLD;

  useEffect(() => {
    setManualValidityConfirmed(false);
  }, [draft]);

  function commitDraft() {
    if (rejecting) {
      onSave({
        ...draft,
        validity: "invalid",
        invalidReason: reason,
        feedback: "Assessor marked this attempt invalid.",
      });
      return;
    }
    onSave(draft);
  }

  return (
    <section>
      <h2>Result</h2>
      {previewImageUrl ? (
        <div className="frame frame-portrait" style={{ marginTop: 18, maxHeight: "50vh" }}>
          <img
            src={previewImageUrl}
            alt="Captured frame annotated with the detected head vertex and feet baseline"
            className="preview-overlay"
            style={{ display: "block", width: "100%", height: "100%", objectFit: "contain" }}
          />
        </div>
      ) : null}
      {manual ? (
        <label className="field" style={{ maxWidth: 360 }}>
          <span className="field-label">
            {protocol.code === "endurance"
              ? "Finish time in seconds"
              : protocol.code === "height"
                ? "Height (cm)"
                : `Value (${protocol.unit})`}
          </span>
          <input
            className="input"
            inputMode="decimal"
            type={protocol.code === "height" || protocol.code === "sit-ups" ? "number" : "text"}
            min={protocol.code === "height" ? 30 : undefined}
            max={protocol.code === "height" ? 300 : undefined}
            step={protocol.code === "height" ? "any" : protocol.code === "sit-ups" ? 1 : undefined}
            value={manualValue}
            onChange={(event) => onManual(event.target.value)}
          />
          {protocol.code === "height" ? (
            <span className="field-hint">Enter the stadiometer reading from 30 to 300 cm. The entered numeric value is retained.</span>
          ) : null}
          {protocol.code === "endurance" ? (
            <span className="field-hint">Enter total seconds. A time of 3:12.5 is 192.5.</span>
          ) : null}
        </label>
      ) : (
        <p className="result-value" style={{ marginTop: 18 }}>
          {draft.value == null ? "—" : formatMeasurement(draft.value, protocol)}
          <span className="result-unit">{protocol.unit}</span>
        </p>
      )}
      {manual && !rejecting ? (
        <label className="check" style={{ marginTop: 16 }}>
          <input
            type="checkbox"
            checked={manualValidityConfirmed}
            onChange={(event) => setManualValidityConfirmed(event.target.checked)}
          />
          I confirm this attempt meets the displayed protocol requirements.
        </label>
      ) : null}
      <p style={{ marginTop: 18 }}>
        <span className={recapture ? "pill pill-warn" : draft.validity === "invalid" || rejecting ? "pill pill-bad" : "pill pill-good"}>
          {rejecting ? "Invalid" : statusLabel(draft.validity)}
        </span>{" "}
        <span className="pill">{methodLabel(draft.method)}</span>
      </p>
      {draft.confidence != null ? (
        <div style={{ marginTop: 18 }}>
          <p className="meta">Confidence {draft.confidence}</p>
          <div className={low ? "meter is-low" : "meter"}>
            <span style={{ width: `${draft.confidence}%` }} />
          </div>
          <p className="field-hint" style={{ marginTop: 8 }}>
            Recapture threshold is {CONFIDENCE_THRESHOLD}. SAI has not confirmed this number yet.
          </p>
        </div>
      ) : null}
      {measurementQuality != null ? (
        <div style={{ marginTop: 18 }}>
          <p className="meta">Frame quality heuristic: {measurementQuality}/100</p>
          <p className="field-hint" style={{ marginTop: 8 }}>
            This score reflects landmark visibility and feet-baseline alignment. It is not a probability of correctness
            or a measure of height accuracy.
          </p>
        </div>
      ) : null}
      {calibrationInfo ? (
        <p className="field-hint" style={{ marginTop: 12 }}>
          {calibrationInfo}
        </p>
      ) : null}
      {draft.feedback ? (
        <p className="note" style={{ marginTop: 18 }}>
          {rejecting ? "Assessor marked this attempt invalid." : draft.feedback}
        </p>
      ) : null}
      {draft.invalidReason && !rejecting ? <p className="note">{draft.invalidReason}</p> : null}
      {rejecting ? (
        <label className="field" style={{ maxWidth: 420 }}>
          <span className="field-label">Foul</span>
          <select className="input" value={reason} onChange={(event) => setReason(event.target.value)}>
            {protocol.invalid.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <p className="field-hint" style={{ marginTop: 16 }}>
        {manual
          ? "Manual results are labelled Manual and carry no confidence score."
          : draft.modelVersion
            ? `Model ${draft.modelVersion}. Automated measurements are heuristic and have not been independently validated.`
            : "No automated measurement was produced."}
      </p>
      {error ? <p className="error">{error}</p> : null}
      <div className="actions" style={{ marginTop: 22 }}>
        {recapture ? null : (
          <button
            className="btn btn-primary"
            type="button"
            disabled={manual && !rejecting && !manualValidityConfirmed}
            onClick={commitDraft}
          >
            {rejecting ? "Save invalid attempt" : "Save attempt"}
          </button>
        )}
        <button className="btn btn-ghost" type="button" onClick={onRetake}>
          Retake
        </button>
        {!manual && draft.method === "ai" && protocol.code !== "shuttle" && protocol.code !== "sit-ups" ? (
          <button className="btn btn-ghost" type="button" onClick={onManualInstead}>
            Enter manually
          </button>
        ) : null}
        {!manual && !recapture && protocol.invalid.length > 0 ? (
          <button className="btn btn-ghost" type="button" onClick={() => setRejecting((value) => !value)}>
            {rejecting ? "Keep the measured result" : "Reject this attempt"}
          </button>
        ) : null}
      </div>
    </section>
  );
}

function AttemptTable({
  protocol,
  attempts,
  bestId,
}: {
  protocol: Protocol;
  attempts: { id: string; index: number; value: number | null; confidence: number | null; validity: Draft["validity"]; method: Draft["method"]; invalidReason: string | null }[];
  bestId: string | null;
}) {
  return (
    <div className="stack" style={{ marginTop: 8 }}>
      {attempts.map((attempt) => (
        <article key={attempt.id} className="attempt">
          <div className="attempt-top">
            <strong>Attempt {attempt.index}</strong>
            <span className={attempt.id === bestId ? "pill pill-good" : "pill"}>{attempt.id === bestId ? "Best" : statusLabel(attempt.validity)}</span>
          </div>
          <p className="attempt-value">
            {attempt.value == null ? "—" : `${formatMeasurement(attempt.value, protocol)} ${protocol.unit}`}
          </p>
          <p className="meta">
            {statusLabel(attempt.validity)} · {methodLabel(attempt.method)}
            {attempt.confidence != null ? ` · ${attempt.confidence}` : ""}
            {attempt.invalidReason ? ` · ${attempt.invalidReason}` : ""}
          </p>
        </article>
      ))}
    </div>
  );
}

function stopStream(video: HTMLVideoElement | null) {
  const stream = video?.srcObject;
  if (stream instanceof MediaStream) stream.getTracks().forEach((track) => track.stop());
  if (video) video.srcObject = null;
}
