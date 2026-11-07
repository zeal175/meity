"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { Logo } from "@/components/Icons";
import { LocalVideoButton } from "@/components/LocalVideo";
import { Screen } from "@/components/Screen";
import {
  ageGroupLabel,
  ageYears,
  bodyMassIndex,
  formatDob,
  formatMeasurement,
  formatWhen,
  getProtocol,
  ageGroup,
  methodLabel,
  pickBest,
  statusLabel,
} from "@/lib/domain";
import { attemptsFor } from "@/lib/select";
import { useStore } from "@/lib/store";

export default function ReportPage() {
  return (
    <Suspense fallback={<Screen><p className="kicker">AthleteVision</p></Screen>}>
      <ReportBody />
    </Suspense>
  );
}

function ReportBody() {
  const search = useSearchParams();
  const assessmentId = search.get("id") ?? "";
  const { db } = useStore();
  const assessment = db?.assessments.find((item) => item.id === assessmentId);
  const athlete = db?.athletes.find((item) => item.id === assessment?.athleteId);
  const protocol = assessment ? getProtocol(assessment.testCode) : undefined;

  useEffect(() => {
    document.title = athlete && protocol ? `${protocol.name} report · AthleteVision` : "Report · AthleteVision";
  }, [athlete, protocol]);

  return (
    <Screen>
      {!assessment || !athlete || !protocol || !db ? (
        <p>This report is not on this device.</p>
      ) : (
        <Report assessmentId={assessment.id} />
      )}
    </Screen>
  );
}

function Report({ assessmentId }: { assessmentId: string }) {
  const { db } = useStore();
  if (!db) return null;
  const assessment = db.assessments.find((item) => item.id === assessmentId);
  const athlete = db.athletes.find((item) => item.id === assessment?.athleteId);
  const protocol = assessment ? getProtocol(assessment.testCode) : undefined;
  if (!assessment || !athlete || !protocol) return null;

  const attempts = attemptsFor(db, assessment.id);
  const best = pickBest(attempts, protocol.higherIsBetter);
  const history = db.assessments
    .filter((item) => item.athleteId === athlete.id && item.id !== assessment.id)
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const heightBest = pickBest(
    db.assessments
      .filter((item) => item.athleteId === athlete.id && item.testCode === "height")
      .flatMap((item) => attemptsFor(db, item.id)),
    true,
  );
  const weightBest = pickBest(
    db.assessments
      .filter((item) => item.athleteId === athlete.id && item.testCode === "weight")
      .flatMap((item) => attemptsFor(db, item.id)),
    true,
  );
  const bmi =
    heightBest?.value != null && weightBest?.value != null
      ? bodyMassIndex(heightBest.value, weightBest.value)
      : null;

  return (
    <article className="report">
      <div className="report-head">
        <div>
          <div className="brand" style={{ marginBottom: 28 }}>
            <Logo />
            AthleteVision
          </div>
          <p className="kicker">Assessment report</p>
          <h1>{athlete.name}</h1>
          <p className="lede">
            {protocol.name} · {assessment.variantLabel}
          </p>
        </div>
        <button className="btn btn-ghost no-print" type="button" onClick={() => window.print()}>
          Print
        </button>
      </div>

      <div className="facts block">
        <p>
          <span>Athlete ID</span>
          {athlete.externalId}
        </p>
        <p>
          <span>Date of birth</span>
          {formatDob(athlete.dob)} · {ageYears(athlete.dob)} yrs · {ageGroupLabel(ageGroup(athlete.dob))}
        </p>
        <p>
          <span>Sex</span>
          {athlete.sex === "female" ? "Female" : "Male"}
        </p>
        <p>
          <span>Organisation</span>
          {athlete.organisation}
        </p>
        <p>
          <span>BMI</span>
          {bmi == null ? "Needs height and weight" : bmi.toFixed(1)}
        </p>
        <p>
          <span>Assessor</span>
          {assessment.assessorName}
        </p>
        <p>
          <span>Recorded</span>
          {formatWhen(assessment.capturedAt)}
        </p>
        <p>
          <span>Device</span>
          {assessment.deviceInfo}
        </p>
        <p>
          <span>Sync</span>
          On this device, not uploaded
        </p>
      </div>

      <section className="block">
        <p className="section-label">Best valid score</p>
        <p className="result-value">
          {best && best.value != null ? formatMeasurement(best.value, protocol) : "—"}
          <span className="result-unit">{protocol.unit}</span>
        </p>
        <p className="note" style={{ marginTop: 14 }}>
          {attempts.some((attempt) => attempt.method === "demo")
            ? "Demonstration data only: this score is synthetic and is not an athlete measurement."
            : `${protocol.higherIsBetter ? "Higher is better." : "Faster is better."} Invalid attempts stay on the record and do not take the best score.`}
        </p>
      </section>

      <section className="block">
        <h2>Attempts</h2>
        <div className="stack" style={{ marginTop: 8 }}>
          {attempts.map((attempt) => (
            <article key={attempt.id} className="attempt">
              <div className="attempt-top">
                <strong>Attempt {attempt.index}</strong>
                <span className={attempt.validity === "valid" ? "pill pill-good" : attempt.validity === "invalid" ? "pill pill-bad" : "pill pill-warn"}>
                  {statusLabel(attempt.validity)}
                  {attempt.id === best?.id ? " · Best" : ""}
                </span>
              </div>
              <p className="attempt-value">
                {attempt.value == null ? "—" : `${formatMeasurement(attempt.value, protocol)} ${protocol.unit}`}
              </p>
              <p className="meta">
                {methodLabel(attempt.method)}
                {attempt.confidence != null ? ` · confidence ${attempt.confidence}` : ""}
                {attempt.modelVersion ? ` · ${attempt.modelVersion}` : ""}
              </p>
              {attempt.invalidReason || attempt.feedback ? (
                <p className="note" style={{ marginTop: 8 }}>
                  {attempt.invalidReason || attempt.feedback}
                </p>
              ) : null}
              {(() => {
                const media = db.media.find((item) => item.attemptId === attempt.id);
                return media ? <LocalVideoButton mediaId={media.id} /> : null;
              })()}
            </article>
          ))}
        </div>
      </section>

      <section className="block">
        <h2>Other results for this athlete</h2>
        {history.length === 0 ? (
          <p className="note" style={{ marginTop: 12 }}>
            No other assessments yet.
          </p>
        ) : (
          <div className="stack" style={{ marginTop: 8 }}>
            {history.map((item) => {
              const itemProtocol = getProtocol(item.testCode);
              const itemBest = itemProtocol
                ? pickBest(attemptsFor(db, item.id), itemProtocol.higherIsBetter)
                : null;
              return (
                <Link key={item.id} href={`/report?id=${encodeURIComponent(item.id)}`} className="person no-print">
                  <div>
                    <strong>{itemProtocol?.name}</strong>
                    <p className="meta">{formatWhen(item.capturedAt)}</p>
                  </div>
                  <span className="meta">
                    {itemBest && itemProtocol && itemBest.value != null
                      ? `${itemBest.method === "demo" ? `${methodLabel(itemBest.method)} · ` : ""}${formatMeasurement(itemBest.value, itemProtocol)} ${itemProtocol.unit}`
                      : "No valid score"}
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <p className="note" style={{ marginTop: 48 }}>
        This report is a fitness assessment record. It is not a medical opinion. Video for these attempts was not
        uploaded.
      </p>
    </article>
  );
}
