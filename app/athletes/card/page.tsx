"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo } from "react";
import { Evidence } from "@/components/Evidence";
import { Logo } from "@/components/Icons";
import { BrandKicker, Screen } from "@/components/Screen";
import { bmiReading } from "@/lib/bmi";
import {
  ageGroup,
  ageGroupLabel,
  ageYears,
  formatDay,
  formatDob,
  formatResult,
  getProtocol,
  methodLabel,
} from "@/lib/domain";
import { formatGeo } from "@/lib/geo";
import { localeOf, useI18n, useT } from "@/lib/i18n";
import { printDocument } from "@/lib/native";
import {
  BANDS,
  BATTERY,
  MIN_COHORT,
  midParentalHeight,
  resultIndex,
  standingFor,
  type Band,
  type Standing,
  type TestResult,
} from "@/lib/norms";
import { useStore } from "@/lib/store";
import type { TestCode } from "@/lib/types";

export default function ReportCardPage() {
  return (
    <Suspense fallback={<Screen><BrandKicker /></Screen>}>
      <CardBody />
    </Suspense>
  );
}

function CardBody() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  const { db } = useStore();
  const t = useT();
  const athlete = db?.athletes.find((item) => item.id === id);

  useEffect(() => {
    document.title = athlete
      ? `${athlete.name} · ${t("Report card")} · ${t("AthleteVision")}`
      : `${t("Report card")} · ${t("AthleteVision")}`;
  }, [athlete, t]);

  return (
    <Screen>
      {db && athlete ? <Card athleteId={athlete.id} /> : db ? <p>{t("This athlete is not on this device.")}</p> : null}
    </Screen>
  );
}

const BAND_CLASS: Record<Band, string> = {
  "High potential": "band band-high",
  Promising: "band band-promising",
  Emerging: "band band-emerging",
};

