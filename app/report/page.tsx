"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { Evidence } from "@/components/Evidence";
import { Logo } from "@/components/Icons";
import { BrandKicker, Screen } from "@/components/Screen";
import { bmiReading } from "@/lib/bmi";
import {
  ageGroup,
  ageGroupLabel,
  ageYears,
  formatDob,
  formatMeasurement,
  formatResult,
  formatWhen,
  getProtocol,
  latestValue,
  methodLabel,
  pickBest,
  statusLabel,
} from "@/lib/domain";
import { formatGeo } from "@/lib/geo";
import { localeOf, useI18n, useT } from "@/lib/i18n";
import { printDocument } from "@/lib/native";
import { canAccessAthlete } from "@/lib/role";
import { attemptsFor, canCapture, consentFor } from "@/lib/select";
import { useStore } from "@/lib/store";
import type { Attempt, AttemptEvent } from "@/lib/types";

export default function ReportPage() {
  return (
    <Suspense fallback={<Screen><BrandKicker /></Screen>}>
      <ReportBody />
    </Suspense>
  );
}

function ReportBody() {
  const search = useSearchParams();
  const assessmentId = search.get("id") ?? "";
  const { db } = useStore();
  const t = useT();
  const assessment = db?.assessments.find((item) => item.id === assessmentId);
  const athlete = db?.athletes.find((item) => item.id === assessment?.athleteId);
  const protocol = assessment ? getProtocol(assessment.testCode) : undefined;

  useEffect(() => {
    document.title =
      athlete && protocol
        ? `${t(protocol.name)} · ${t("Report")} · ${t("AthleteVision")}`
        : `${t("Report")} · ${t("AthleteVision")}`;
  }, [athlete, protocol, t]);

  const allowed = db && assessment ? canAccessAthlete(db, assessment.athleteId) : false;

  return (
    <Screen>
      {!assessment || !athlete || !protocol || !db ? (
        db ? <p>{t("This report is not on this device.")}</p> : null
      ) : !allowed ? (
        <p>{t("You can only open your own reports in athlete mode.")}</p>
      ) : (
        <Report assessmentId={assessment.id} />
      )}
    </Screen>
  );
}

