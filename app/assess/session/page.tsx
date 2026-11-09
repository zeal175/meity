"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { CaptureScreen, type CaptureResult } from "@/components/capture/CaptureScreen";
import { SetupDiagram } from "@/components/capture/Diagrams";
import { EnduranceTimer, type TimerResult } from "@/components/capture/EnduranceTimer";
import { LocalVideoButton } from "@/components/LocalVideo";
import { Recorder } from "@/components/Recorder";
import { BrandKicker, Screen, Spinner } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { saveAttempt } from "@/lib/actions";
import {
  allowsManualEntry,
  CONFIDENCE_THRESHOLD,
  deviceLabel,
  formatMeasurement,
  getProtocol,
  latestValue,
  parseMeasurement,
  pickBest,
  resolveVariant,
  roundTo,
  scoringLabel,
  statusLabel,
} from "@/lib/domain";
import { dataUrlToBlob, putClip, STILL_PREFIX } from "@/lib/media";
import { draftFromLive, recordMode, recordWindowMs } from "@/lib/measure";
import { localVideoRef, putLocalVideo } from "@/lib/mediaStore";
import { canAccessAthlete } from "@/lib/role";
import { attemptsFor, canCapture, consentFor, resumableAssessment } from "@/lib/select";
import { useStore } from "@/lib/store";
import { emptyCalibration, type Calibration } from "@/lib/tests/calibration";
import { capturePlan } from "@/lib/tests/plans";
import { SITUP_FIX } from "@/lib/tests/situps";
import type { Draft, MediaKind, Protocol } from "@/lib/types";
import { useT } from "@/lib/i18n";

const CHECKS = [
  ["athlete", "Athlete is in frame"],
  ["body", "Full body is visible"],
  ["angle", "Camera angle matches the protocol"],
  ["light", "Lighting is even"],
  ["marks", "Required markings are visible"],
] as const;

type CheckId = (typeof CHECKS)[number][0];
type Step = "brief" | "checks" | "capture" | "review";

const CAL_PREFIX = "athletevision.calibration.";

function loadCalibration(code: string): Calibration | null {
  try {
    const raw = window.localStorage.getItem(CAL_PREFIX + code);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Calibration;
    if (!parsed || typeof parsed !== "object" || !parsed.width || !parsed.height) return null;
    return { ...emptyCalibration(parsed.width, parsed.height), marks: parsed.marks ?? {}, lines: parsed.lines ?? {} };
  } catch {
    return null;
  }
}

function storeCalibration(code: string, calibration: Calibration) {
  try {
    if (!calibration.width) return;
    window.localStorage.setItem(CAL_PREFIX + code, JSON.stringify(calibration));
  } catch {
    // Not kept; the coach marks the setup again next time.
  }
}

function catalogHref(athleteId: string) {
  return `/assess?athleteId=${encodeURIComponent(athleteId)}`;
}

