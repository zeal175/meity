"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { AthleteProfileForm } from "@/components/AthleteProfileForm";
import { BrandKicker, Screen } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { grantConsent, revokeConsent, updateAthlete } from "@/lib/actions";
import {
  ageGroup,
  ageGroupLabel,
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
import type { ConsentScopes, TestCode } from "@/lib/types";

function scrollHost(): HTMLElement | null {
  const main = document.querySelector(".screen, .screen-hub");
  return main instanceof HTMLElement ? main : null;
}

function scrollScreenTop() {
  const host = scrollHost();
  if (host) host.scrollTo({ top: 0, behavior: "smooth" });
  else window.scrollTo({ top: 0, behavior: "smooth" });
}

/** Smooth scroll inside the app screen scroller (not the window). */
function scrollToSection(node: HTMLElement | null, pad = 16) {
  if (!node) return;
  const host = scrollHost();
  if (!host) {
    node.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  const top = node.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop - pad;
  host.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}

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
  const openEdit = search.get("edit") === "1";
  const { db, commit } = useStore();
  const athlete = db?.athletes.find((item) => item.id === id);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(openEdit);
  const { t, lang } = useI18n();
  const toast = useToast();
  const consentRef = useRef<HTMLElement | null>(null);
  const editRef = useRef<HTMLElement | null>(null);
  const index = useMemo(() => (db ? resultIndex(db) : null), [db]);

  function openProfileEditor() {
    setEditing(true);
    setError("");
    window.setTimeout(() => scrollToSection(editRef.current), 60);
  }

  useEffect(() => {
    if (!openEdit) return;
    setEditing(true);
    window.setTimeout(() => scrollToSection(editRef.current), 90);
  }, [openEdit, id]);

  if (!db || !athlete || !db.session || !index) return null;

  const consent = consentFor(db, athlete.id);
  const allowed = canCapture(consent);
  const minor = isMinor(athlete.dob);
  const group = ageGroup(athlete.dob);
  const history = db.assessments
    .filter((item) => item.athleteId === athlete.id)
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const results = index.get(athlete.id) ?? new Map<TestCode, TestResult>();
  const next = nextTest(index, athlete.id);
  const nextProtocol = next ? getProtocol(next) : undefined;

  return (
    <>
      <p className="kicker">{athlete.externalId}</p>
      <div className="page-head">
        <div>
          <h1>{athlete.name}</h1>
          <p className="lede">
            {t(ageGroupLabel(group))} · {t("{n} yrs", { n: ageYears(athlete.dob) })} · {athlete.sex === "female" ? t("Female") : t("Male")} ·{" "}
            {athlete.organisation}
          </p>
        </div>
        <div className="actions">
          {!allowed ? (
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => scrollToSection(consentRef.current)}
            >
              {t("Consent required")}
            </button>
          ) : next && nextProtocol ? (
            <Link className="btn btn-primary" href={sessionHref(athlete.id, next)}>
              {t("Next test: {name}", { name: t(nextProtocol.name) })}
            </Link>
          ) : null}
          <Link
            className={allowed && next ? "btn btn-ghost" : "btn btn-primary"}
            href={`/athletes/card?id=${encodeURIComponent(athlete.id)}`}
          >
            {t("Report card")}
          </Link>
          <button
            className="btn btn-ghost"
            type="button"
            onClick={() => {
              if (editing) {
                scrollToSection(editRef.current);
                return;
              }
              openProfileEditor();
            }}
          >
            {editing ? t("Editing below") : t("Edit profile")}
          </button>
        </div>
      </div>

      <section className="battery-section">
        <div className="section-row">
          <h2>{t("Test battery")}</h2>
          <span className="meta">{t("{n} of {total}", { n: results.size, total: BATTERY.length })}</span>
        </div>
        <div className="battery">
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
                      : t("Not done")}
                </span>
              </>
            );
            return href ? (
              <Link key={code} href={href} className={className}>
                {body}
              </Link>
            ) : (
              <div key={code} className={className}>
                {body}
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid-2">
        <section>
          <div className="facts">
            <p>
              <span>{t("Date of birth")}</span>
              {formatDob(athlete.dob, localeOf(lang))}
            </p>
            <p>
              <span>{t("Guardian")}</span>
              {minor
                ? athlete.guardianName || t("Not recorded")
                : t("Not required for adults (18 or over)")}
            </p>
            <p>
              <span>{t("Age status")}</span>
              {minor ? t("Under 18, guardian consent required") : t("18 or over")}
            </p>
            <p>
              <span>{t("Mother height")}</span>
              {athlete.motherHeightCm == null
                ? t("Not recorded")
                : `${athlete.motherHeightCm} ${t("cm")} · ${athlete.motherHeightSource === "measured" ? t("Measured") : t("Self-reported")}`}
            </p>
            <p>
              <span>{t("Father height")}</span>
              {athlete.fatherHeightCm == null
                ? t("Not recorded")
                : `${athlete.fatherHeightCm} ${t("cm")} · ${athlete.fatherHeightSource === "measured" ? t("Measured") : t("Self-reported")}`}
            </p>
          </div>
          {error ? <p className="error">{error}</p> : null}

          <section id="edit-profile" ref={editRef} className={editing ? "profile-panel" : undefined}>
            {editing ? (
              <>
                <h2>{t("Edit profile")}</h2>
                <p className="note">{t("Update the fields below, then save.")}</p>
                <AthleteProfileForm
                  key={`${athlete.id}-${athlete.updatedAt ?? athlete.name}`}
                  initial={{
                    name: athlete.name,
                    dob: athlete.dob,
                    sex: athlete.sex,
                    organisation: athlete.organisation,
                    guardianName: athlete.guardianName,
                    motherHeightCm: athlete.motherHeightCm,
                    fatherHeightCm: athlete.fatherHeightCm,
                    motherHeightSource: athlete.motherHeightSource,
                    fatherHeightSource: athlete.fatherHeightSource,
                  }}
                  onCancel={() => {
                    setEditing(false);
                    setError("");
                  }}
                  onSave={(fields) => {
                    if (!fields.name.trim() || !fields.dob || !fields.organisation.trim()) {
                      setError(t("Name, date of birth, and organisation are required."));
                      return;
                    }
                    if (isMinor(fields.dob) && !fields.guardianName.trim()) {
                      setError(t("Guardian name is required for athletes under 18."));
                      return;
                    }
                    setError("");
                    commit((current) =>
                      updateAthlete(current, {
                        id: athlete.id,
                        ...fields,
                        actor: current.session?.name || "Coach",
                      }),
                    );
                    setEditing(false);
                    toast.show(t("Profile saved."), { successHaptic: true });
                    window.setTimeout(() => scrollScreenTop(), 50);
                  }}
                />
              </>
            ) : null}
          </section>

          <div className="block">
            <h2>{t("History")}</h2>
            {history.length === 0 ? (
              <p className="note" style={{ marginTop: 12 }}>
                {t("No saved assessments yet.")}
              </p>
            ) : (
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
                          {formatWhen(assessment.capturedAt, localeOf(lang))} · {t(assessment.variantLabel)} ·{" "}
                          {attempts.length === 1 ? t("1 attempt") : t("{n} attempts", { n: attempts.length })}
                        </p>
                      </div>
                      <div className="person-side">
                        <span className="pill">
                          {best?.method === "demo" ? t(methodLabel(best.method)) : t("On device")}
                        </span>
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
            )}
          </div>
        </section>

        <ConsentPanel
          panelRef={consentRef}
          minor={minor}
          guardianName={athlete.guardianName}
          athleteName={athlete.name}
          grantedBy={consent?.grantedBy || (minor ? athlete.guardianName : athlete.name)}
          allowed={allowed}
          revoked={Boolean(consent?.revokedAt)}
          sharing={Boolean(consent?.scopes.sharing)}
          onGrant={(grantedBy, scopes) => {
            if (minor && !athlete.guardianName.trim()) {
              setError(t("Add a guardian name on the profile before consent."));
              toast.show(t("Add a guardian name on the profile before consent."));
              return;
            }
            setError("");
            commit((current) =>
              grantConsent(current, {
                id: crypto.randomUUID(),
                athleteId: athlete.id,
                grantedBy,
                scopes,
                actor: current.session?.name || "Coach",
              }),
            );
            toast.show(t("Consent granted. You can start a test."), { successHaptic: true });
            window.setTimeout(() => scrollScreenTop(), 50);
          }}
          onRevoke={() => {
            commit((current) => revokeConsent(current, athlete.id, current.session?.name || "Coach"));
            toast.show(t("Consent revoked. Grant it again to test."), { successHaptic: false });
            window.setTimeout(() => scrollToSection(consentRef.current), 60);
          }}
        />
      </div>
    </>
  );
}