function Report({ assessmentId }: { assessmentId: string }) {
  const { db } = useStore();
  const { t, lang } = useI18n();
  const locale = localeOf(lang);
  if (!db) return null;
  const assessment = db.assessments.find((item) => item.id === assessmentId);
  const athlete = db.athletes.find((item) => item.id === assessment?.athleteId);
  const protocol = assessment ? getProtocol(assessment.testCode) : undefined;
  if (!assessment || !athlete || !protocol) return null;

  const attempts = attemptsFor(db, assessment.id);
  const best = pickBest(attempts, protocol.higherIsBetter);
  const demo = attempts.some((attempt) => attempt.method === "demo");
  const allowed = canCapture(consentFor(db, athlete.id));
  const history = db.assessments
    .filter((item) => item.athleteId === athlete.id && item.id !== assessment.id)
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const heightCm = latestValue(db, athlete.id, "height");
  const weightKg = latestValue(db, athlete.id, "weight");
  const bmi = heightCm != null && weightKg != null ? bmiReading(heightCm, weightKg, athlete.dob, athlete.sex) : null;
  const geo = (best ?? attempts[attempts.length - 1])?.geo ?? null;

  return (
    <article className="report">
      <div className="report-head">
        <div className="report-intro">
          <div className="brand card-brand">
            <Logo size={32} />
            {t("AthleteVision")}
          </div>
          <p className="kicker">{t("Assessment report")}</p>
          <h1>{athlete.name}</h1>
          <p className="lede">
            {t(protocol.name)} · {t(assessment.variantLabel)}
          </p>
        </div>
        <div className="actions report-actions no-print">
          <div className="report-actions-row">
            <button
              className="btn btn-ghost"
              type="button"
              onClick={() => void printDocument(`AthleteVision ${athlete.externalId} ${protocol.name}`)}
            >
              {t("Print or save PDF")}
            </button>
            <Link className="btn btn-ghost" href={`/athletes/card?id=${encodeURIComponent(athlete.id)}`}>
              {t("Report card")}
            </Link>
          </div>
          {allowed ? (
            <Link
              className="btn btn-primary"
              href={`/assess/session?athleteId=${encodeURIComponent(athlete.id)}&testCode=${encodeURIComponent(protocol.code)}`}
            >
              {t("Test again")}
            </Link>
          ) : null}
        </div>
      </div>

      <div className="facts block">
        <p>
          <span>{t("Athlete ID")}</span>
          {athlete.externalId}
        </p>
        <p>
          <span>{t("Date of birth")}</span>
          {formatDob(athlete.dob, locale)} · {t("{n} yrs", { n: ageYears(athlete.dob) })} ·{" "}
          {t(ageGroupLabel(ageGroup(athlete.dob)))}
        </p>
        <p>
          <span>{t("Sex")}</span>
          {athlete.sex === "female" ? t("Female") : t("Male")}
        </p>
        <p>
          <span>{t("School or academy")}</span>
          {athlete.organisation}
        </p>
        <p>
          <span>{t("BMI")}</span>
          {bmi == null ? t("Needs height and weight") : `${bmi.bmi.toFixed(1)} · ${t(bmi.category)}`}
        </p>
        <p>
          <span>{t("Assessor")}</span>
          {assessment.assessorName}
        </p>
        <p>
          <span>{t("Recorded")}</span>
          {formatWhen(assessment.capturedAt, locale)}
        </p>
        <p>
          <span>{t("Location")}</span>
          {geo ? formatGeo(geo) : t("Not recorded")}
        </p>
        <p>
          <span>{t("Device")}</span>
          {assessment.deviceInfo}
        </p>
        <p>
          <span>{t("Sync")}</span>
          {assessment.syncStatus === "synced"
            ? t("Synced on device (no upload)")
            : t("On this device, not uploaded")}
        </p>
      </div>

      <section className="block">
        <p className="section-label">{t("Best valid score")}</p>
        <p className="result-value">
          {best && best.value != null ? formatMeasurement(best.value, protocol) : "—"}
          {protocol.code === "endurance" ? null : <span className="result-unit">{t(protocol.unit)}</span>}
        </p>
        <p className="note" style={{ marginTop: 14 }}>
          {demo
            ? t("Demonstration data only: this score is synthetic and is not an athlete measurement.")
            : `${protocol.higherIsBetter ? t("Higher is better.") : t("Faster is better.")} ${t("Invalid attempts stay on the record and do not take the best score.")}`}
        </p>
      </section>

      <section className="block">
        <h2>{t("Attempts")}</h2>
        <div className="stack" style={{ marginTop: 8 }}>
          {attempts.map((attempt) => (
            <AttemptRecord
              key={attempt.id}
              attempt={attempt}
              isBest={attempt.id === best?.id}
              value={attempt.value == null ? "—" : formatResult(attempt.value, protocol, t)}
              media={db.media.filter((item) => item.attemptId === attempt.id)}
            />
          ))}
        </div>
      </section>

      <section className="block no-print">
        <h2>{t("Other results for this athlete")}</h2>
        {history.length === 0 ? (
          <p className="note" style={{ marginTop: 12 }}>
            {t("No other assessments yet.")}
          </p>
        ) : (
          <div className="stack" style={{ marginTop: 8 }}>
            {history.map((item) => {
              const itemProtocol = getProtocol(item.testCode);
              const itemBest = itemProtocol ? pickBest(attemptsFor(db, item.id), itemProtocol.higherIsBetter) : null;
              return (
                <Link key={item.id} href={`/report?id=${encodeURIComponent(item.id)}`} className="person">
                  <div>
                    <strong>{itemProtocol ? t(itemProtocol.name) : item.testCode}</strong>
                    <p className="meta">{formatWhen(item.capturedAt, locale)}</p>
                  </div>
                  <span className="meta">
                    {itemBest && itemProtocol && itemBest.value != null
                      ? `${itemBest.method === "demo" ? `${t(methodLabel(itemBest.method))} · ` : ""}${formatResult(itemBest.value, itemProtocol, t)}`
                      : t("No valid score")}
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      <p className="note" style={{ marginTop: 48 }}>
        {t("This report is a fitness assessment record. It is not a medical opinion. Attempt videos stay on this phone.")}
      </p>
    </article>
  );
}

function AttemptRecord({
  attempt,
  isBest,
  value,
  media,
}: {
  attempt: Attempt;
  isBest: boolean;
  value: string;
  media: import("@/lib/types").Media[];
}) {
  const t = useT();
  const events = attempt.details?.events ?? [];
  const quality = attempt.details?.quality ?? null;
  const fromFile = attempt.details?.source === "file";
  return (
    <article className="attempt">
      <div className="attempt-top">
        <strong>{t("Attempt {n}", { n: attempt.index })}</strong>
        <span
          className={
            attempt.validity === "valid" ? "pill pill-good" : attempt.validity === "invalid" ? "pill pill-bad" : "pill pill-warn"
          }
        >
          {t(statusLabel(attempt.validity))}
          {isBest ? ` · ${t("Best")}` : ""}
        </span>
      </div>
      <p className="attempt-value">{value}</p>
      <p className="meta">
        {t(methodLabel(attempt.method))}
        {fromFile ? ` · ${t("Uploaded video")}` : ""}
        {quality ? ` · ${t("Quality: {q}", { q: t(quality) })}` : ""}
        {attempt.confidence != null ? ` · ${t("Confidence {n}", { n: attempt.confidence })}` : ""}
        {attempt.modelVersion ? ` · ${attempt.modelVersion}` : ""}
      </p>
      {attempt.invalidReason ? (
        <p className="note" style={{ marginTop: 8 }}>
          {t(attempt.invalidReason)}
        </p>
      ) : null}
      {attempt.feedback ? (
        <p className="note" style={{ marginTop: 8 }}>
          {t(attempt.feedback)}
        </p>
      ) : null}
      {events.length ? <Timeline events={events} /> : null}
      <Evidence media={media} />
    </article>
  );
}

const TIMELINE_LIMIT = 60;

/** What the analyzer saw, in order: reps and fouls, take-off and landing, touches and splits. */
function Timeline({ events }: { events: AttemptEvent[] }) {
  const t = useT();
  const shown = events.slice(0, TIMELINE_LIMIT);
  return (
    <details className="report-events no-print">
      <summary>{events.length === 1 ? t("1 event") : t("{n} events", { n: events.length })}</summary>
      <ol className="timeline">
        {shown.map((event, index) => (
          <li key={`${event.t}-${index}`} className={event.ok ? "is-ok" : "is-bad"}>
            <span className="timeline-t">{t("{s} s", { s: (event.t / 1000).toFixed(2) })}</span>
            <span>{t(event.label)}</span>
            {event.value != null ? <span className="timeline-v">{event.value}</span> : null}
          </li>
        ))}
      </ol>
      {events.length > shown.length ? (
        <p className="meta">{t("{n} more not shown.", { n: events.length - shown.length })}</p>
      ) : null}
    </details>
  );
}