export default function AssessmentPage() {
  return (
    <Suspense fallback={<Screen><BrandKicker /></Screen>}>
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
  const router = useRouter();
  const t = useT();
  const athlete = db?.athletes.find((item) => item.id === athleteId);
  const allowed = db && athleteId ? canAccessAthlete(db, athleteId) : false;

  useEffect(() => {
    document.title = protocol
      ? `${t(protocol.name)} · ${t("AthleteVision")}`
      : `${t("Assessment")} · ${t("AthleteVision")}`;
  }, [protocol, t]);

  useEffect(() => {
    if (db && athleteId && !allowed) router.replace("/athletes");
  }, [allowed, athleteId, db, router]);

  return (
    <Screen>
      {!protocol || !athlete ? (
        <p>{t("This assessment could not be opened.")}</p>
      ) : !allowed ? (
        <p>{t("You can only record your own tests in athlete mode.")}</p>
      ) : (
        <Session athleteId={athlete.id} protocol={protocol} />
      )}
    </Screen>
  );
}

function Session({ athleteId, protocol }: { athleteId: string; protocol: Protocol }) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const { db, commit } = useStore();
  const athlete = db?.athletes.find((item) => item.id === athleteId);
  const plan = useMemo(() => capturePlan(protocol.code), [protocol.code]);
  const usePlanCapture = protocol.code === "height" && plan != null;
  const useEndurance = protocol.code === "endurance";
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
  const [pendingVideo, setPendingVideo] = useState<Blob | null>(null);
  const [pendingStill, setPendingStill] = useState<string | null>(null);
  const [calibration, setCalibration] = useState<Calibration | null>(null);
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const booted = useRef(false);

  useEffect(() => {
    if (!usePlanCapture) return;
    setCalibration(loadCalibration(protocol.code));
  }, [protocol.code, usePlanCapture]);

  useEffect(() => {
    if (!db || booted.current || !athlete) return;
    booted.current = true;
    const open = resumableAssessment(db, athlete.id, protocol.code);
    if (open) {
      setAssessmentId(open.id);
      setNotice(t("Continuing the open session from the last two hours."));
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
  const stepNames = usePlanCapture
    ? ["Instructions", "Record", "Result"]
    : useEndurance
      ? ["Instructions", "Timer", "Result"]
      : filmed
        ? ["Instructions", "Frame", "Record", "Result"]
        : ["Instructions", "Result"];
  const stepIndex = usePlanCapture || useEndurance
    ? step === "brief"
      ? 0
      : step === "capture"
        ? 1
        : 2
    : step === "brief"
      ? 0
      : step === "checks"
        ? 1
        : step === "capture"
          ? 2
          : filmed
            ? 3
            : 1;

  const context = {
    athlete: {
      heightCm: latestValue(db, athlete.id, "height"),
      sex: athlete.sex,
      dob: athlete.dob,
    },
    windowMs: recordWindowMs(protocol.code, variant.group),
    ballKg: protocol.code === "medicine-ball" ? (variant.group === "U-12" ? 2 : 3) : null,
  };

  function beginManual(feedback = "Entered by the assessor. The app did not measure this attempt.") {
    setPendingStill(null);
    setPendingVideo(null);
    setDraft({
      value: null,
      confidence: null,
      validity: "valid",
      method: "manual",
      invalidReason: null,
      feedback,
      modelVersion: null,
      durationMs: null,
    });
    setManualValue("");
    setError("");
    setStep("review");
  }

  function onEnduranceTimed(result: TimerResult) {
    setPendingStill(null);
    setPendingVideo(null);
    setDraft({
      value: result.value,
      confidence: result.source === "timer" ? 95 : 70,
      validity: result.validity,
      method: "timer",
      invalidReason: result.invalidReason,
      feedback: result.feedback,
      modelVersion: result.modelVersion,
      durationMs: result.durationMs,
      details: {
        source: result.source,
        quality: null,
        events: result.events,
        metrics: result.metrics,
      },
    });
    setManualValue("");
    setError("");
    setStep("review");
  }

  function openPlanCamera(withFile: File | null = null) {
    setError("");
    setFile(withFile);
    setStep("capture");
  }

  function leaveToCatalog() {
    router.push(catalogHref(athleteId));
  }

  function onPlanCaptured(result: CaptureResult) {
    const o = result.outcome;
    setFile(null);
    setCalibration(result.calibration);
    storeCalibration(protocol.code, result.calibration);
    setPendingVideo(result.clip);
    setPendingStill(result.keyFrame);
    setDraft({
      value: o.value == null ? null : roundTo(o.value, protocol.precision),
      confidence: o.confidence == null ? null : Math.round(o.confidence),
      validity: o.validity,
      method: "ai",
      invalidReason: o.invalidReason,
      feedback: o.feedback,
      modelVersion: o.modelVersion,
      durationMs: o.durationMs,
      details: { source: result.source, quality: o.quality, events: o.events, metrics: o.details },
    });
    setManualValue("");
    setError("");
    setStep("review");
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
      setError(t("There is no result to save."));
      return;
    }
    if (attempts.length >= protocol.attempts) {
      setError(t("This session already has every attempt the protocol allows."));
      return;
    }
    const newId = assessmentId ?? crypto.randomUUID();
    const attemptId = crypto.randomUUID();
    const media: Array<{ id: string; kind: MediaKind; localRef: string; mime: string; bytes: number }> = [];
    setSaving(true);
    try {
      if (pendingVideo) {
        const id = crypto.randomUUID();
        await putLocalVideo(id, pendingVideo);
        media.push({
          id,
          kind: "clip",
          localRef: localVideoRef(id),
          mime: pendingVideo.type || "video/mp4",
          bytes: pendingVideo.size,
        });
      }
      if (pendingStill) {
        const blob = dataUrlToBlob(pendingStill);
        if (blob) {
          const id = crypto.randomUUID();
          await putClip(id, blob, "still");
          media.push({
            id,
            kind: "still",
            localRef: STILL_PREFIX + id,
            mime: blob.type || "image/jpeg",
            bytes: blob.size,
          });
        }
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
          details: next.details ?? null,
          media: media.length ? media : undefined,
        }),
      );
      setAssessmentId(newId);
      setDraft(null);
      setPendingVideo(null);
      setPendingStill(null);
      setManualValue("");
      setStep("brief");
      setError("");
      {
        const saved = media.length
          ? "Attempt and media saved on this phone. Nothing was uploaded."
          : "Attempt saved on this device.";
        setNotice(saved);
        toast.show(saved, { successHaptic: true });
      }
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? `Could not save the local media: ${saveError.message}`
          : "Could not save the local media on this phone.",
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
          <h1>{t(protocol.name)}</h1>
          <p className="lede">
            {t(variant.label)}. {t(scoringLabel(protocol))}. {t(variant.detail)}
          </p>
        </div>
        {assessmentId && attempts.length > 0 ? (
          <Link className="btn btn-ghost" href={`/report?id=${encodeURIComponent(assessmentId)}`}>
            {t("Open report")}
          </Link>
        ) : null}
      </div>

      <div className="steps" aria-label={t("Assessment steps")}>
        {stepNames.map((name, index) => (
          <span key={name} className={index === stepIndex ? "is-on" : undefined}>
            {t(name)}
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
          plan={plan}
          full={full}
          filmed={filmed}
          timed={useEndurance}
          planCapture={usePlanCapture}
          onNext={() => {
            setError("");
            if (usePlanCapture) openPlanCamera(null);
            else if (useEndurance) setStep("capture");
            else if (filmed) setStep("checks");
            else beginManual();
          }}
          onFile={
            plan && !full
              ? () => {
                  setError("");
                  fileInput.current?.click();
                }
              : undefined
          }
          onManual={allowsManualEntry(protocol.code) ? () => beginManual() : undefined}
          onSeparate={
            assessmentId
              ? () => {
                  setAssessmentId(null);
                  setDraft(null);
                  setNotice(t("New session. Earlier attempts stay in their own report."));
                }
              : undefined
          }
        />
      ) : null}

      <input
        ref={fileInput}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,video/*"
        hidden
        onChange={(event) => {
          const picked = event.target.files?.[0] ?? null;
          event.target.value = "";
          if (!picked) return;
          if (picked.size > 1024 * 1024 * 1024) {
            setError(t("This video is larger than 1 GB. Trim it to the attempt and try again."));
            return;
          }
          openPlanCamera(picked);
        }}
      />

      {step === "checks" ? (
        <section>
          <h2>{t("Frame")}</h2>
          <p className="note" style={{ marginTop: 12 }}>
            {t("Confirm the setup, then the camera opens full screen.")} {t(protocol.framing)}
          </p>
          <div style={{ marginTop: 12 }}>
            {CHECKS.map(([id, label]) => (
              <label key={id} className="check">
                <input
                  type="checkbox"
                  checked={checks[id]}
                  onChange={() => setChecks((current) => ({ ...current, [id]: !current[id] }))}
                />
                {t(label)}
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
              {t("Mark frame ready")}
            </button>
            <button className="btn btn-primary" type="button" disabled={!frameReady} onClick={() => setStep("capture")}>
              {t("Continue to recording")}
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setStep("brief")}>
              Back
            </button>
          </div>
        </section>
      ) : null}

      {step === "capture" && plan && (usePlanCapture || file) ? (
        <CaptureScreen
          plan={plan}
          title={protocol.name}
          context={context}
          file={file}
          recordClip={!file}
          announcement={`${athlete.name}, ${athlete.externalId}. ${protocol.name}, attempt ${attempts.length + 1}.`}
          initialCalibration={calibration}
          onClose={() => {
            const fromFile = Boolean(file);
            setFile(null);
            if (fromFile || !usePlanCapture) setStep("brief");
            else leaveToCatalog();
          }}
          onResult={onPlanCaptured}
        />
      ) : null}

      {step === "capture" && useEndurance && !file ? (
        <EnduranceTimer
          title={protocol.name}
          distanceM={variant.distanceM ?? 800}
          onClose={() => setStep("brief")}
          onResult={onEnduranceTimed}
        />
      ) : null}

      {step === "capture" && !usePlanCapture && !useEndurance && !file && mode !== "none" ? (
        <Recorder
          mode={mode}
          title={protocol.name}
          hint={protocol.framing}
          limitMs={recordWindowMs(protocol.code, variant.group)}
          allowManual={allowsManualEntry(protocol.code)}
          onClose={() => setStep("checks")}
          onManual={() => {
            setPendingVideo(null);
            setPendingStill(null);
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
            setPendingStill(null);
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
          stillImage={draft.method === "ai" ? pendingStill : null}
          hasLocalVideo={pendingVideo != null && pendingVideo.size > 0}
          localVideoBytes={pendingVideo?.size ?? 0}
          manualValue={manualValue}
          onManual={setManualValue}
          onRetake={() => {
            const fromFile = draft.details?.source === "file";
            setDraft(null);
            setPendingVideo(null);
            setPendingStill(null);
            setFile(null);
            setError("");
            if (fromFile) setStep("brief");
            else if (usePlanCapture) openPlanCamera(null);
            else if (useEndurance) setStep("capture");
            else if (filmed) setStep("capture");
            else setStep("brief");
          }}
          onManualInstead={
            allowsManualEntry(protocol.code)
              ? () => {
                  beginManual("Entered by the assessor after the measured attempt was set aside.");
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
          <h2>{t("This session")}</h2>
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
                {t("Finish and open report")}
              </Link>
              <Link className="btn btn-ghost" href={catalogHref(athlete.id)}>
                {t("Choose a test")}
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
  plan,
  full,
  filmed,
  timed,
  planCapture,
  onNext,
  onFile,
  onManual,
  onSeparate,
}: {
  protocol: Protocol;
  plan: ReturnType<typeof capturePlan>;
  full: boolean;
  filmed: boolean;
  timed?: boolean;
  planCapture: boolean;
  onNext: () => void;
  onFile?: () => void;
  onManual?: () => void;
  onSeparate?: () => void;
}) {
  const t = useT();
  return (
    <div className="grid-2">
      <section>
        {plan ? (
          <div className="capture-brief">
            <SetupDiagram kind={plan.diagram} />
            <p className="capture-brief-place">{t(plan.placement)}</p>
          </div>
        ) : null}
        <p className="section-label">{t("Objective")}</p>
        <p>{t(protocol.objective)}</p>
        <div className="block">
          <p className="section-label">{t("Instructions")}</p>
          <ol className="quiet-list">
            {(plan?.setup?.length ? plan.setup : protocol.procedure).map((item) => (
              <li key={item}>{t(item)}</li>
            ))}
          </ol>
        </div>
        <div className="actions" style={{ marginTop: 28 }}>
          <button className="btn btn-primary" type="button" disabled={full} onClick={onNext}>
            {full
              ? t("Session complete")
              : planCapture
                ? t("Open camera")
                : timed
                  ? t("Open timer")
                  : filmed
                    ? t("Check the frame")
                    : t("Enter result")}
          </button>
          {onFile && !full ? (
            <button className="btn btn-ghost" type="button" onClick={onFile}>
              {t("Analyse a video")}
            </button>
          ) : null}
          {onManual && !full && (planCapture || timed) ? (
            <button className="btn btn-ghost" type="button" onClick={onManual}>
              {t("Enter manually")}
            </button>
          ) : null}
          {onSeparate ? (
            <button className="btn btn-ghost" type="button" onClick={onSeparate}>
              {t("Start a separate session")}
            </button>
          ) : null}
        </div>
      </section>
      <section>
        <p className="section-label">{t("Equipment")}</p>
        <ul className="quiet-list">
          {protocol.equipment.map((item) => (
            <li key={item}>{t(item)}</li>
          ))}
        </ul>
        <div className="block">
          <p className="section-label">{t("A valid attempt")}</p>
          <ul className="quiet-list">
            {protocol.valid.map((item) => (
              <li key={item}>{t(item)}</li>
            ))}
          </ul>
        </div>
        {protocol.invalid.length > 0 ? (
          <div className="block">
            <p className="section-label">{t("Fouls")}</p>
            <ul className="quiet-list">
              {protocol.invalid.map((item) => (
                <li key={item}>{t(item)}</li>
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
  stillImage,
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
  stillImage: string | null;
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
  const t = useT();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState(protocol.invalid[0] ?? "Invalid attempt");
  const recapture = draft.validity === "recapture";
  const manual = draft.method === "manual";
  const low = draft.confidence != null && draft.confidence < CONFIDENCE_THRESHOLD;
  const events = draft.details?.events ?? [];
  const missed = protocol.code === "sit-ups" ? notCounted(events) : null;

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
      <h2>{t("Result")}</h2>
      {manual ? (
        <label className="field" style={{ maxWidth: 360 }}>
          <span className="field-label">{protocol.unit}</span>
          <input
            className="input"
            inputMode="decimal"
            value={manualValue}
            onChange={(event) => onManual(event.target.value)}
            placeholder={protocol.code === "endurance" ? "e.g. 3:12.5" : undefined}
          />
        </label>
      ) : (
        <p className="lede" style={{ marginTop: 8 }}>
          {draft.value == null ? "No reading" : formatMeasurement(draft.value, protocol)}
          {draft.confidence != null ? ` · quality ${draft.confidence}` : ""}
        </p>
      )}
      {draft.details?.source === "file" ? (
        <p style={{ marginTop: 8 }}>
          <span className="pill">{t("From a video")}</span>
        </p>
      ) : null}
      {missed ? (
        <div className="miss-summary">
          <p className="miss-title">{t("{n} not counted", { n: missed.total })}</p>
          <ul>
            {missed.reasons.map(([label, n]) => (
              <li key={label}>
                <span>{t(label)}</span>
                <span className="miss-n">×{n}</span>
              </li>
            ))}
          </ul>
          {missed.fix ? <p className="miss-fix">{t(missed.fix)}</p> : null}
        </div>
      ) : null}
      {stillImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={stillImage} alt="Captured frame" style={{ marginTop: 16, width: "100%", maxWidth: 420, borderRadius: 12 }} />
      ) : null}
      {draft.feedback ? <p className="note" style={{ marginTop: 12 }}>{draft.feedback}</p> : null}
      {low ? <p className="error" style={{ marginTop: 12 }}>Quality is below the retake threshold. Consider recording again.</p> : null}
      {recapture ? <p className="error" style={{ marginTop: 12 }}>Recapture required before this attempt can be saved.</p> : null}
      {hasLocalVideo ? (
        <p className="field-hint" style={{ marginTop: 12 }}>
          Local clip ready ({Math.round(localVideoBytes / 1024)} KB).
        </p>
      ) : null}
      {!manual && !recapture ? (
        <label className="check" style={{ marginTop: 16 }}>
          <input type="checkbox" checked={rejecting} onChange={() => setRejecting((value) => !value)} />
          {t("Mark this attempt invalid")}
        </label>
      ) : null}
      {rejecting ? (
        <label className="field" style={{ maxWidth: 420, marginTop: 12 }}>
          <span className="field-label">Reason</span>
          <select className="input" value={reason} onChange={(event) => setReason(event.target.value)}>
            {(protocol.invalid.length ? protocol.invalid : ["Invalid attempt"]).map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
      <div className="actions" style={{ marginTop: 24 }}>
        <button
          className={saving ? "btn btn-primary is-busy" : "btn btn-primary"}
          type="button"
          disabled={saving || recapture}
          onClick={commitDraft}
        >
          {saving ? (
            <>
              <Spinner />
              Saving…
            </>
          ) : (
            "Save attempt"
          )}
        </button>
        <button className="btn btn-ghost" type="button" disabled={saving} onClick={onRetake}>
          {t("Retake")}
        </button>
        {onManualInstead ? (
          <button className="btn btn-ghost" type="button" disabled={saving} onClick={onManualInstead}>
            {t("Enter manually instead")}
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** Sit-ups the camera saw but did not count, grouped by reason, most common first. */
function notCounted(events: NonNullable<Draft["details"]>["events"]) {
  const tally = new Map<string, number>();
  for (const event of events ?? []) if (!event.ok) tally.set(event.label, (tally.get(event.label) ?? 0) + 1);
  if (!tally.size) return null;
  const reasons = [...tally.entries()].sort((a, b) => b[1] - a[1]);
  const total = reasons.reduce((sum, [, n]) => sum + n, 0);
  return { total, reasons, fix: SITUP_FIX[reasons[0][0]] ?? null };
}

function AttemptTable({
  protocol,
  attempts,
  bestId,
  mediaByAttempt,
}: {
  protocol: Protocol;
  attempts: ReturnType<typeof attemptsFor>;
  bestId: string | null;
  mediaByAttempt: Record<string, string>;
}) {
  const t = useT();
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>{t("Value")}</th>
            <th>{t("Status")}</th>
            <th>{t("Method")}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {attempts.map((attempt) => (
            <tr key={attempt.id}>
              <td>{attempt.index}</td>
              <td>
                {attempt.value == null ? "—" : formatMeasurement(attempt.value, protocol)}
                {attempt.id === bestId ? " · best" : ""}
              </td>
              <td>{statusLabel(attempt.validity)}</td>
              <td>{attempt.method}</td>
              <td>{mediaByAttempt[attempt.id] ? <LocalVideoButton mediaId={mediaByAttempt[attempt.id]} /> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
