"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { CameraView } from "@/components/CameraView";
import { LocalVideoButton } from "@/components/LocalVideo";
import { Recorder } from "@/components/Recorder";
import { Screen } from "@/components/Screen";
import { saveAttempt } from "@/lib/actions";
import {
  allowsManualEntry,
  CONFIDENCE_THRESHOLD,
  deviceLabel,
  formatMeasurement,
  getHeightCalibration,
  getProtocol,
  isValidHeightCalibration,
  parseMeasurement,
  pickBest,
  resolveVariant,
  saveHeightCalibration,
  scoringLabel,
  statusLabel,
} from "@/lib/domain";
import { calibrateFromCanvas, estimateHeightFromCanvas } from "@/lib/heightEstimation";
import { draftFromLive, recordMode, recordWindowMs } from "@/lib/measure";
import { localVideoRef, putLocalVideo } from "@/lib/mediaStore";
import { attemptsFor, canCapture, consentFor, resumableAssessment } from "@/lib/select";
import { useStore } from "@/lib/store";
import type { Draft, HeightCalibration, Protocol } from "@/lib/types";

const CHECKS = [
  ["athlete", "Athlete is in frame"],
  ["body", "Full body is visible"],
  ["angle", "Camera angle matches the protocol"],
  ["light", "Lighting is even"],
  ["marks", "Required markings are visible"],
] as const;

type CheckId = (typeof CHECKS)[number][0];
type Step = "brief" | "height-method" | "height-capture" | "checks" | "capture" | "review";

export default function AssessmentPage() {
  return (
    <Suspense fallback={<Screen><p className="kicker">AthleteVision</p></Screen>}>
      <AssessmentBody />
    </Suspense>
  );
}

