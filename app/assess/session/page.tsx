"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { CaptureScreen, type CaptureResult } from "@/components/capture/CaptureScreen";
import { SetupDiagram } from "@/components/capture/Diagrams";
import { EnduranceTimer, type TimerResult } from "@/components/capture/EnduranceTimer";
import { LocalVideoButton } from "@/components/LocalVideo";
import { BrandKicker, Screen, Spinner } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { saveAttempt } from "@/lib/actions";
import { bmiReading } from "@/lib/bmi";
import {
  CONFIDENCE_THRESHOLD,
  deviceLabel,
  formatMeasurement,
  getProtocol,
  latestValue,
  methodLabel,
  parseMeasurement,
  parseReachPair,
  pickBest,
  resolveVariant,
  roundTo,
  scoringLabel,
  statusLabel,
} from "@/lib/domain";
import { currentGeo, formatGeo, warmGeo } from "@/lib/geo";
import { holdScreenFollowsPhone } from "@/lib/native";
import { localeOf, useI18n, useT } from "@/lib/i18n";
import { dataUrlToBlob, formatBytes, putClip, STILL_PREFIX } from "@/lib/media";
import { localVideoRef, putLocalVideo } from "@/lib/mediaStore";
import { canAccessAthlete } from "@/lib/role";
import { attemptsFor, canCapture, consentFor, resumableAssessment } from "@/lib/select";
import { useStore } from "@/lib/store";
import { emptyCalibration, type Calibration } from "@/lib/tests/calibration";
import { capturePlan, type CapturePlan } from "@/lib/tests/plans";
import { SITUP_FIX } from "@/lib/tests/situps";
import type { AttemptDetails, DB, Draft, MediaKind, Protocol } from "@/lib/types";

type Step = "brief" | "capture" | "timer" | "review";

interface Pending {
  draft: Draft;
  keyFrame: string | null;
  clip: Blob | null;
}

/** The two wall readings of a hand-entered vertical jump. */
interface ReachEntry {
  standing: string;
  jump: string;
}

const NO_REACH: ReachEntry = { standing: "", jump: "" };
const CAL_PREFIX = "athletevision.calibration.";

function loadCalibration(code: string): Calibration | null {
  try {
    const raw = window.localStorage.getItem(CAL_PREFIX + code);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Calibration;
    if (!parsed || typeof parsed !== "object" || !parsed.width || !parsed.height) return null;
    return { ...emptyCalibration(parsed.width, parsed.height), marks: parsed.marks ?? {}, lines: parsed.lines ?? {}, anchors: parsed.anchors };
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

function sessionHref(athleteId: string, code: string) {
  return `/assess/session?athleteId=${encodeURIComponent(athleteId)}&testCode=${encodeURIComponent(code)}`;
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
  const t = useT();
  const router = useRouter();
  const search = useSearchParams();
  const athleteId = search.get("athleteId") ?? "";
  const testCode = search.get("testCode") ?? "";
  const protocol = getProtocol(testCode);
  const { db } = useStore();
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
        // Keyed: "Next athlete" stays on this route, and nothing of the last athlete may carry over.
        <Session key={`${athlete.id}:${protocol.code}`} athleteId={athlete.id} protocol={protocol} />
      )}
    </Screen>
  );
}

