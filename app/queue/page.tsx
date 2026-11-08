"use client";

import Link from "next/link";
import { useEffect } from "react";
import { IconChevron } from "@/components/Icons";
import { LanguageSwitch, Screen, ThemeSwitch } from "@/components/Screen";
import { formatWhen, getProtocol } from "@/lib/domain";
import { localeOf, useI18n } from "@/lib/i18n";
import { useStore } from "@/lib/store";

export default function QueuePage() {
  const { db } = useStore();
  const { t, lang } = useI18n();

  useEffect(() => {
    document.title = `${t("Queue")} · AthleteVision`;
  }, [t]);

  const sorted = db
    ? [...db.assessments].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))
    : [];
  const featured = sorted[0];
  const rest = sorted.slice(1);

  return (
    <Screen>
      {db ? (
        <>
          <section className="hero hero-compact">
            <div className="hero-top">
              <div>
                <p className="hero-kicker">{t("On this device")}</p>
                <h1 className="hero-title">{t("Activity")}</h1>
              </div>
              <div className="hero-tools">
                <ThemeSwitch />
                <LanguageSwitch />
              </div>
            </div>
            <div className="hero-tabs" role="tablist" aria-label={t("Queue")}>
              <span className="hero-tab is-on">{t("Past")}</span>
              <span className="hero-tab">
                {db.media.length === 1 ? t("1 saved video.") : t("{n} saved videos.", { n: db.media.length })}
              </span>
            </div>
          </section>

          <div className="hub-body">
            <p className="hub-note">
              {t("Every result below is stored on this device. Cloud sync is not connected, so nothing here has been uploaded. Videos stay on the phone.")}
            </p>

            {sorted.length === 0 ? (
              <p className="note">{t("The queue is empty.")}</p>
            ) : (
              <>
                {featured ? (
                  <FeaturedCard
                    assessmentId={featured.id}
                    name={db.athletes.find((item) => item.id === featured.athleteId)?.name ?? t("Unknown")}
                    testName={getProtocol(featured.testCode) ? t(getProtocol(featured.testCode)!.name) : featured.testCode}
                    when={formatWhen(featured.capturedAt, localeOf(lang))}
                    attempts={db.attempts.filter((item) => item.assessmentId === featured.id).length}
                    notUploaded={t("Not uploaded")}
                    attemptLabel={
                      db.attempts.filter((item) => item.assessmentId === featured.id).length === 1
                        ? t("1 attempt")
                        : t("{n} attempts", {
                            n: db.attempts.filter((item) => item.assessmentId === featured.id).length,
                          })
                    }
                  />
                ) : null}

                {rest.length > 0 ? (
                  <div className="list-sheet" style={{ marginTop: 16 }}>
                    {rest.map((assessment, index) => {
                      const athlete = db.athletes.find((item) => item.id === assessment.athleteId);
                      const protocol = getProtocol(assessment.testCode);
                      const count = db.attempts.filter((item) => item.assessmentId === assessment.id).length;
                      return (
                        <Link
                          key={assessment.id}
                          href={`/report?id=${encodeURIComponent(assessment.id)}`}
                          className={index === rest.length - 1 ? "list-row" : "list-row has-rule"}
                        >
                          <span className="list-avatar list-avatar-soft" aria-hidden="true">
                            {(athlete?.name ?? "?").slice(0, 1).toUpperCase()}
                          </span>
                          <span className="list-copy">
                            <strong>{athlete?.name ?? t("Unknown")}</strong>
                            <span className="meta">
                              {protocol ? t(protocol.name) : assessment.testCode} ·{" "}
                              {formatWhen(assessment.capturedAt, localeOf(lang))}
                            </span>
                          </span>
                          <span className="list-end">
                            <span className="meta">
                              {count === 1 ? t("1 attempt") : t("{n} attempts", { n: count })}
                            </span>
                            <span className="list-chevron">
                              <IconChevron />
                            </span>
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                ) : null}
              </>
            )}

            <p className="note" style={{ marginTop: 20 }}>
              {t("{n} uploaded.", { n: db.media.filter((item) => item.cloudPath).length })}
            </p>
          </div>
        </>
      ) : null}
    </Screen>
  );
}

function FeaturedCard({
  assessmentId,
  name,
  testName,
  when,
  attempts,
  notUploaded,
  attemptLabel,
}: {
  assessmentId: string;
  name: string;
  testName: string;
  when: string;
  attempts: number;
  notUploaded: string;
  attemptLabel: string;
}) {
  return (
    <Link href={`/report?id=${encodeURIComponent(assessmentId)}`} className="featured-card">
      <div className="featured-map" aria-hidden="true" />
      <div className="featured-body">
        <div>
          <p className="meta">{when}</p>
          <strong>{testName}</strong>
          <p className="meta">{name}</p>
        </div>
        <div className="featured-side">
          <span className="pill">{notUploaded}</span>
          <span className="meta">
            {attemptLabel}
            {attempts ? "" : ""}
          </span>
        </div>
      </div>
    </Link>
  );
}
