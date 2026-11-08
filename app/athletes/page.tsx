"use client";

import Link from "next/link";
import { useEffect } from "react";
import { EmptyMark } from "@/components/Icons";
import { Screen } from "@/components/Screen";
import { loadSample } from "@/lib/sample";
import { athleteSummary, canCapture, consentFor } from "@/lib/select";
import { ageGroup, ageGroupLabel, ageYears } from "@/lib/domain";
import { useT } from "@/lib/i18n";
import { useStore } from "@/lib/store";

export default function AthletesPage() {
  const { db, commit } = useStore();
  const t = useT();

  useEffect(() => {
    document.title = `${t("Athletes")} · AthleteVision`;
  }, [t]);

  return (
    <Screen>
      {db?.session ? (
        <AthleteList
          coach={db.session.role === "coach"}
          onSample={() => commit((current) => loadSample(current, current.session?.name || "Coach"))}
        />
      ) : null}
    </Screen>
  );
}

function AthleteList({ coach, onSample }: { coach: boolean; onSample: () => void }) {
  const { db } = useStore();
  const t = useT();
  if (!db) return null;
  const athletes = [...db.athletes].sort((a, b) => a.name.localeCompare(b.name));
  const sampleLoaded = athletes.some((athlete) => athlete.id === "ath_ananya");

  return (
    <>
      <div className="page-head">
        <div>
          <p className="kicker">{db.session?.organisation}</p>
          <h1>{coach ? t("Athletes") : t("Your record")}</h1>
          <p className="lede">
            {coach
              ? t("Profiles, consent, and results stay on this device until a sync service is connected.")
              : t("Create your profile, then record a test. Results stay on this device.")}
          </p>
        </div>
        <div className="actions">
          <Link className="btn btn-primary" href="/athletes/new">
            {coach ? t("New athlete") : t("New profile")}
          </Link>
        </div>
      </div>

      {athletes.length === 0 ? (
        <div className="empty">
          <EmptyMark />
          <p>{t("No athletes on this device yet.")}</p>
          {sampleLoaded ? null : (
            <div className="actions" style={{ marginTop: 20 }}>
              <button className="btn btn-ghost" type="button" onClick={onSample}>
                {t("Load demo class")}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="stack">
          {athletes.map((athlete) => {
            const consent = canCapture(consentFor(db, athlete.id));
            const summary = athleteSummary(db, athlete.id, t);
            const group = ageGroupLabel(ageGroup(athlete.dob));
            return (
              <Link key={athlete.id} href={`/athletes/detail?id=${encodeURIComponent(athlete.id)}`} className="person">
                <div>
                  <strong>{athlete.name}</strong>
                  <p className="meta">
                    {athlete.externalId} · {t(group)} · {t("{n} yrs", { n: ageYears(athlete.dob) })} ·{" "}
                    {athlete.sex === "female" ? t("Female") : t("Male")}
                  </p>
                </div>
                <div className="person-side">
                  <span className={consent ? "pill pill-good" : "pill pill-warn"}>
                    {consent ? t("Consent on") : t("Consent needed")}
                  </span>
                  {summary ? <span className="meta">{summary}</span> : <span className="meta">{t("No results yet")}</span>}
                </div>
              </Link>
            );
          })}
          {sampleLoaded ? null : (
            <div className="actions" style={{ marginTop: 28 }}>
              <button className="btn btn-ghost" type="button" onClick={onSample}>
                {t("Load demo class")}
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