function Session({ athleteId, protocol }: { athleteId: string; protocol: Protocol }) {
  const { t, lang } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { db, commit } = useStore();
  const athlete = db?.athletes.find((item) => item.id === athleteId);
  const plan = useMemo(() => capturePlan(protocol.code), [protocol.code]);
  const [step, setStep] = useState<Step>("brief");
  const [pending, setPending] = useState<Pending | null>(null);
  const [manualValue, setManualValue] = useState("");
  const [reach, setReach] = useState<ReachEntry>(NO_REACH);
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [calibration, setCalibration] = useState<Calibration | null>(null);
  /** The camera has been used in this session, so the next opening skips the placement screen. */
  const [resume, setResume] = useState(false);
  const [saving, setSaving] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const booted = useRef(false);

  useEffect(() => {
    if (plan) setCalibration(loadCalibration(protocol.code));
  }, [protocol.code, plan]);

  useEffect(() => {
    if (!db || booted.current || !athlete) return;
    booted.current = true;
    const open = resumableAssessment(db, athlete.id, protocol.code);
    if (open) {
      setAssessmentId(open.id);
      setNotice(t("Continuing the open session from the last two hours."));
    }
  }, [db, athlete, protocol.code, t]);

  useEffect(() => {
    if (db && athlete && !canCapture(consentFor(db, athlete.id))) {
      router.replace(`/athletes/detail?id=${encodeURIComponent(athlete.id)}`);
    }
  }, [db, athlete, router]);

  // On a filmed test the screen turns with the phone, rotation lock or not (Android), from the
  // camera through the review and back, until the coach returns to the instructions.
  const followsPhone = !!plan && step !== "brief";
  useEffect(() => (followsPhone ? holdScreenFollowsPhone() : undefined), [followsPhone]);

  const heightCm = db && athlete ? latestValue(db, athlete.id, "height") : null;
  const dob = athlete?.dob;
  const sex = athlete?.sex;
  // One object while the athlete is the same: the capture screen builds its analyzer from it.
  const context = useMemo(() => {
    if (!dob || !sex) return null;
    const variant = resolveVariant(protocol.code, dob, sex);
    return {
      athlete: { heightCm, sex, dob },
      windowMs: variant.windowMs ?? null,
      ballKg: variant.ballKg ?? null,
    };
  }, [dob, sex, heightCm, protocol.code]);

  if (!db || !athlete || !db.session || !context) return null;
  if (!canCapture(consentFor(db, athlete.id))) return null;

  const variant = resolveVariant(protocol.code, athlete.dob, athlete.sex);
  const attempts = assessmentId ? attemptsFor(db, assessmentId) : [];
  const best = pickBest(attempts, protocol.higherIsBetter);
  const full = attempts.length >= protocol.attempts;
  const timed = protocol.capture === "timer";
  const stepNames = [t("Instructions"), plan ? t("Capture") : timed ? t("Time") : t("Enter"), t("Result")];
  const stepIndex = step === "brief" ? 0 : step === "review" ? 2 : 1;

  function openCamera(withFile: File | null = null) {
    setError("");
    setNotice("");
    setFile(withFile);
    setStep("capture");
  }

  function openTimer() {
    setError("");
    setNotice("");
    warmGeo();
    setStep("timer");
  }

  function beginManual(feedback = "Entered by the assessor. The app did not measure this attempt.") {
    setPending({
      draft: {
        value: null,
        confidence: null,
        validity: "valid",
        method: "manual",
        invalidReason: null,
        feedback,
        modelVersion: null,
        durationMs: null,
        details: { source: "manual", quality: null, events: [], metrics: {} },
      },
      keyFrame: null,
      clip: null,
    });
    setManualValue("");
    setReach(NO_REACH);
    setError("");
    setStep("review");
  }

  function onCaptured(result: CaptureResult) {
    const o = result.outcome;
    setFile(null);
    setCalibration(result.calibration);
    storeCalibration(protocol.code, result.calibration);
    setResume(true);
    const details: AttemptDetails = { source: result.source, quality: o.quality, events: o.events, metrics: o.details };
    setPending({
      draft: {
        value: o.value == null ? null : roundTo(o.value, protocol.precision),
        confidence: o.confidence == null ? null : Math.round(o.confidence),
        validity: o.validity,
        method: "ai",
        invalidReason: o.invalidReason,
        feedback: o.feedback,
        modelVersion: o.modelVersion,
        durationMs: o.durationMs,
        details,
      },
      keyFrame: result.keyFrame,
      clip: result.clip,
    });
    setManualValue("");
    setError("");
    setStep("review");
  }

  function onTimed(result: TimerResult) {
    setPending({
      draft: {
        value: result.value == null ? null : roundTo(result.value, protocol.precision),
        confidence: null,
        validity: result.validity,
        method: "timer",
        invalidReason: result.invalidReason,
        feedback: result.feedback,
        modelVersion: result.modelVersion,
        durationMs: result.durationMs,
        details: { source: result.source, quality: null, events: result.events, metrics: result.metrics },
      },
      keyFrame: null,
      clip: null,
    });
    setError("");
    setStep("review");
  }

  async function save(next: Draft, extras: { keyFrame: string | null; clip: Blob | null }) {
    if (!db?.session || !athlete || saving) return;
    let value = next.value;
    let details = next.details ?? null;
    if (next.method === "manual") {
      if (protocol.code === "vertical-jump") {
        const pair = parseReachPair(reach.standing, reach.jump);
        if ("error" in pair) {
          setError(t(pair.error));
          return;
        }
        value = pair.value;
        details = { source: "manual", quality: null, events: [], metrics: { standingReachCm: pair.standingCm, jumpReachCm: pair.jumpCm } };
      } else {
        const parsed = parseMeasurement(manualValue, protocol);
        if (parsed == null) {
          setError(
            protocol.code === "endurance"
              ? t("Enter the finish time as minutes:seconds, for example 3:12.5.")
              : t("Enter a value in {unit}.", { unit: protocol.unit }),
          );
          return;
        }
        value = parsed;
      }
    }
    if (next.validity === "recapture") {
      setError(t("There is no result to save. Retake the attempt."));
      return;
    }
    if (value == null && next.validity === "valid") {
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
      if (extras.clip) {
        const id = crypto.randomUUID();
        await putLocalVideo(id, extras.clip);
        media.push({
          id,
          kind: "clip",
          localRef: localVideoRef(id),
          mime: extras.clip.type || "video/mp4",
          bytes: extras.clip.size,
        });
      }
      if (extras.keyFrame) {
        const blob = dataUrlToBlob(extras.keyFrame);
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
          value: value ?? null,
          confidence: next.confidence,
          validity: next.validity,
          method: next.method,
          invalidReason: next.invalidReason,
          feedback: next.feedback,
          durationMs: next.durationMs,
          modelVersion: next.modelVersion,
          details,
          geo: currentGeo(),
          media: media.length ? media : undefined,
        }),
      );
      const left = protocol.attempts - attempts.length - 1;
      setAssessmentId(newId);
      setPending(null);
      setManualValue("");
      setReach(NO_REACH);
      setError("");
      // The marks stay as they were, so the next attempt starts from the ready screen.
      setStep(left > 0 && next.method === "ai" && plan ? "capture" : "brief");
      const saved = media.length ? t("Attempt and media saved on this phone. Nothing was uploaded.") : t("Attempt saved on this device.");
      const message = left > 0 ? `${saved} ${t("{n} left.", { n: left })}` : saved;
      setNotice(message);
      toast.show(message, { successHaptic: true });
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? t("Could not save the local media: {why}", { why: saveError.message })
          : t("Could not save the local media on this phone."),
      );
    } finally {
      setSaving(false);
    }
  }

  const today = new Date().toLocaleDateString(localeOf(lang), { day: "numeric", month: "long", year: "numeric" });
  const announcement = `${athlete.name}, ${athlete.externalId}. ${t(protocol.name)}, ${t("attempt")} ${attempts.length + 1}. ${today}.`;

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
          plan={plan}
          full={full}
          attemptNumber={attempts.length + 1}
          onCamera={() => openCamera(null)}
          onFile={() => {
            setError("");
            fileInput.current?.click();
          }}
          onTimer={openTimer}
          onManual={() => beginManual()}
          onSeparate={
            assessmentId
              ? () => {
                  setAssessmentId(null);
                  setPending(null);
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
          openCamera(picked);
        }}
      />

      {step === "capture" && plan ? (
        <CaptureScreen
          plan={plan}
          title={t(protocol.name)}
          context={context}
          file={file}
          recordClip={!file}
          announcement={announcement}
          initialCalibration={calibration}
          resume={resume}
          progress={{
            attempt: attempts.length + 1,
            of: protocol.attempts,
            best: best?.value == null ? null : `${formatMeasurement(best.value, protocol)} ${protocol.code === "endurance" ? "" : t(protocol.unit)}`.trim(),
          }}
          onClose={() => {
            setFile(null);
            setStep("brief");
          }}
          onResult={onCaptured}
        />
      ) : null}

      {step === "timer" ? (
        <EnduranceTimer
          title={t(protocol.name)}
          distanceM={variant.distanceM ?? 800}
          onClose={() => setStep("brief")}
          onResult={onTimed}
        />
      ) : null}

      {step === "review" && pending ? (
        <Review
          protocol={protocol}
          pending={pending}
          athleteHeight={heightCm}
          athleteDob={athlete.dob}
          athleteSex={athlete.sex}
          manualValue={manualValue}
          reach={reach}
          saving={saving}
          onManual={setManualValue}
          onReach={setReach}
          onRetake={() => {
            setPending(null);
            setError("");
            if (pending.draft.details?.source === "file") setStep("brief");
            else if (pending.draft.method === "ai" && plan) openCamera(null);
            else if (pending.draft.method === "timer") openTimer();
            else setStep("brief");
          }}
          onManualInstead={
            pending.draft.method !== "manual"
              ? () => beginManual("Entered by the assessor after the measured attempt was set aside.")
              : undefined
          }
          onSave={(draft) => void save(draft, { keyFrame: pending.keyFrame, clip: pending.clip })}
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
            <>
              <div className="actions" style={{ marginTop: 20 }}>
                <Link className="btn btn-primary" href={`/report?id=${encodeURIComponent(assessmentId)}`}>
                  {t("Finish and open report")}
                </Link>
                <Link className="btn btn-ghost" href={catalogHref(athlete.id)}>
                  {t("Choose a test")}
                </Link>
              </div>
              <NextAthlete db={db} currentId={athlete.id} protocol={protocol} />
            </>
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
  attemptNumber,
  onCamera,
  onFile,
  onTimer,
  onManual,
  onSeparate,
}: {
  protocol: Protocol;
  plan: CapturePlan | null;
  full: boolean;
  attemptNumber: number;
  onCamera: () => void;
  onFile: () => void;
  onTimer: () => void;
  onManual: () => void;
  onSeparate?: () => void;
}) {
  const t = useT();
  const timed = protocol.capture === "timer";
  return (
    <div className="grid-2">
      <section>
        {plan ? (
          <div className="capture-brief">
            <SetupDiagram kind={plan.diagram} />
            <p className="capture-brief-place">{t(plan.placement)}</p>
          </div>
        ) : null}
        <div className="actions" style={{ marginTop: 20 }}>
          {full ? (
            <button className="btn btn-primary" type="button" disabled>
              {t("Session complete")}
            </button>
          ) : plan ? (
            <>
              <button className="btn btn-primary" type="button" onClick={onCamera}>
                {attemptNumber > 1 ? t("Attempt {n}: open camera", { n: attemptNumber }) : t("Open camera")}
              </button>
              <button className="btn btn-ghost" type="button" onClick={onFile}>
                {t("Analyse a video")}
              </button>
              <button className="btn btn-ghost" type="button" onClick={onManual}>
                {t("Enter manually")}
              </button>
            </>
          ) : timed ? (
            <>
              <button className="btn btn-primary" type="button" onClick={onTimer}>
                {t("Open the timer")}
              </button>
              <button className="btn btn-ghost" type="button" onClick={onManual}>
                {t("Enter manually")}
              </button>
            </>
          ) : (
            <button className="btn btn-primary" type="button" onClick={onManual}>
              {t("Enter result")}
            </button>
          )}
          {onSeparate ? (
            <button className="btn btn-ghost" type="button" onClick={onSeparate}>
              {t("Start a separate session")}
            </button>
          ) : null}
        </div>
        <div className="block">
          <p className="section-label">{t("Objective")}</p>
          <p>{t(protocol.objective)}</p>
        </div>
        <div className="block">
          <p className="section-label">{t("Instructions")}</p>
          <ol className="quiet-list">
            {protocol.procedure.map((item) => (
              <li key={item}>{t(item)}</li>
            ))}
          </ol>
        </div>
        {plan?.setup.length ? (
          <div className="block">
            <p className="section-label">{t("Camera setup")}</p>
            <ol className="quiet-list">
              {plan.setup.map((item) => (
                <li key={item}>{t(item)}</li>
              ))}
            </ol>
          </div>
        ) : null}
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
        {plan ? (
          <div className="block">
            <p className="section-label">{t("How the camera scores it")}</p>
            <p className="note">{t(protocol.framing)}</p>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function Review({
  protocol,
  pending,
  athleteHeight,
  athleteDob,
  athleteSex,
  manualValue,
  reach,
  saving,
  onManual,
  onReach,
  onRetake,
  onManualInstead,
  onSave,
  error,
}: {
  protocol: Protocol;
  pending: Pending;
  athleteHeight: number | null;
  athleteDob: string;
  athleteSex: "male" | "female";
  manualValue: string;
  reach: ReachEntry;
  saving: boolean;
  onManual: (value: string) => void;
  onReach: (value: ReachEntry) => void;
  onRetake: () => void;
  onManualInstead?: () => void;
  onSave: (draft: Draft) => void;
  error: string;
}) {
  const t = useT();
  const { draft, keyFrame, clip } = pending;
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState(protocol.invalid[0] ?? "Invalid attempt");
  const [clipUrl, setClipUrl] = useState<string | null>(null);
  const recapture = draft.validity === "recapture";
  const manual = draft.method === "manual";
  const reachEntry = manual && protocol.code === "vertical-jump";
  const low = draft.confidence != null && draft.confidence < CONFIDENCE_THRESHOLD;
  const events = draft.details?.events ?? [];
  const quality = draft.details?.quality ?? null;
  const missed = protocol.code === "sit-ups" ? notCounted(events) : null;
  const geo = currentGeo();

  useEffect(() => {
    if (!clip) return;
    const url = URL.createObjectURL(clip);
    setClipUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [clip]);

  const weightValue = protocol.code === "weight" ? Number(manualValue) : NaN;
  const bmi =
    protocol.code === "weight" && athleteHeight && Number.isFinite(weightValue) && weightValue > 0
      ? bmiReading(athleteHeight, weightValue, athleteDob, athleteSex)
      : null;
  const pair = reachEntry && reach.standing && reach.jump ? parseReachPair(reach.standing, reach.jump) : null;

  function commitDraft() {
    if (rejecting) {
      onSave({ ...draft, validity: "invalid", invalidReason: reason, feedback: "Assessor marked this attempt invalid." });
      return;
    }
    onSave(draft);
  }

  return (
    <section>
      <h2>{t("Result")}</h2>
      {reachEntry ? (
        <>
          <label className="field" style={{ maxWidth: 360 }}>
            <span className="field-label">{t("Standing reach (cm)")}</span>
            <input className="input" inputMode="decimal" value={reach.standing} onChange={(event) => onReach({ ...reach, standing: event.target.value })} autoFocus />
          </label>
          <label className="field" style={{ maxWidth: 360 }}>
            <span className="field-label">{t("Jump reach (cm)")}</span>
            <input className="input" inputMode="decimal" value={reach.jump} onChange={(event) => onReach({ ...reach, jump: event.target.value })} />
          </label>
          {pair && "value" in pair ? <p className="lede">{t("Score: {n} cm", { n: pair.value })}</p> : null}
        </>
      ) : manual ? (
        <label className="field" style={{ maxWidth: 360 }}>
          <span className="field-label">{protocol.code === "endurance" ? t("Finish time (min:sec)") : `${t("Value")} (${t(protocol.unit)})`}</span>
          <input className="input" inputMode={protocol.code === "endurance" ? "text" : "decimal"} value={manualValue} onChange={(event) => onManual(event.target.value)} autoFocus />
          {protocol.code === "endurance" ? <span className="field-hint">{t("For example 3:12.5, or total seconds such as 192.5.")}</span> : null}
          {protocol.code === "weight" ? <span className="field-hint">{t("Round to the nearest kilogram.")}</span> : null}
        </label>
      ) : (
        <p className="result-value" style={{ marginTop: 18 }}>
          {draft.value == null ? "—" : formatMeasurement(draft.value, protocol)}
          <span className="result-unit">{protocol.code === "endurance" ? "min:s" : t(protocol.unit)}</span>
        </p>
      )}
      <p style={{ marginTop: 14 }}>
        <span className={recapture ? "pill pill-warn" : draft.validity === "invalid" || rejecting ? "pill pill-bad" : "pill pill-good"}>
          {rejecting ? t("Invalid") : t(statusLabel(draft.validity))}
        </span>{" "}
        <span className="pill">{t(methodLabel(draft.method))}</span>{" "}
        {draft.details?.source === "file" ? <><span className="pill">{t("From a video")}</span>{" "}</> : null}
        {quality ? <span className={quality === "high" ? "pill pill-good" : quality === "low" ? "pill pill-warn" : "pill"}>{t(`Quality: ${quality}`)}</span> : null}
      </p>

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

      {bmi ? (
        <p className="note" style={{ marginTop: 14 }}>
          {t("BMI {bmi}", { bmi: bmi.bmi.toFixed(1) })} · {t(bmi.category)}
          {bmi.basis ? ` · ${t(bmi.basis)}` : ""}
        </p>
      ) : null}

      {keyFrame ? (
        <figure className="evidence">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={keyFrame} alt={t("Frame used for the result, with the measurement drawn on it")} />
        </figure>
      ) : null}

      {draft.confidence != null ? (
        <div style={{ marginTop: 18 }}>
          <p className="meta">
            {t("Capture quality")} {draft.confidence}/100
          </p>
          <div className={low ? "meter is-low" : "meter"}>
            <span style={{ width: `${draft.confidence}%` }} />
          </div>
          <p className="field-hint" style={{ marginTop: 8 }}>
            {t("Below {n} the app asks for a retake. This scores how well the camera saw the attempt, not the athlete.", { n: CONFIDENCE_THRESHOLD })}
          </p>
        </div>
      ) : null}

      {draft.feedback ? (
        <p className="note" style={{ marginTop: 18 }}>
          {rejecting ? t("Assessor marked this attempt invalid.") : t(draft.feedback)}
        </p>
      ) : null}
      {draft.invalidReason && !rejecting && draft.invalidReason !== draft.feedback ? <p className="note">{t(draft.invalidReason)}</p> : null}

      {events.length ? <Timeline events={events} /> : null}

      {clipUrl ? (
        <figure className="evidence">
          <video src={clipUrl} controls playsInline preload="metadata" />
          <figcaption className="field-hint">
            {t("Attempt video")} · {formatBytes(clip?.size ?? 0)} · {clip?.type.includes("mp4") ? "MP4" : "WebM"}
          </figcaption>
        </figure>
      ) : null}

      {rejecting ? (
        <label className="field" style={{ maxWidth: 420 }}>
          <span className="field-label">{t("Foul")}</span>
          <select className="input" value={reason} onChange={(event) => setReason(event.target.value)}>
            {protocol.invalid.map((item) => (
              <option key={item} value={item}>
                {t(item)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <p className="field-hint" style={{ marginTop: 16 }}>
        {manual ? t("Manual results are labelled Manual and carry no quality score.") : `${t("Model")} ${draft.modelVersion ?? "—"}.`}
        {geo ? ` ${t("Location")} ${formatGeo(geo)}.` : ""}
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="actions" style={{ marginTop: 22 }}>
        {recapture ? null : (
          <button className={saving ? "btn btn-primary is-busy" : "btn btn-primary"} type="button" onClick={commitDraft} disabled={saving}>
            {saving ? (
              <>
                <Spinner />
                {t("Saving…")}
              </>
            ) : rejecting ? (
              t("Save invalid attempt")
            ) : (
              t("Save attempt")
            )}
          </button>
        )}
        <button className="btn btn-ghost" type="button" onClick={onRetake} disabled={saving}>
          {t("Retake")}
        </button>
        {onManualInstead ? (
          <button className="btn btn-ghost" type="button" onClick={onManualInstead} disabled={saving}>
            {t("Enter manually")}
          </button>
        ) : null}
        {!manual && !recapture && protocol.invalid.length > 0 ? (
          <button className="btn btn-ghost" type="button" onClick={() => setRejecting((value) => !value)} disabled={saving}>
            {rejecting ? t("Keep the measured result") : t("Reject this attempt")}
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** Sit-ups the camera saw but did not count, grouped by reason, most common first. */
function notCounted(events: NonNullable<Draft["details"]>["events"]) {
  const tally = new Map<string, number>();
  for (const event of events) if (!event.ok) tally.set(event.label, (tally.get(event.label) ?? 0) + 1);
  if (!tally.size) return null;
  const reasons = [...tally.entries()].sort((a, b) => b[1] - a[1]);
  const total = reasons.reduce((sum, [, n]) => sum + n, 0);
  return { total, reasons, fix: SITUP_FIX[reasons[0][0]] ?? null };
}

function Timeline({ events }: { events: NonNullable<Draft["details"]>["events"] }) {
  const t = useT();
  const good = events.filter((event) => event.ok).length;
  const bad = events.length - good;
  return (
    <div className="block">
      <p className="section-label">
        {t("What the camera saw")} · {good} ✓{bad ? ` · ${bad} ✗` : ""}
      </p>
      <ol className="timeline">
        {events.slice(0, 80).map((event, index) => (
          <li key={`${event.t}-${index}`} className={event.ok ? "is-ok" : "is-bad"}>
            <span className="timeline-t">{(event.t / 1000).toFixed(2)} s</span>
            <span>{t(event.label)}</span>
            {event.value != null ? <span className="timeline-v">{event.value}</span> : null}
          </li>
        ))}
      </ol>
    </div>
  );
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
                {attempt.id === bestId ? ` · ${t("Best")}` : ""}
              </td>
              <td>
                {t(statusLabel(attempt.validity))}
                {attempt.invalidReason ? ` · ${t(attempt.invalidReason)}` : ""}
              </td>
              <td>{t(methodLabel(attempt.method))}</td>
              <td>{mediaByAttempt[attempt.id] ? <LocalVideoButton mediaId={mediaByAttempt[attempt.id]} /> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** After the last attempt: athletes who can do this test and have no result for it yet. */
function NextAthlete({ db, currentId, protocol }: { db: DB; currentId: string; protocol: Protocol }) {
  const t = useT();
  const waiting = db.athletes.filter(
    (athlete) => athlete.id !== currentId && canCapture(consentFor(db, athlete.id)) && latestValue(db, athlete.id, protocol.code) == null,
  );
  return (
    <div className="block">
      <p className="section-label">{t("Next athlete")}</p>
      {waiting.length === 0 ? (
        <p className="note">{t("Every athlete with consent has a result for this test.")}</p>
      ) : (
        <div className="list-sheet">
          {waiting.map((athlete, index) => (
            <Link key={athlete.id} href={sessionHref(athlete.id, protocol.code)} className={index === waiting.length - 1 ? "list-row" : "list-row has-rule"}>
              <span className="list-avatar list-avatar-soft" aria-hidden="true">
                {athlete.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="list-copy">
                <strong>{athlete.name}</strong>
                <span className="meta">{athlete.externalId}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
