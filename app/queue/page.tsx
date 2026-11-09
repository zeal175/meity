"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { IconChevron } from "@/components/Icons";
import { LanguageSwitch, Screen, ThemeSwitch } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { simulateSyncHandshake } from "@/lib/actions";
import { formatWhen, getProtocol } from "@/lib/domain";
import { localeOf, useI18n } from "@/lib/i18n";
import { isCoach, scopedAssessments, scopedMedia } from "@/lib/role";
import { useStore } from "@/lib/store";

export default function QueuePage() {
  const { db, commit } = useStore();
  const { t, lang } = useI18n();
  const toast = useToast();
  const coach = isCoach(db?.session);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    document.title = `${coach ? t("Queue") : t("My activity")} · ${t("AthleteVision")}`;
  }, [coach, t]);

  const media = db ? scopedMedia(db) : [];
  const sorted = db
    ? [...scopedAssessments(db)].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))
    : [];
  const featured = sorted[0];
  const rest = sorted.slice(1);
  const queuedCount = sorted.filter((item) => item.syncStatus === "queued").length;

  function onSimulateSync() {
    if (!db || syncing) return;
    setSyncing(true);
    try {
      let synced = 0;
      commit((current) => {
        const result = simulateSyncHandshake(current);
        synced = result.synced;
        return result.db;
      });
      toast.show(
        synced
          ? t("Sync simulated. Videos stayed on this phone.")
          : t("Nothing was queued to sync."),
        { successHaptic: synced > 0 },
      );
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Screen>
      {db ? (
        <>
          <section className="hero hero-compact">
            <div className="hero-top">
              <div>
                <p className="hero-kicker">{t("On this device")}</p>
                <h1 className="hero-title">{coach ? t("Activity") : t("My activity")}</h1>
              </div>
              <div className="hero-tools">
                <ThemeSwitch />
                <LanguageSwitch />
              </div>
            </div>
            <div className="hero-tabs" role="tablist" aria-label={coach ? t("Queue") : t("My activity")}>
              <span className="hero-tab is-on">{t("Past")}</span>
              <span className="hero-tab">
                {media.length === 1 ? t("1 saved video.") : t("{n} saved videos.", { n: media.length })}
              </span>
            </div>
          </section>

          <div className="hub-body">
            <p className="hub-note">
              {coach
                ? t("Every result below is stored on this device. Cloud sync is not connected, so nothing here has been uploaded. Videos stay on the phone.")
                : t("Only your own results appear here. They stay on this device and are not uploaded.")}
            </p>

            {coach ? (
              <div className="menu-sheet" style={{ marginBottom: 16 }}>
                <div className="settings-block" style={{ padding: "14px 16px" }}>
                  <p className="settings-row-title">{t("Simulate sync")}</p>
                  <p className="note settings-hint">
                    {t(
                      "Marks queued results as synced on this phone. No video or score is uploaded. Use this only to show the reconnect step in a demo.",
                    )}
                  </p>
                  <button
                    className="btn btn-ghost"
                    type="button"
                    disabled={syncing || queuedCount === 0}
                    onClick={onSimulateSync}
                    style={{ marginTop: 10 }}
                  >
                    {t("Simulate sync")}
                    {queuedCount ? ` · ${queuedCount}` : ""}
                  </button>
                </div>
              </div>
            ) : null}

            {sorted.length === 0 ? (
              <p className="note">{coach ? t("The queue is empty.") : t("No tests recorded yet.")}</p>
            ) : (
              <>
                {featured ? (
                  <FeaturedCard
                    assessmentId={featured.id}
                    name={db.athletes.find((item) => item.id === featured.athleteId)?.name ?? t("Unknown")}
                    testName={getProtocol(featured.testCode) ? t(getProtocol(featured.testCode)!.name) : featured.testCode}
                    when={formatWhen(featured.capturedAt, localeOf(lang))}
                    attempts={db.attempts.filter((item) => item.assessmentId === featured.id).length}
                    syncLabel={
                      featured.syncStatus === "synced"
                        ? t("Synced on device (no upload)")
                        : t("Not uploaded")
                    }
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
  syncLabel,
  attemptLabel,
}: {
  assessmentId: string;
  name: string;
  testName: string;
  when: string;
  attempts: number;
  syncLabel: string;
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
          <span className="pill">{syncLabel}</span>
          <span className="meta">
            {attemptLabel}
            {attempts ? "" : ""}
          </span>
        </div>
      </div>
    </Link>
  );
}
