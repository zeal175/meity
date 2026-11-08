"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Screen } from "@/components/Screen";
import { formatWhen, getProtocol } from "@/lib/domain";
import { localeOf, useI18n } from "@/lib/i18n";
import { useStore } from "@/lib/store";

export default function QueuePage() {
  const { db } = useStore();
  const { t, lang } = useI18n();

  useEffect(() => {
    document.title = `${t("Queue")} · AthleteVision`;
  }, [t]);

  return (
    <Screen>
      {db ? (
        <>
          <p className="kicker">{t("On this device")}</p>
          <h1>{t("Sync queue")}</h1>
          <p className="lede">
            {t("Every result below is stored on this device. Cloud sync is not connected, so nothing here has been uploaded. Videos stay on the phone.")}
          </p>
          {db.assessments.length === 0 ? (
            <p className="note" style={{ marginTop: 36 }}>
              {t("The queue is empty.")}
            </p>
          ) : (
            <div className="stack" style={{ marginTop: 8 }}>
              {[...db.assessments]
                .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt))
                .map((assessment) => {
                  const athlete = db.athletes.find((item) => item.id === assessment.athleteId);
                  const protocol = getProtocol(assessment.testCode);
                  const count = db.attempts.filter((item) => item.assessmentId === assessment.id).length;
                  return (
                    <Link key={assessment.id} href={`/report?id=${encodeURIComponent(assessment.id)}`} className="person">
                      <div>
                        <strong>{athlete?.name ?? t("Unknown")}</strong>
                        <p className="meta">
                          {protocol ? t(protocol.name) : assessment.testCode} · {formatWhen(assessment.capturedAt, localeOf(lang))}
                        </p>
                      </div>
                      <div className="person-side">
                        <span className="pill">{t("Not uploaded")}</span>
                        <span className="meta">
                          {count === 1 ? t("1 attempt") : t("{n} attempts", { n: count })}
                        </span>
                      </div>
                    </Link>
                  );
                })}
            </div>
          )}
          <p className="note" style={{ marginTop: 28 }}>
            {db.media.length === 1 ? t("1 saved video.") : t("{n} saved videos.", { n: db.media.length })}{" "}
            {t("{n} uploaded.", { n: db.media.filter((item) => item.cloudPath).length })}
          </p>
        </>
      ) : null}
    </Screen>
  );
}