function AssessmentBody() {
  const search = useSearchParams();
  const athleteId = search.get("athleteId") ?? "";
  const testCode = search.get("testCode") ?? "";
  const protocol = getProtocol(testCode);
  const { db } = useStore();
  const athlete = db?.athletes.find((item) => item.id === athleteId);

  useEffect(() => {
    document.title = protocol ? `${protocol.name} · AthleteVision` : "Assessment · AthleteVision";
  }, [protocol]);

  return (
    <Screen>
      {!protocol || !athlete ? (
        <p>This assessment could not be opened.</p>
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
  const [draft, setDraft] = useState<Draft | null>(null);
  const [manualValue, setManualValue] = useState("");
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [heightCalibration, setHeightCalibration] = useState<HeightCalibration | null>(null);
  const [heightReferenceCm, setHeightReferenceCm] = useState("");
  const [heightProcessing, setHeightProcessing] = useState(false);
  const [heightCamera, setHeightCamera] = useState<"off" | "live" | "blocked">("off");
  const [heightQuality, setHeightQuality] = useState<number | null>(null);
  const [heightAnnotatedImage, setHeightAnnotatedImage] = useState<string | null>(null);
  const [pendingVideo, setPendingVideo] = useState<Blob | null>(null);
  const [saving, setSaving] = useState(false);
  const booted = useRef(false);
  const heightVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (protocol.code !== "height") return;
    try {
      setHeightCalibration(getHeightCalibration());
    } catch (calibrationError) {
      setError(
        calibrationError instanceof Error
          ? calibrationError.message
          : "Saved height calibration could not be read.",
      );
    }
  }, [protocol.code]);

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
    if (db && athlete && !canCapture(consentFor(db, athlete.id))) {
      router.replace(`/athletes/detail?id=${encodeURIComponent(athlete.id)}`);
    }
  }, [db, athlete, router]);

  if (!db || !athlete || !db.session) return null;
  if (!canCapture(consentFor(db, athlete.id))) return null;

  const variant = resolveVariant(protocol.code, athlete.dob, athlete.sex);
  const attempts = assessmentId ? attemptsFor(db, assessmentId) : [];
  const best = pickBest(attempts, protocol.higherIsBetter);
  const full = attempts.length >= protocol.attempts;
  const frameReady = CHECKS.every(([id]) => checks[id]);
  const mode = recordMode(protocol.code);
  const filmed = mode !== "none";
  const stepNames = filmed ? ["Protocol", "Frame", "Record", "Result"] : ["Protocol", "Result"];
  const stepIndex = step === "brief" ? 0 : step === "checks" ? 1 : step === "capture" ? 2 : filmed ? 3 : 1;

  function beginManual() {
    setHeightAnnotatedImage(null);
    setHeightQuality(null);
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

  function captureCanvas(): HTMLCanvasElement | null {
    const video = heightVideoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setError("Camera feed is not ready. Wait for the full-body preview, then try again.");
      return null;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) {
      setError("The camera frame could not be captured. Try again or use manual entry.");
      return null;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  async function calibrateHeight() {
    const knownHeightCm = Number(heightReferenceCm);
    if (!Number.isFinite(knownHeightCm) || knownHeightCm < 50 || knownHeightCm > 250) {
      setError("Enter the reference person's measured height from 50 to 250 cm.");
      return;
    }
    const canvas = captureCanvas();
    if (!canvas) return;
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
      setNotice(`Calibration saved using a ${knownHeightCm} cm reference.`);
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

  async function captureHeight() {
    if (!heightCalibration || !isValidHeightCalibration(heightCalibration)) {
      setError("Calibrate with a person of known measured height before estimating.");
      return;
    }
    const canvas = captureCanvas();
    if (!canvas) return;
    setError("");
    setHeightProcessing(true);
    try {
      const result = await estimateHeightFromCanvas(canvas, heightCalibration);
      if (!result.success || result.heightCm == null) {
        setError(result.errorMessage || "Height could not be estimated from this frame. Adjust the setup and retry.");
        return;
      }
      setHeightAnnotatedImage(result.annotatedImageUrl ?? null);
      setHeightQuality(result.qualityScore ?? null);
      setDraft({
        value: result.heightCm,
        confidence: null,
        validity: "valid",
        method: "ai",
        invalidReason: null,
        feedback:
          "Camera estimate based on a calibrated silhouette and feet baseline. This heuristic has not been validated against a stadiometer and is not a certified measurement.",
        modelVersion: "mediapipe-height-silhouette-calibration-1",
        durationMs: null,
      });
      setHeightCamera("off");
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

  async function save(next: Draft) {
    if (!db?.session || !athlete || saving) return;
    let value = next.value;
    if (next.method === "manual") {
      const parsed = parseMeasurement(manualValue, protocol);
      if (parsed == null) {
        setError(
          protocol.code === "endurance"
            ? "Enter the finish time in seconds."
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
    const attemptId = crypto.randomUUID();
    const mediaId = pendingVideo ? crypto.randomUUID() : null;
    setSaving(true);
    try {
      if (pendingVideo && mediaId) {
        await putLocalVideo(mediaId, pendingVideo);
      }
      commit((current) =>
        saveAttempt(current, {
          id: attemptId,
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
          mediaId,
          localRef: mediaId ? localVideoRef(mediaId) : null,
        }),
      );
      setAssessmentId(newId);
      setDraft(null);
      setPendingVideo(null);
      setManualValue("");
      setStep("brief");
      setError("");
      setNotice(
        mediaId
          ? "Attempt and video saved on this phone. Nothing was uploaded."
          : "Attempt saved on this device.",
      );
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? `Could not save the local video: ${saveError.message}`
          : "Could not save the local video on this phone.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <p className="kicker">
        <Link href={`/athletes/detail?id=${encodeURIComponent(athlete.id)}`}>{athlete.name}</Link>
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
          <Link className="btn btn-ghost" href={`/report?id=${encodeURIComponent(assessmentId)}`}>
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
        <Brief
          protocol={protocol}
          full={full}
          filmed={filmed}
          onNext={() => {
            setError("");
            if (protocol.code === "height") setStep("height-method");
            else if (filmed) setStep("checks");
            else beginManual();
          }}
          onSeparate={
            assessmentId
              ? () => {
                  setAssessmentId(null);
                  setDraft(null);
                  setNotice("New session. Earlier attempts stay in their own report.");
                }
              : undefined
          }
        />
      ) : null}

      {step === "height-method" ? (
        <section>
          <h2>Choose height measurement method</h2>
          <p className="note">
            AI height requires a reference calibration in this camera setup. It is an estimate, not a stadiometer
            reading. Manual entry preserves the value entered by the coach.
          </p>
          <div className="actions" style={{ marginTop: 20 }}>
            <button className="btn btn-primary" type="button" onClick={() => { setError(""); setStep("height-capture"); }}>
              AI measurement
            </button>
            <button className="btn btn-ghost" type="button" onClick={beginManual}>
              Manual entry
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setStep("brief")}>
              Back
            </button>
          </div>
          {error ? <p className="error">{error}</p> : null}
        </section>
      ) : null}

      {step === "height-capture" ? (
        <section>
          <h2>Calibrated camera estimate</h2>
          <p className="note" style={{ marginTop: 12 }}>
            Use the same camera position, distance, and floor baseline for calibration and measurement. This method
            cannot correct for camera perspective changes.
          </p>
          <CameraView
            videoRef={heightVideoRef}
            cameraState={heightCamera}
            onCameraState={setHeightCamera}
            onCameraError={setError}
            allowCameraSwitch
            guideLineFraction={heightCalibration?.feetLineFrac ?? 0.92}
          />
          {!heightCalibration ? (
            <div className="block">
              <p className="section-label">Calibrate first</p>
              <p className="field-hint">
                Enter a reference person's separately measured height, stand them in the same position, then capture
                calibration. Calibration is stored on this device.
              </p>
              <label className="field" style={{ maxWidth: 360 }}>
                <span className="field-label">Reference height (cm)</span>
                <input
                  className="input"
                  type="number"
                  min="50"
                  max="250"
                  step="0.1"
                  value={heightReferenceCm}
                  onChange={(event) => setHeightReferenceCm(event.target.value)}
                />
              </label>
            </div>
          ) : (
            <p className="field-hint">
              Calibrated with {heightCalibration.referenceHeightCm} cm on {heightCalibration.referenceImageWidth} ×{" "}
              {heightCalibration.referenceImageHeight} pixels. Recalibrate if camera placement changes.
            </p>
          )}
          {error ? <p className="error" role="alert">{error}</p> : null}
          <div className="actions" style={{ marginTop: 20 }}>
            {heightCamera !== "live" ? (
              <button
                className="btn btn-primary"
                type="button"
                disabled={heightProcessing}
                onClick={() => { setError(""); setHeightCamera("live"); }}
              >
                {heightCamera === "blocked" ? "Retry camera" : "Start camera"}
              </button>
            ) : heightProcessing ? (
              <button className="btn btn-primary" type="button" disabled>
                Processing captured frame…
              </button>
            ) : !heightCalibration ? (
              <button className="btn btn-primary" type="button" onClick={() => void calibrateHeight()}>
                Capture calibration frame
              </button>
            ) : (
              <>
                <button className="btn btn-primary" type="button" onClick={() => void captureHeight()}>
                  Capture and estimate height
                </button>
                <button className="btn btn-ghost" type="button" onClick={() => setHeightCalibration(null)}>
                  Recalibrate
                </button>
              </>
            )}
            <button
              className="btn btn-ghost"
              type="button"
              disabled={heightProcessing}
              onClick={() => { setHeightCamera("off"); setError(""); setStep("height-method"); }}
            >
              Back
            </button>
          </div>
        </section>
      ) : null}

      {step === "checks" ? (
        <section>
          <h2>Frame</h2>
          <p className="note" style={{ marginTop: 12 }}>
            Confirm the setup, then the camera opens full screen. {protocol.framing}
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

      {step === "capture" && mode !== "none" ? (
        <Recorder
          mode={mode}
          title={protocol.name}
          hint={protocol.framing}
          limitMs={recordWindowMs(protocol.code, variant.group)}
          allowManual={allowsManualEntry(protocol.code)}
          onClose={() => setStep("checks")}
          onManual={() => {
            setPendingVideo(null);
            setDraft({
              value: null,
              confidence: null,
              validity: "valid",
              method: "manual",
              invalidReason: null,
              feedback: "Entered by the assessor. The camera was not used.",
              modelVersion: null,
              durationMs: null,
            });
            setManualValue("");
            setError("");
            setStep("review");
          }}
          onDone={(live) => {
            setPendingVideo(live.videoBlob ?? null);
            setDraft(draftFromLive(live));
            setManualValue("");
            setError("");
            setStep("review");
          }}
        />
      ) : null}

      {step === "review" && draft ? (
        <Review
          protocol={protocol}
          draft={draft}
          heightAnnotatedImage={draft.method === "ai" ? heightAnnotatedImage : null}
          heightQuality={draft.method === "ai" ? heightQuality : null}
          hasLocalVideo={pendingVideo != null && pendingVideo.size > 0}
          localVideoBytes={pendingVideo?.size ?? 0}
          manualValue={manualValue}
          onManual={setManualValue}
          onRetake={() => {
            setDraft(null);
            setPendingVideo(null);
            setError("");
            setStep(draft.method === "ai" && protocol.code === "height" ? "height-capture" : filmed ? "capture" : protocol.code === "height" ? "height-method" : "brief");
          }}
          onManualInstead={
            allowsManualEntry(protocol.code)
              ? () => {
                  setPendingVideo(null);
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
                  setError("");
                }
              : undefined
          }
          onSave={(next) => {
            void save(next);
          }}
          saving={saving}
          error={error}
        />
      ) : null}

      {attempts.length > 0 ? (
        <section className="block">
          <h2>This session</h2>
          <AttemptTable
            protocol={protocol}
            attempts={attempts}
            bestId={best?.id ?? null}
            mediaByAttempt={Object.fromEntries(
              (db?.media ?? [])
                .filter((item) => attempts.some((attempt) => attempt.id === item.attemptId))
                .map((item) => [item.attemptId, item.id]),
            )}
          />
          {full && assessmentId ? (
            <div className="actions" style={{ marginTop: 20 }}>
              <Link className="btn btn-primary" href={`/report?id=${encodeURIComponent(assessmentId)}`}>
                Finish and open report
              </Link>
            </div>
          ) : null}
        </section>
      ) : null}
      {error && step !== "review" && step !== "height-method" && step !== "height-capture" ? (
        <p className="error">{error}</p>
      ) : null}
    </>
  );
}

function Brief({
  protocol,
  full,
  filmed,
  onNext,
  onSeparate,
}: {
  protocol: Protocol;
  full: boolean;
  filmed: boolean;
  onNext: () => void;
  onSeparate?: () => void;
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
          <button className="btn btn-primary" type="button" disabled={full} onClick={onNext}>
            {full ? "Session complete" : filmed ? "Check the frame" : "Enter result"}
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
  heightAnnotatedImage,
  heightQuality,
  hasLocalVideo,
  localVideoBytes,
  manualValue,
  onManual,
  onRetake,
  onManualInstead,
  onSave,
  saving,
  error,
}: {
  protocol: Protocol;
  draft: Draft;
  heightAnnotatedImage: string | null;
  heightQuality: number | null;
  hasLocalVideo: boolean;
  localVideoBytes: number;
  manualValue: string;
  onManual: (value: string) => void;
  onRetake: () => void;
  onManualInstead?: () => void;
  onSave: (draft: Draft) => void;
  saving: boolean;
  error: string;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState(protocol.invalid[0] ?? "Invalid attempt");
  const recapture = draft.validity === "recapture";
  const manual = draft.method === "manual";
  const low = draft.confidence != null && draft.confidence < CONFIDENCE_THRESHOLD;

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
      {manual ? (
        <label className="field" style={{ maxWidth: 360 }}>
          <span className="field-label">
            {protocol.code === "endurance" ? "Finish time in seconds" : `Value (${protocol.unit})`}
          </span>
          <input
            className="input"
            inputMode="decimal"
            value={manualValue}
            onChange={(event) => onManual(event.target.value)}
          />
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
      <p style={{ marginTop: 18 }}>
        <span className={recapture ? "pill pill-warn" : draft.validity === "invalid" || rejecting ? "pill pill-bad" : "pill pill-good"}>
          {rejecting ? "Invalid" : statusLabel(draft.validity)}
        </span>{" "}
        <span className="pill">{manual ? "Manual" : "AI"}</span>
      </p>
      {heightAnnotatedImage ? (
        <figure style={{ maxWidth: 520, margin: "20px 0" }}>
          {/* This annotation is rendered from the captured frame, not a live preview. */}
          <img
            src={heightAnnotatedImage}
            alt="Captured frame annotated with detected head vertex and feet baseline"
            style={{ display: "block", width: "100%", borderRadius: 12 }}
          />
          {heightQuality != null ? (
            <figcaption className="field-hint">
              Capture-quality heuristic: {heightQuality}/100. This is not a validated accuracy or confidence score.
            </figcaption>
          ) : null}
        </figure>
      ) : null}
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
      {draft.feedback ? (
        <p className="note" style={{ marginTop: 18 }}>
          {rejecting ? "Assessor marked this attempt invalid." : draft.feedback}
        </p>
      ) : null}
      {draft.invalidReason && !rejecting ? <p className="note">{draft.invalidReason}</p> : null}
      {hasLocalVideo ? (
        <p className="note" style={{ marginTop: 18 }}>
          Local video ready ({Math.max(1, Math.round(localVideoBytes / 1024))} KB). Saving keeps the clip on this
          phone only — it is not uploaded.
        </p>
      ) : draft.durationMs != null && draft.durationMs > 0 ? (
        <p className="note" style={{ marginTop: 18 }}>
          No local video clip was captured for this take (device or browser limit). The score can still be saved.
        </p>
      ) : null}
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
          : draft.modelVersion === "pose-situp-1"
            ? "Model pose-situp-1. A repetition counts only with clasped hands, elbows to the knees, and a return to the mat."
            : draft.modelVersion === "pose-reach-1"
              ? "Model pose-reach-1. The score is the furthest held reading on the floor tape."
              : draft.modelVersion === "clock-1"
                ? "Model clock-1. Times are stored to 0.01 s."
                : `Model ${draft.modelVersion ?? "manual"}.`}
      </p>
      {error ? <p className="error">{error}</p> : null}
      <div className="actions" style={{ marginTop: 22 }}>
        {recapture ? null : (
          <button className="btn btn-primary" type="button" disabled={saving} onClick={commitDraft}>
            {saving ? "Saving…" : rejecting ? "Save invalid attempt" : "Save attempt"}
          </button>
        )}
        <button className="btn btn-ghost" type="button" disabled={saving} onClick={onRetake}>
          Retake
        </button>
        {!manual && onManualInstead ? (
          <button className="btn btn-ghost" type="button" disabled={saving} onClick={onManualInstead}>
            Enter manually
          </button>
        ) : null}
        {!manual && !recapture && protocol.invalid.length > 0 ? (
          <button
            className="btn btn-ghost"
            type="button"
            disabled={saving}
            onClick={() => setRejecting((value) => !value)}
          >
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
  mediaByAttempt,
}: {
  protocol: Protocol;
  attempts: { id: string; index: number; value: number | null; confidence: number | null; validity: Draft["validity"]; method: Draft["method"]; invalidReason: string | null }[];
  bestId: string | null;
  mediaByAttempt: Record<string, string>;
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
            {statusLabel(attempt.validity)} · {attempt.method === "ai" ? "AI" : "Manual"}
            {attempt.confidence != null ? ` · ${attempt.confidence}` : ""}
            {attempt.invalidReason ? ` · ${attempt.invalidReason}` : ""}
            {mediaByAttempt[attempt.id] ? " · local video" : ""}
          </p>
          {mediaByAttempt[attempt.id] ? <LocalVideoButton mediaId={mediaByAttempt[attempt.id]!} /> : null}
        </article>
      ))}
    </div>
  );
}