function Card({ athleteId }: { athleteId: string }) {
  const { db } = useStore();
  const { t, lang } = useI18n();
  const locale = localeOf(lang);
  const index = useMemo(() => (db ? resultIndex(db) : null), [db]);
  if (!db || !index) return null;
  const athlete = db.athletes.find((item) => item.id === athleteId);
  if (!athlete) return null;

  const results = index.get(athlete.id) ?? new Map<TestCode, TestResult>();
  const list = [...results.values()];
  const height = results.get("height");
  const weight = results.get("weight");
  const heightProtocol = getProtocol("height");
  const weightProtocol = getProtocol("weight");
  const bmiDate =
    height && weight
      ? new Date(Math.max(Date.parse(height.assessment.capturedAt), Date.parse(weight.assessment.capturedAt)))
      : null;
  const bmi = height && weight && bmiDate ? bmiReading(height.value, weight.value, athlete.dob, athlete.sex, bmiDate) : null;
  const target = midParentalHeight(athlete);
  const reportedParents = athlete.motherHeightSource === "reported" || athlete.fatherHeightSource === "reported";
  const days = list.map((item) => item.assessment.capturedAt).sort();
  const firstDay = days.length ? formatDay(days[0], locale) : null;
  const lastDay = days.length ? formatDay(days[days.length - 1], locale) : null;
  const assessors = [...new Set(list.map((item) => item.assessment.assessorName).filter(Boolean))];
  const demo = list.some((item) => item.attempt.method === "demo");
  const frames = BATTERY.flatMap((code) => {
    const result = results.get(code);
    if (!result) return [];
    const media = db.media.filter((item) => item.attemptId === result.attempt.id && item.kind === "still");
    return media.length ? [{ code, result, media }] : [];
  });

  return (
    <article className="report card-sheet">
      <header className="card-head">
        <div>
          <div className="brand card-brand">
            <Logo />
            {t("AthleteVision")}
          </div>
          <p className="kicker">{t("Athlete report card")}</p>
          <h1>{athlete.name}</h1>
          <p className="lede">
            {t(ageGroupLabel(ageGroup(athlete.dob)))} · {t("{n} yrs", { n: ageYears(athlete.dob) })} ·{" "}
            {athlete.sex === "female" ? t("Female") : t("Male")}
          </p>
        </div>
        <div className="actions no-print">
          <button
            className="btn btn-primary"
            type="button"
            onClick={() => void printDocument(`AthleteVision ${athlete.externalId} ${athlete.name}`)}
          >
            {t("Print or save PDF")}
          </button>
          <Link className="btn btn-ghost" href={`/athletes/detail?id=${encodeURIComponent(athlete.id)}`}>
            {t("Athlete profile")}
          </Link>
        </div>
      </header>

      <div className="card-id">
        <p>
          <span>{t("Athlete ID")}</span>
          {athlete.externalId}
        </p>
        <p>
          <span>{t("Date of birth")}</span>
          {formatDob(athlete.dob, locale)}
        </p>
        <p>
          <span>{t("School or academy")}</span>
          {athlete.organisation || "—"}
        </p>
        <p>
          <span>{t("Guardian")}</span>
          {athlete.guardianName || t("Not recorded")}
        </p>
        <p>
          <span>{t("Tests done")}</span>
          {t("{n} of {total}", { n: list.length, total: BATTERY.length })}
        </p>
        <p>
          <span>{t("Assessed")}</span>
          {firstDay == null ? "—" : firstDay === lastDay ? firstDay : `${firstDay} – ${lastDay}`}
        </p>
      </div>

      {demo ? (
        <p className="note card-warning">
          {t("Demonstration data only: these scores are synthetic and are not athlete measurements.")}
        </p>
      ) : null}

      <section className="block card-section">
        <h2>{t("Body")}</h2>
        <div className="card-body">
          <div className="card-stat">
            <span className="card-stat-label">{t("Height")}</span>
            <strong className="card-stat-value">
              {height && heightProtocol ? formatResult(height.value, heightProtocol, t) : t("Not measured")}
            </strong>
          </div>
          <div className="card-stat">
            <span className="card-stat-label">{t("Weight")}</span>
            <strong className="card-stat-value">
              {weight && weightProtocol ? formatResult(weight.value, weightProtocol, t) : t("Not measured")}
            </strong>
          </div>
          <div className="card-stat">
            <span className="card-stat-label">{t("BMI")}</span>
            <strong className="card-stat-value">{bmi ? bmi.bmi.toFixed(1) : "—"}</strong>
            <span className="meta">{bmi ? t(bmi.category) : t("Needs height and weight")}</span>
            {bmi?.basis ? <span className="meta">{t(bmi.basis)}</span> : null}
          </div>
          <div className="card-stat">
            <span className="card-stat-label">{t("Mid-parental height")}</span>
            <strong className="card-stat-value">
              {target ? t("{cm} ± {r} cm", { cm: target.cm.toFixed(1), r: target.rangeCm }) : "—"}
            </strong>
            <span className="meta">
              {target
                ? reportedParents
                  ? t("Indicative only, from reported parent heights")
                  : t("Indicative only")
                : t("Needs both parents' heights")}
            </span>
          </div>
        </div>
      </section>

      <section className="block card-section">
        <h2>{t("Test battery")}</h2>
        <table className="card-table">
          <thead>
            <tr>
              <th scope="col">{t("Test")}</th>
              <th scope="col">{t("Best result")}</th>
              <th scope="col">{t("Standing")}</th>
              <th scope="col">{t("Method")}</th>
              <th scope="col">{t("Recorded")}</th>
            </tr>
          </thead>
          <tbody>
            {BATTERY.map((code, position) => {
              const protocol = getProtocol(code);
              if (!protocol) return null;
              const result = results.get(code);
              const standing = result ? standingFor(db, index, athlete, code) : null;
              const quality = result?.attempt.details?.quality ?? null;
              return (
                <tr key={code} className={result ? undefined : "is-empty"}>
                  <th scope="row">
                    <span className="card-num">{position + 1}</span>
                    {t(protocol.name)}
                    {result ? <span className="meta">{t(result.assessment.variantLabel)}</span> : null}
                  </th>
                  <Cell label={t("Best result")}>
                    {result ? <strong className="card-value">{formatResult(result.value, protocol, t)}</strong> : <span className="meta">{t("Not tested")}</span>}
                  </Cell>
                  <Cell label={t("Standing")}>
                    {code === "height" || code === "weight" ? (
                      <span className="meta">{result ? t("Not ranked") : "—"}</span>
                    ) : (
                      <StandingCell standing={standing} />
                    )}
                  </Cell>
                  <Cell label={t("Method")}>
                    {result ? (
                      <>
                        {t(methodLabel(result.attempt.method))}
                        {quality ? <span className="meta">{t("Quality: {q}", { q: t(quality) })}</span> : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </Cell>
                  <Cell label={t("Recorded")}>
                    {result ? (
                      <>
                        {formatDay(result.assessment.capturedAt, locale)}
                        {result.attempt.geo ? <span className="meta">{formatGeo(result.attempt.geo)}</span> : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </Cell>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {frames.length ? (
        <section className="block card-section card-frames-section">
          <h2>{t("Key frames")}</h2>
          <div className="card-frames">
            {frames.map(({ code, result, media }) => (
              <Evidence
                key={code}
                media={media}
                video={false}
                caption={`${t(result.protocol.name)} · ${formatResult(result.value, result.protocol, t)}`}
              />
            ))}
          </div>
        </section>
      ) : null}

      <section className="card-notes">
        <p>
          {t(
            "Each result is the best valid attempt of the latest session of that test. Invalid attempts stay on the record and never count.",
          )}
        </p>
        <p>
          {t(
            "Standing compares this athlete with athletes of the same sex and age tested on this device: the percentile is the share with a lower result (a slower time, for timed tests), ties counted as half. It is shown once {min} athletes are in the group; a smaller group is widened to one year either side. The SAI handbook has no norm tables, so these are local comparisons, not national norms.",
            { min: MIN_COHORT },
          )}
        </p>
        <p>
          {t("Bands: {high} from {a}, {mid} from {b}, {low} below {b}.", {
            high: t(BANDS[0].label),
            a: BANDS[0].min,
            mid: t(BANDS[1].label),
            b: BANDS[1].min,
            low: t(BANDS[2].label),
          })}
        </p>
        <p>
          {t(
            "Mid-parental height is a rough guide to adult height from the parents' heights. It is indicative only and is not a selection criterion.",
          )}
        </p>
        <p>{t("This report card is a fitness assessment record. It is not a medical opinion.")}</p>
      </section>

      <footer className="card-sign">
        <p>
          <span>{t("Assessor")}</span>
          {assessors.join(", ") || "—"}
        </p>
        <p className="sign-line">{t("Signature")}</p>
        <p className="sign-line">{t("Date")}</p>
      </footer>
    </article>
  );
}

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <td data-label={label}>
      <div>{children}</div>
    </td>
  );
}

function StandingCell({ standing }: { standing: Standing | null }) {
  const t = useT();
  if (!standing) return <span className="meta">—</span>;
  if (standing.percentile == null || !standing.band) {
    return <span className="meta">{t("Too few to compare ({n} of {min})", { n: standing.n, min: MIN_COHORT })}</span>;
  }
  return (
    <>
      <span className={BAND_CLASS[standing.band]}>{t(standing.band)}</span>
      <span className="card-pct">{t("Percentile {p}", { p: standing.percentile })}</span>
      <span className="meta">
        {standing.basis === "age"
          ? t("{n} athletes, same age", { n: standing.n })
          : t("{n} athletes, age ±1", { n: standing.n })}
      </span>
    </>
  );
}
