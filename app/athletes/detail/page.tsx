"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { ConsentRequest } from "@/components/ConsentRequest";
import { TextField } from "@/components/Field";
import { BrandKicker, Screen } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { grantConsent, revokeConsent } from "@/lib/actions";
import {
  ageYears,
  formatDob,
  formatResult,
  formatWhen,
  getProtocol,
  isMinor,
  methodLabel,
  pickBest,
} from "@/lib/domain";
import { localeOf, useI18n, useT } from "@/lib/i18n";
import { BATTERY, nextTest, resultIndex, type TestResult } from "@/lib/norms";
import { canAccessAthlete, isAthleteRole } from "@/lib/role";
import { attemptsFor, canCapture, consentFor } from "@/lib/select";
import { useStore } from "@/lib/store";
import type { TestCode } from "@/lib/types";

function sessionHref(athleteId: string, code: TestCode): string {
  return `/assess/session?athleteId=${encodeURIComponent(athleteId)}&testCode=${encodeURIComponent(code)}`;
}

export default function AthleteDetailPage() {
  return (
    <Suspense fallback={<Screen><BrandKicker /></Screen>}>
      <AthleteDetailBody />
    </Suspense>
  );
}

function AthleteDetailBody() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  const { db } = useStore();
  const t = useT();
  const router = useRouter();
  const athlete = db?.athletes.find((item) => item.id === id);
  const allowed = db && id ? canAccessAthlete(db, id) : false;

  useEffect(() => {
    document.title = athlete
      ? `${athlete.name} · ${t("AthleteVision")}`
      : `${t("Athlete")} · ${t("AthleteVision")}`;
  }, [athlete, t]);

  useEffect(() => {
    if (!db || !id || allowed) return;
    if (isAthleteRole(db.session)) router.replace("/athletes");
  }, [allowed, db, id, router]);

  return (
    <Screen>
      {db && athlete && allowed ? (
        <Detail />
      ) : db && !allowed ? (
        <p>{t("You can only open your own profile in athlete mode.")}</p>
      ) : db ? (
        <p>{t("This athlete is not on this device.")}</p>
      ) : null}
    </Screen>
  );
}

