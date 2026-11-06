"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Recorder } from "@/components/Recorder";
import { Screen } from "@/components/Screen";
import { saveAttempt } from "@/lib/actions";
import {
  allowsManualEntry,
  CONFIDENCE_THRESHOLD,
  deviceLabel,
  formatMeasurement,
  getProtocol,
  parseMeasurement,
  pickBest,
  resolveVariant,
  scoringLabel,
  statusLabel,
} from "@/lib/domain";
import { draftFromLive, recordMode, recordWindowMs } from "@/lib/measure";
import { attemptsFor, canCapture, consentFor, resumableAssessment } from "@/lib/select";
import { useStore } from "@/lib/store";
import type { Draft, Protocol } from "@/lib/types";

const CHECKS = [
  ["athlete", "Athlete is in frame"],
  ["body", "Full body is visible"],
  ["angle", "Camera angle matches the protocol"],
  ["light", "Lighting is even"],
  ["marks", "Required markings are visible"],
] as const;

type CheckId = (typeof CHECKS)[number][0];
type Step = "brief" | "checks" | "capture" | "review";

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
  const booted = useRef(false);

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
      router.replace(`/athletes/${athlete.id}`);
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
        mediaId: next.method === "ai" ? crypto.randomUUID() : null,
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
        <Brief
          protocol={protocol}
          full={full}
          filmed={filmed}
          onNext={() => {
            setError("");
            if (filmed) setStep("checks");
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
          manualValue={manualValue}
          onManual={setManualValue}
          onRetake={() => {
            setDraft(null);
            setError("");
            setStep(filmed ? "capture" : "brief");
          }}
          onManualInstead={
            allowsManualEntry(protocol.code)
              ? () => {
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
  manualValue,
  onManual,
  onRetake,
  onManualInstead,
  onSave,
  error,
}: {
  protocol: Protocol;
  draft: Draft;
  manualValue: string;
  onManual: (value: string) => void;
  onRetake: () => void;
  onManualInstead?: () => void;
  onSave: (draft: Draft) => void;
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
          <button className="btn btn-primary" type="button" onClick={commitDraft}>
            {rejecting ? "Save invalid attempt" : "Save attempt"}
          </button>
        )}
        <button className="btn btn-ghost" type="button" onClick={onRetake}>
          Retake
        </button>
        {!manual && onManualInstead ? (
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
            {statusLabel(attempt.validity)} · {attempt.method === "ai" ? "AI" : "Manual"}
            {attempt.confidence != null ? ` · ${attempt.confidence}` : ""}
            {attempt.invalidReason ? ` · ${attempt.invalidReason}` : ""}
          </p>
        </article>
      ))}
    </div>
  );
}
