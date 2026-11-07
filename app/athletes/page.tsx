"use client";

import Link from "next/link";
import { useEffect } from "react";
import { EmptyMark } from "@/components/Icons";
import { Screen } from "@/components/Screen";
import { loadSample } from "@/lib/sample";
import { athleteSummary, canCapture, consentFor } from "@/lib/select";
import { ageGroup, ageGroupLabel, ageYears } from "@/lib/domain";
import { useStore } from "@/lib/store";

export default function AthletesPage() {
  const { db, commit } = useStore();

  useEffect(() => {
    document.title = "Athletes · AthleteVision";
  }, []);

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
  if (!db) return null;
  const athletes = [...db.athletes].sort((a, b) => a.name.localeCompare(b.name));
  const sampleLoaded = athletes.some((athlete) => athlete.id === "ath_ananya");

  return (
    <>
      <div className="page-head">
        <div>
          <p className="kicker">{db.session?.organisation}</p>
          <h1>{coach ? "Athletes" : "Your record"}</h1>
          <p className="lede">
            {coach
              ? "Profiles, consent, and results stay in this browser until a sync service is connected."
              : "Create your profile, then record a test. Results stay on this device."}
          </p>
        </div>
        <div className="actions">
          <Link className="btn btn-primary" href="/athletes/new">
            {coach ? "New athlete" : "New profile"}
          </Link>
        </div>
      </div>

      {athletes.length === 0 ? (
        <div className="empty">
          <EmptyMark />
          <p>No athletes on this device yet.</p>
          {sampleLoaded ? null : (
            <div className="actions" style={{ marginTop: 20 }}>
              <button className="btn btn-ghost" type="button" onClick={onSample}>
                Load demo class
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="stack">
          {athletes.map((athlete) => {
            const consent = canCapture(consentFor(db, athlete.id));
            const summary = athleteSummary(db, athlete.id);
            const group = ageGroupLabel(ageGroup(athlete.dob));
            return (
              <Link key={athlete.id} href={`/athletes/detail?id=${encodeURIComponent(athlete.id)}`} className="person">
                <div>
                  <strong>{athlete.name}</strong>
                  <p className="meta">
                    {athlete.externalId} · {group} · {ageYears(athlete.dob)} yrs ·{" "}
                    {athlete.sex === "female" ? "Female" : "Male"}
                  </p>
                </div>
                <div className="person-side">
                  <span className={consent ? "pill pill-good" : "pill pill-warn"}>
                    {consent ? "Consent on" : "Consent needed"}
                  </span>
                  {summary ? <span className="meta">{summary}</span> : <span className="meta">No results yet</span>}
                </div>
              </Link>
            );
          })}
          {sampleLoaded ? null : (
            <div className="actions" style={{ marginTop: 28 }}>
              <button className="btn btn-ghost" type="button" onClick={onSample}>
                Load demo class
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