function Detail() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  const { db, commit } = useStore();
  const router = useRouter();
  const athlete = db?.athletes.find((item) => item.id === id);
  const { t, lang } = useI18n();
  const toast = useToast();
  const index = useMemo(() => (db ? resultIndex(db) : null), [db]);

  // Old links opened an inline editor; the editor is its own screen now.
  useEffect(() => {
    if (search.get("edit") === "1" && id) router.replace(`/athletes/edit?id=${encodeURIComponent(id)}`);
  }, [search, id, router]);

  if (!db || !athlete || !db.session || !index) return null;

  const athleteMode = isAthleteRole(db.session);
  const consent = consentFor(db, athlete.id);
  const allowed = canCapture(consent);
  const minor = isMinor(athlete.dob);
  const history = db.assessments
    .filter((item) => item.athleteId === athlete.id)
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const results = index.get(athlete.id) ?? new Map<TestCode, TestResult>();
  const next = nextTest(index, athlete.id);
  const nextProtocol = next ? getProtocol(next) : undefined;
  const actor = db.session.name || "Coach";
  const parents = [
    athlete.motherHeightCm != null
      ? `${t("Mother")} ${athlete.motherHeightCm} ${t("cm")}${athlete.motherHeightSource === "measured" ? ` (${t("measured")})` : ""}`
      : null,
    athlete.fatherHeightCm != null
      ? `${t("Father")} ${athlete.fatherHeightCm} ${t("cm")}${athlete.fatherHeightSource === "measured" ? ` (${t("measured")})` : ""}`
      : null,
  ].filter(Boolean);

  return (
    <>
      <p className="kicker">{athleteMode ? t("Athlete profile") : athlete.externalId}</p>
      <h1 className="page-title">{athlete.name}</h1>
      <p className="page-meta">
        {t("{n} yrs", { n: ageYears(athlete.dob) })} · {athlete.sex === "female" ? t("Female") : t("Male")} · {athlete.organisation}
      </p>
      <p className="link-row">
        <Link className="text-link" href={`/athletes/edit?id=${encodeURIComponent(athlete.id)}`}>
          {t("Edit profile")}
        </Link>
        <Link className="text-link" href={`/athletes/card?id=${encodeURIComponent(athlete.id)}`}>
          {t("Report card")}
        </Link>
      </p>

      {athleteMode ? (
        <ConsentRequest athlete={athlete} />
      ) : !allowed ? (
        <CoachConsent
          key={consent?.id ?? "none"}
          name={minor ? athlete.guardianName : athlete.name}
          minor={minor}
          waitingCode={consent?.requestCode && !consent.grantedAt ? consent.requestCode : null}
          onGrant={(grantedBy, sharing) => {
            commit((current) =>
              grantConsent(current, {
                id: crypto.randomUUID(),
                athleteId: athlete.id,
                grantedBy,
                scopes: { capture: true, storage: true, analysis: true, sharing },
                actor,
              }),
            );
            toast.show(t("Consent granted. You can start a test."), { successHaptic: true });
          }}
        />
      ) : null}

      {allowed && next && nextProtocol ? (
        <Link className="btn btn-primary btn-block" href={sessionHref(athlete.id, next)}>
          {t("Next test: {name}", { name: t(nextProtocol.name) })}
        </Link>
      ) : null}

      <section className="battery-section">
        <div className="section-row">
          <h2>{t("Tests")}</h2>
          <span className="meta">{t("{n} of {total}", { n: results.size, total: BATTERY.length })}</span>
        </div>
        <div className={allowed ? "battery" : "battery is-locked"}>
          {BATTERY.map((code, position) => {
            const protocol = getProtocol(code);
            if (!protocol) return null;
            const result = results.get(code);
            const isNext = allowed && code === next;
            const href = result
              ? `/report?id=${encodeURIComponent(result.assessment.id)}`
              : allowed
                ? sessionHref(athlete.id, code)
                : null;
            const className = `battery-tile${result ? " is-done" : ""}${isNext ? " is-next" : ""}`;
            const body = (
              <>
                <span className="battery-num">{position + 1}</span>
                <span className="battery-name">{t(protocol.name)}</span>
                <span className="battery-value">
                  {result
                    ? `${result.attempt.method === "demo" ? `${t(methodLabel(result.attempt.method))} · ` : ""}${formatResult(result.value, protocol, t)}`
                    : isNext
                      ? t("Next")
                      : allowed
                        ? t("Not done")
                        : t("Locked")}
                </span>
              </>
            );
            return href ? (
              <Link key={code} href={href} className={className}>
                {body}
              </Link>
            ) : (
              <div key={code} className={className} aria-disabled="true">
                {body}
              </div>
            );
          })}
        </div>
      </section>

      <div className="facts facts-compact">
        <p>
          <span>{t("Date of birth")}</span>
          {formatDob(athlete.dob, localeOf(lang))}
        </p>
        {minor ? (
          <p>
            <span>{t("Parent or guardian")}</span>
            {athlete.guardianName || t("Not recorded")}
          </p>
        ) : null}
        {parents.length ? (
          <p>
            <span>{t("Parents' height")}</span>
            {parents.join(" · ")}
          </p>
        ) : null}
        {allowed ? (
          <p>
            <span>{t("Consent")}</span>
            {consent?.approvedBy ? t("Approved by {name}", { name: consent.approvedBy }) : t("Given by {name}", { name: consent?.grantedBy ?? "" })}
          </p>
        ) : null}
      </div>
      {allowed ? (
        <button
          className="text-link is-quiet"
          type="button"
          onClick={() => {
            commit((current) => revokeConsent(current, athlete.id, actor));
            toast.show(athleteMode ? t("Consent withdrawn. Ask your coach again to test.") : t("Consent revoked. Grant it again to test."));
          }}
        >
          {athleteMode ? t("Withdraw consent") : t("Revoke consent")}
        </button>
      ) : null}

      {history.length ? (
        <div className="block">
          <h2>{t("History")}</h2>
          <div className="stack" style={{ marginTop: 8 }}>
            {history.map((assessment) => {
              const protocol = getProtocol(assessment.testCode);
              const attempts = attemptsFor(db, assessment.id);
              const best = protocol ? pickBest(attempts, protocol.higherIsBetter) : null;
              return (
                <Link key={assessment.id} href={`/report?id=${encodeURIComponent(assessment.id)}`} className="person">
                  <div>
                    <strong>{protocol ? t(protocol.name) : assessment.testCode}</strong>
                    <p className="meta">
                      {formatWhen(assessment.capturedAt, localeOf(lang))} ·{" "}
                      {attempts.length === 1 ? t("1 attempt") : t("{n} attempts", { n: attempts.length })}
                    </p>
                  </div>
                  <div className="person-side">
                    <span className="meta">
                      {best && protocol && best.value != null
                        ? `${best.method === "demo" ? `${t(methodLabel(best.method))} · ` : `${t("Best")} `}${formatResult(best.value, protocol, t)}`
                        : t("No valid score")}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Coach grants consent for an athlete they test on this phone, or approves a waiting request. */
function CoachConsent({
  name,
  minor,
  waitingCode,
  onGrant,
}: {
  name: string;
  minor: boolean;
  waitingCode: string | null;
  onGrant: (grantedBy: string, sharing: boolean) => void;
}) {
  const t = useT();
  const [by, setBy] = useState(name);
  const [agreed, setAgreed] = useState(Boolean(waitingCode));
  const [sharing, setSharing] = useState(false);
  return (
    <section className="consent-card" aria-labelledby="consent-title">
      <h2 id="consent-title">{waitingCode ? t("Consent request {code}", { code: waitingCode }) : t("Consent needed")}</h2>
      <TextField label={minor ? t("Parent or guardian") : t("Consent given by")} required error={by.trim() ? undefined : t("Enter who gives consent.")}>
        <input className="input" value={by} onChange={(event) => setBy(event.target.value)} />
      </TextField>
      <label className="check">
        <input type="checkbox" checked={agreed} onChange={() => setAgreed((v) => !v)} />
        {t("Agreed to filming, storing and analysing the tests on this phone")}
      </label>
      <label className="check">
        <input type="checkbox" checked={sharing} onChange={() => setSharing((v) => !v)} />
        {t("Allow a later upload, only if sync is connected")}
      </label>
      <button className="btn btn-primary" type="button" disabled={!agreed || !by.trim()} onClick={() => onGrant(by.trim(), sharing)}>
        {waitingCode ? t("Approve") : t("Grant consent")}
      </button>
    </section>
  );
}
