"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ConsentRequest } from "@/components/ConsentRequest";
import { EmptyMark, IconChevron, IconKey, IconPlus, IconSearch } from "@/components/Icons";
import { HubTop, Screen } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { approveConsent } from "@/lib/actions";
import { ageYears, getProtocol } from "@/lib/domain";
import { useT } from "@/lib/i18n";
import { BATTERY, nextTest, resultIndex } from "@/lib/norms";
import { isCoach, selfAthlete } from "@/lib/role";
import { loadSample } from "@/lib/sample";
import { athleteSummary, canCapture, consentFor } from "@/lib/select";
import { useStore } from "@/lib/store";

export default function AthletesPage() {
  const { db, commit } = useStore();
  const t = useT();

  useEffect(() => {
    document.title = `${db?.session?.name || t("Athletes")} · ${t("AthleteVision")}`;
  }, [db?.session?.name, t]);

  return (
    <Screen>
      {db?.session ? (
        isCoach(db.session) ? (
          <CoachAthleteList onSample={() => commit((current) => loadSample(current, current.session?.name || "Coach"))} />
        ) : (
          <AthleteHome />
        )
      ) : null}
    </Screen>
  );
}

/** The athlete's own home: their name, then the one thing to do next. */
function AthleteHome() {
  const { db } = useStore();
  const t = useT();
  const index = useMemo(() => (db ? resultIndex(db) : null), [db]);
  if (!db?.session || !index) return null;

  const me = selfAthlete(db);
  const allowed = me ? canCapture(consentFor(db, me.id)) : false;
  const next = me ? nextTest(index, me.id) : null;
  const nextProtocol = next ? getProtocol(next) : undefined;
  const done = me ? (index.get(me.id)?.size ?? 0) : 0;
  const profileHref = me ? `/athletes/detail?id=${encodeURIComponent(me.id)}` : "/athletes/new";

  return (
    <>
      <section className="hero hero-compact">
        <HubTop />
        <p className="hero-kicker">{db.session.organisation}</p>
        <h1 className="hero-title">{me?.name ?? db.session.name}</h1>
        {me ? (
          <p className="hero-meta">
            {t("{n} yrs", { n: ageYears(me.dob) })} · {me.sex === "female" ? t("Female") : t("Male")} ·{" "}
            <span className={allowed ? "hero-status is-good" : "hero-status"}>{allowed ? t("Approved for tests") : t("Not approved yet")}</span>
          </p>
        ) : null}
        {me && allowed ? (
          <div className="hero-grid">
            <Link
              className="hero-tile"
              href={
                nextProtocol
                  ? `/assess/session?athleteId=${encodeURIComponent(me.id)}&testCode=${encodeURIComponent(nextProtocol.code)}`
                  : `/assess?athleteId=${encodeURIComponent(me.id)}`
              }
            >
              <span className="hero-tile-icon">
                <IconPlus />
              </span>
              <strong>{nextProtocol ? t("Next test: {name}", { name: t(nextProtocol.name) }) : t("Choose a test")}</strong>
            </Link>
            <Link className="hero-tile" href={profileHref}>
              <span className="hero-tile-icon">
                <IconChevron />
              </span>
              <strong>{t("Results and profile")}</strong>
              <span className="hero-tag">{t("{n} of {total}", { n: done, total: BATTERY.length })}</span>
            </Link>
          </div>
        ) : null}
      </section>

      <div className="hub-body">
        {!me ? (
          <section className="consent-card">
            <h2>{t("Create your profile")}</h2>
            <p className="note">{t("Your name and academy come from your login.")}</p>
            <Link className="btn btn-primary" href="/athletes/new">
              {t("Create profile")}
            </Link>
          </section>
        ) : !allowed ? (
          <>
            <ConsentRequest athlete={me} />
            <Link className="text-link" href={profileHref}>
              {t("View profile")}
            </Link>
          </>
        ) : null}
      </div>
    </>
  );
}

function CoachAthleteList({ onSample }: { onSample: () => void }) {
  const { db, commit } = useStore();
  const t = useT();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const athletes = useMemo(() => {
    if (!db) return [];
    const q = query.trim().toLowerCase();
    return [...db.athletes]
      .sort((a, b) => a.name.localeCompare(b.name))
      .filter(
        (athlete) =>
          !q ||
          athlete.name.toLowerCase().includes(q) ||
          athlete.externalId.toLowerCase().includes(q) ||
          athlete.organisation.toLowerCase().includes(q),
      );
  }, [db, query]);

  if (!db?.session) return null;

  const sampleLoaded = db.athletes.some((athlete) => athlete.id === "ath_ananya");
  const readyCount = db.athletes.filter((athlete) => canCapture(consentFor(db, athlete.id))).length;
  // Athletes who asked for consent on this phone: the coach can approve them right here.
  const waiting = db.consents
    .filter((item) => item.requestCode && !item.grantedAt)
    .map((item) => ({ consent: item, athlete: db.athletes.find((a) => a.id === item.athleteId) }))
    .filter((row) => row.athlete);

  return (
    <>
      <section className="hero hero-compact">
        <HubTop />
        <p className="hero-kicker">{db.session.organisation}</p>
        <h1 className="hero-title">{db.session.name}</h1>
        <div className="hero-grid">
          <Link className="hero-tile" href="/athletes/new">
            <span className="hero-tile-icon">
              <IconPlus />
            </span>
            <strong>{t("New athlete")}</strong>
          </Link>
          <Link className="hero-tile" href="/consent">
            <span className="hero-tile-icon">
              <IconKey />
            </span>
            <strong>{t("Approve consent")}</strong>
            {waiting.length ? <span className="hero-tag">{waiting.length}</span> : null}
          </Link>
        </div>
      </section>

      <div className="hub-body">
        {waiting.length ? (
          <section>
            <h2 className="section-title">{t("Consent requests on this phone")}</h2>
            <div className="list-sheet">
              {waiting.map(({ consent, athlete }, i) => (
                <div key={consent.id} className={i === waiting.length - 1 ? "list-row" : "list-row has-rule"}>
                  <span className="list-avatar" aria-hidden="true">
                    {athlete!.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="list-copy">
                    <strong>{athlete!.name}</strong>
                    <span className="meta">
                      {t("{n} yrs", { n: ageYears(athlete!.dob) })} · {consent.requestCode}
                    </span>
                  </span>
                  <button
                    className="btn btn-primary btn-sm"
                    type="button"
                    onClick={() => {
                      commit((current) =>
                        approveConsent(current, {
                          athleteId: athlete!.id,
                          approvedBy: current.session?.name || t("Coach"),
                          actor: current.session?.name || "Coach",
                        }),
                      );
                      toast.show(t("Approved {name}.", { name: athlete!.name }), { successHaptic: true });
                    }}
                  >
                    {t("Approve")}
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        <label className="search-bar">
          <IconSearch />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("Search athletes")} aria-label={t("Search athletes")} />
          <span className="search-chip">
            {readyCount} {t("ready")}
          </span>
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
                      {t("{n} yrs", { n: ageYears(athlete.dob) })} · {summary || t("No results yet")}
                    </span>
                  </span>
                  <span className="list-end">
                    <span className={consent ? "pill pill-good" : "pill pill-warn"}>{consent ? t("Consent on") : t("Consent needed")}</span>
                    <span className="list-chevron">
                      <IconChevron />
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
        )}
        {sampleLoaded ? null : (
          <button className="text-link" type="button" onClick={onSample}>
            {t("Load demo class")}
          </button>
        )}
      </div>
    </>
  );
}