function ConsentPanel({
  panelRef,
  minor,
  guardianName,
  athleteName,
  grantedBy,
  allowed,
  revoked,
  sharing,
  onGrant,
  onRevoke,
}: {
  panelRef: React.RefObject<HTMLElement | null>;
  minor: boolean;
  guardianName: string;
  athleteName: string;
  grantedBy: string;
  allowed: boolean;
  revoked: boolean;
  sharing: boolean;
  onGrant: (grantedBy: string, scopes: ConsentScopes) => void;
  onRevoke: () => void;
}) {
  const t = useT();
  const [by, setBy] = useState(grantedBy);
  const [scopes, setScopes] = useState<ConsentScopes>({
    capture: true,
    storage: true,
    analysis: true,
    sharing,
  });

  useEffect(() => {
    setBy(grantedBy);
  }, [grantedBy]);

  function toggle(key: keyof ConsentScopes) {
    setScopes((current) => ({ ...current, [key]: !current[key] }));
  }

  const ready = scopes.capture && scopes.storage && scopes.analysis && by.trim().length > 0;

  return (
    <section id="consent-panel" ref={panelRef}>
      <h2>{t("Consent")}</h2>
      <p className="note" style={{ marginTop: 12 }}>
        {minor
          ? `${t("Under 18. A guardian grants consent before any recording.")} ${guardianName ? t("Guardian on file: {name}.", { name: guardianName }) : t("Add a guardian name first.")}`
          : t("{name} can grant consent directly.", { name: athleteName })}
      </p>
      {revoked && !allowed ? (
        <p className="note" style={{ marginTop: 12 }}>
          {t("Consent revoked. Grant it again below to start a test.")}
        </p>
      ) : null}
      <p style={{ marginTop: 16 }}>
        <span className={allowed ? "pill pill-good" : revoked ? "pill pill-bad" : "pill pill-warn"}>
          {allowed ? t("Capture allowed") : revoked ? t("Consent revoked") : t("Not granted")}
        </span>
      </p>
      <label className="field">
        <span className="field-label">{t("Consent given by")}</span>
        <input className="input" value={by} onChange={(event) => setBy(event.target.value)} />
      </label>
      <div style={{ marginTop: 8 }}>
        {(
          [
            ["capture", t("Capture video on this device")],
            ["storage", t("Store the result on this device")],
            ["analysis", t("Analyse the attempt on this device")],
            ["sharing", t("Allow a later upload, only if you connect sync")],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="check">
            <input type="checkbox" checked={scopes[key]} onChange={() => toggle(key)} />
            {label}
          </label>
        ))}
      </div>
      <div className="actions" style={{ marginTop: 20 }}>
        <button className="btn btn-primary" type="button" disabled={!ready} onClick={() => onGrant(by, scopes)}>
          {t("Grant consent")}
        </button>
        <button className="btn btn-ghost" type="button" disabled={!allowed} onClick={onRevoke}>
          {t("Revoke")}
        </button>
      </div>
    </section>
  );
}
