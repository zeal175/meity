"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  EmptyMark,
  IconAthletes,
  IconChevron,
  IconClock,
  IconPlus,
  IconQueue,
  IconShield,
} from "@/components/Icons";
import { LanguageSwitch, Screen, ThemeSwitch } from "@/components/Screen";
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
  const [query, setQuery] = useState("");
  const athletes = useMemo(() => {
    if (!db) return [];
    return [...db.athletes]
      .sort((a, b) => a.name.localeCompare(b.name))
      .filter((athlete) => {
        const q = query.trim().toLowerCase();
        if (!q) return true;
        return (
          athlete.name.toLowerCase().includes(q) ||
          athlete.externalId.toLowerCase().includes(q) ||
          athlete.organisation.toLowerCase().includes(q)
        );
      });
  }, [db, query]);

  if (!db) return null;

  const sampleLoaded = db.athletes.some((athlete) => athlete.id === "ath_ananya");
  const readyCount = db.athletes.filter((athlete) => canCapture(consentFor(db, athlete.id))).length;

  return (
    <>
      <section className="hero">
        <div className="hero-top">
          <div>
            <p className="hero-kicker">{db.session?.organisation}</p>
            <h1 className="hero-title">{coach ? t("Athletes") : t("Your record")}</h1>
          </div>
          <div className="hero-tools">
            <ThemeSwitch />
            <LanguageSwitch />
          </div>
        </div>
        <p className="hero-lede">
          {coach
            ? t("Profiles, consent, and results stay on this device until a sync service is connected.")
            : t("Create your profile, then record a test. Results stay on this device.")}
        </p>
        <div className="hero-grid">
          <Link className="hero-tile" href="/athletes/new">
            <span className="hero-tile-icon">
              <IconPlus />
            </span>
            <strong>{coach ? t("New athlete") : t("New profile")}</strong>
          </Link>
          <Link className="hero-tile" href="/queue">
            <span className="hero-tile-icon">
              <IconQueue />
            </span>
            <strong>{t("Queue")}</strong>
            {db.assessments.length > 0 ? <span className="hero-tag">{db.assessments.length}</span> : null}
          </Link>
          <Link className="hero-tile" href="/privacy">
            <span className="hero-tile-icon">
              <IconShield />
            </span>
            <strong>{t("Privacy")}</strong>
          </Link>
          <button className="hero-tile" type="button" onClick={onSample} disabled={sampleLoaded}>
            <span className="hero-tile-icon">
              <IconAthletes />
            </span>
            <strong>{sampleLoaded ? t("Demo loaded") : t("Load demo class")}</strong>
          </button>
        </div>
      </section>

      <div className="hub-body">
        <label className="search-bar">
          <IconClock />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("Search athletes")}
            aria-label={t("Search athletes")}
          />
          <span className="search-chip">{readyCount} {t("ready")}</span>
        </label>

        {athletes.length === 0 ? (
          <div className="empty">
            <EmptyMark />
            <p>{query ? t("No athletes match that search.") : t("No athletes on this device yet.")}</p>
          </div>
        ) : (
          <div className="list-sheet">
            {athletes.map((athlete, index) => {
              const consent = canCapture(consentFor(db, athlete.id));
              const summary = athleteSummary(db, athlete.id, t);
              const group = ageGroupLabel(ageGroup(athlete.dob));
              return (
                <Link
                  key={athlete.id}
                  href={`/athletes/detail?id=${encodeURIComponent(athlete.id)}`}
                  className={index === athletes.length - 1 ? "list-row" : "list-row has-rule"}
                >
                  <span className="list-avatar" aria-hidden="true">
                    {athlete.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="list-copy">
                    <strong>{athlete.name}</strong>
                    <span className="meta">
                      {athlete.externalId} · {t(group)} · {t("{n} yrs", { n: ageYears(athlete.dob) })}
                    </span>
                    <span className="meta">{summary || t("No results yet")}</span>
                  </span>
                  <span className="list-end">
                    <span className={consent ? "pill pill-good" : "pill pill-warn"}>
                      {consent ? t("Consent on") : t("Consent needed")}
                    </span>
                    <span className="list-chevron">
                      <IconChevron />
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
