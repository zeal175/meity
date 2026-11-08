"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { Screen } from "@/components/Screen";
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
import { attemptsFor, canCapture, consentFor } from "@/lib/select";
import { useStore } from "@/lib/store";
import type { ConsentScopes, Sex, TestCode } from "@/lib/types";

function sessionHref(athleteId: string, code: TestCode): string {
  return `/assess/session?athleteId=${encodeURIComponent(athleteId)}&testCode=${encodeURIComponent(code)}`;
}

export default function AthleteDetailPage() {
  return (
    <Suspense fallback={<Screen><p className="kicker">AthleteVision</p></Screen>}>
      <AthleteDetailBody />
    </Suspense>
  );
}

function AthleteDetailBody() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  const { db } = useStore();
  const t = useT();
  const athlete = db?.athletes.find((item) => item.id === id);

  useEffect(() => {
    document.title = athlete ? `${athlete.name} · AthleteVision` : `${t("Athlete")} · AthleteVision`;
  }, [athlete, t]);

  return (
    <Screen>
      {db && athlete ? <Detail /> : db ? <p>{t("This athlete is not on this device.")}</p> : null}
    </Screen>
  );
}

function Detail() {
  const search = useSearchParams();
  const id = search.get("id") ?? "";
  const { db, commit } = useStore();
  const athlete = db?.athletes.find((item) => item.id === id);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const { t, lang } = useI18n();
  const index = useMemo(() => (db ? resultIndex(db) : null), [db]);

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
            <button className="btn btn-primary" type="button" disabled>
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
          {allowed ? (
            <Link className="btn btn-ghost" href={`/assess?athleteId=${encodeURIComponent(athlete.id)}`}>
              {t("All tests")}
            </Link>
          ) : null}
          <button className="btn btn-ghost" type="button" onClick={() => setEditing((value) => !value)}>
            {editing ? t("Close edit") : t("Edit profile")}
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
          {editing ? (
            <ProfileForm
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
              onSave={(fields) => {
                if (!fields.name.trim() || !fields.dob || !fields.organisation.trim()) {
                  setError(t("Name, date of birth, and organisation are required."));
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
              }}
            />
          ) : (
            <div className="facts">
              <p>
                <span>{t("Date of birth")}</span>
                {formatDob(athlete.dob, localeOf(lang))}
              </p>
              <p>
                <span>{t("Guardian")}</span>
                {athlete.guardianName || t("Not recorded")}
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
          )}
          {error ? <p className="error">{error}</p> : null}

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
          }}
          onRevoke={() =>
            commit((current) => revokeConsent(current, athlete.id, current.session?.name || "Coach"))
          }
        />
      </div>
    </>
  );
}

function ProfileForm({
  initial,
  onSave,
}: {
  initial: {
    name: string;
    dob: string;
    sex: Sex;
    organisation: string;
    guardianName: string;
    motherHeightCm: number | null;
    fatherHeightCm: number | null;
    motherHeightSource: import("@/lib/types").HeightSource | null;
    fatherHeightSource: import("@/lib/types").HeightSource | null;
  };
  onSave: (fields: {
    name: string;
    dob: string;
    sex: Sex;
    organisation: string;
    guardianName: string;
    motherHeightCm: number | null;
    fatherHeightCm: number | null;
    motherHeightSource: import("@/lib/types").HeightSource | null;
    fatherHeightSource: import("@/lib/types").HeightSource | null;
  }) => void;
}) {
  const t = useT();
  const [name, setName] = useState(initial.name);
  const [dob, setDob] = useState(initial.dob);
  const [sex, setSex] = useState<Sex>(initial.sex);
  const [organisation, setOrganisation] = useState(initial.organisation);
  const [guardianName, setGuardianName] = useState(initial.guardianName);
  const [motherHeight, setMotherHeight] = useState(initial.motherHeightCm?.toString() ?? "");
  const [fatherHeight, setFatherHeight] = useState(initial.fatherHeightCm?.toString() ?? "");
  const [motherSource, setMotherSource] = useState<"measured" | "reported">(
    initial.motherHeightSource ?? "reported",
  );
  const [fatherSource, setFatherSource] = useState<"measured" | "reported">(
    initial.fatherHeightSource ?? "reported",
  );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const motherHeightCm = motherHeight.trim() ? Math.round(Number(motherHeight)) : null;
        const fatherHeightCm = fatherHeight.trim() ? Math.round(Number(fatherHeight)) : null;
        onSave({
          name,
          dob,
          sex,
          organisation,
          guardianName,
          motherHeightCm: Number.isFinite(motherHeightCm) ? motherHeightCm : null,
          fatherHeightCm: Number.isFinite(fatherHeightCm) ? fatherHeightCm : null,
          motherHeightSource: motherHeightCm == null ? null : motherSource,
          fatherHeightSource: fatherHeightCm == null ? null : fatherSource,
        });
      }}
    >
      <label className="field">
        <span className="field-label">{t("Full name")}</span>
        <input className="input" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{t("Date of birth")}</span>
        <input className="input" type="date" value={dob} onChange={(event) => setDob(event.target.value)} />
      </label>
      <div className="field">
        <span className="field-label">{t("Sex")}</span>
        <div className="segment">
          <button type="button" className={sex === "female" ? "is-on" : ""} onClick={() => setSex("female")}>
            {t("Female")}
          </button>
          <button type="button" className={sex === "male" ? "is-on" : ""} onClick={() => setSex("male")}>
            {t("Male")}
          </button>
        </div>
      </div>
      <label className="field">
        <span className="field-label">{t("School or academy")}</span>
        <input className="input" value={organisation} onChange={(event) => setOrganisation(event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{t("Guardian name")}</span>
        <input className="input" value={guardianName} onChange={(event) => setGuardianName(event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">{t("Mother height (cm)")}</span>
        <input className="input" inputMode="numeric" value={motherHeight} onChange={(event) => setMotherHeight(event.target.value)} />
      </label>
      <div className="field">
        <span className="field-label">{t("Mother source")}</span>
        <div className="segment">
          <button type="button" className={motherSource === "measured" ? "is-on" : ""} onClick={() => setMotherSource("measured")}>
            {t("Measured")}
          </button>
          <button type="button" className={motherSource === "reported" ? "is-on" : ""} onClick={() => setMotherSource("reported")}>
            {t("Self-reported")}
          </button>
        </div>
      </div>
      <label className="field">
        <span className="field-label">{t("Father height (cm)")}</span>
        <input className="input" inputMode="numeric" value={fatherHeight} onChange={(event) => setFatherHeight(event.target.value)} />
      </label>
      <div className="field">
        <span className="field-label">{t("Father source")}</span>
        <div className="segment">
          <button type="button" className={fatherSource === "measured" ? "is-on" : ""} onClick={() => setFatherSource("measured")}>
            {t("Measured")}
          </button>
          <button type="button" className={fatherSource === "reported" ? "is-on" : ""} onClick={() => setFatherSource("reported")}>
            {t("Self-reported")}
          </button>
        </div>
      </div>
      <div className="actions" style={{ marginTop: 20 }}>
        <button className="btn btn-primary" type="submit">
          {t("Save profile")}
        </button>
      </div>
    </form>
  );
}

function ConsentPanel({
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
    <section>
      <h2>{t("Consent")}</h2>
      <p className="note" style={{ marginTop: 12 }}>
        {minor
          ? `${t("Under 18. A guardian grants consent before any recording.")} ${guardianName ? t("Guardian on file: {name}.", { name: guardianName }) : t("Add a guardian name first.")}`
          : t("{name} can grant consent directly.", { name: athleteName })}
      </p>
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
