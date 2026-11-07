"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Screen } from "@/components/Screen";
import { grantConsent, revokeConsent, updateAthlete } from "@/lib/actions";
import {
  ageGroup,
  ageGroupLabel,
  ageYears,
  formatDob,
  formatMeasurement,
  formatWhen,
  getProtocol,
  isMinor,
  methodLabel,
  pickBest,
} from "@/lib/domain";
import { attemptsFor, canCapture, consentFor } from "@/lib/select";
import { useStore } from "@/lib/store";
import type { ConsentScopes, Sex } from "@/lib/types";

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
  const { db, commit } = useStore();
  const athlete = db?.athletes.find((item) => item.id === id);

  useEffect(() => {
    document.title = athlete ? `${athlete.name} · AthleteVision` : "Athlete · AthleteVision";
  }, [athlete]);

  return (
    <Screen>
      {db && athlete ? <Detail /> : db ? <p>This athlete is not on this device.</p> : null}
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

  if (!db || !athlete || !db.session) return null;

  const consent = consentFor(db, athlete.id);
  const allowed = canCapture(consent);
  const minor = isMinor(athlete.dob);
  const group = ageGroup(athlete.dob);
  const history = db.assessments
    .filter((item) => item.athleteId === athlete.id)
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));

  return (
    <>
      <p className="kicker">{athlete.externalId}</p>
      <div className="page-head">
        <div>
          <h1>{athlete.name}</h1>
          <p className="lede">
            {ageGroupLabel(group)} · {ageYears(athlete.dob)} yrs · {athlete.sex === "female" ? "Female" : "Male"} ·{" "}
            {athlete.organisation}
          </p>
        </div>
        <div className="actions">
          {allowed ? (
            <Link className="btn btn-primary" href={`/assess?athleteId=${encodeURIComponent(athlete.id)}`}>
              Start assessment
            </Link>
          ) : (
            <button className="btn btn-primary" type="button" disabled>
              Consent required
            </button>
          )}
          <button className="btn btn-ghost" type="button" onClick={() => setEditing((value) => !value)}>
            {editing ? "Close edit" : "Edit profile"}
          </button>
        </div>
      </div>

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
                  setError("Name, date of birth, and organisation are required.");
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
                <span>Date of birth</span>
                {formatDob(athlete.dob)}
              </p>
              <p>
                <span>Guardian</span>
                {athlete.guardianName || "Not recorded"}
              </p>
              <p>
                <span>Age status</span>
                {minor ? "Under 18, guardian consent required" : "18 or over"}
              </p>
              <p>
                <span>Mother height</span>
                {athlete.motherHeightCm == null
                  ? "Not recorded"
                  : `${athlete.motherHeightCm} cm · ${athlete.motherHeightSource === "measured" ? "Measured" : "Self-reported"}`}
              </p>
              <p>
                <span>Father height</span>
                {athlete.fatherHeightCm == null
                  ? "Not recorded"
                  : `${athlete.fatherHeightCm} cm · ${athlete.fatherHeightSource === "measured" ? "Measured" : "Self-reported"}`}
              </p>
            </div>
          )}
          {error ? <p className="error">{error}</p> : null}

          <div className="block">
            <h2>History</h2>
            {history.length === 0 ? (
              <p className="note" style={{ marginTop: 12 }}>
                No saved assessments yet.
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
                        <strong>{protocol?.name}</strong>
                        <p className="meta">
                          {formatWhen(assessment.capturedAt)} · {assessment.variantLabel} · {attempts.length}{" "}
                          {attempts.length === 1 ? "attempt" : "attempts"}
                        </p>
                      </div>
                      <div className="person-side">
                        <span className="pill">
                          {best?.method === "demo" ? methodLabel(best.method) : "On device"}
                        </span>
                        <span className="meta">
                          {best && protocol && best.value != null
                            ? `${best.method === "demo" ? `${methodLabel(best.method)} · ` : "Best "}${formatMeasurement(best.value, protocol)} ${protocol.unit}`
                            : "No valid score"}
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
              setError("Add a guardian name on the profile before consent.");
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
        <span className="field-label">Full name</span>
        <input className="input" value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">Date of birth</span>
        <input className="input" type="date" value={dob} onChange={(event) => setDob(event.target.value)} />
      </label>
      <div className="field">
        <span className="field-label">Sex</span>
        <div className="segment">
          <button type="button" className={sex === "female" ? "is-on" : ""} onClick={() => setSex("female")}>
            Female
          </button>
          <button type="button" className={sex === "male" ? "is-on" : ""} onClick={() => setSex("male")}>
            Male
          </button>
        </div>
      </div>
      <label className="field">
        <span className="field-label">School or academy</span>
        <input className="input" value={organisation} onChange={(event) => setOrganisation(event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">Guardian name</span>
        <input className="input" value={guardianName} onChange={(event) => setGuardianName(event.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">Mother height (cm)</span>
        <input className="input" inputMode="numeric" value={motherHeight} onChange={(event) => setMotherHeight(event.target.value)} />
      </label>
      <div className="field">
        <span className="field-label">Mother source</span>
        <div className="segment">
          <button type="button" className={motherSource === "measured" ? "is-on" : ""} onClick={() => setMotherSource("measured")}>
            Measured
          </button>
          <button type="button" className={motherSource === "reported" ? "is-on" : ""} onClick={() => setMotherSource("reported")}>
            Self-reported
          </button>
        </div>
      </div>
      <label className="field">
        <span className="field-label">Father height (cm)</span>
        <input className="input" inputMode="numeric" value={fatherHeight} onChange={(event) => setFatherHeight(event.target.value)} />
      </label>
      <div className="field">
        <span className="field-label">Father source</span>
        <div className="segment">
          <button type="button" className={fatherSource === "measured" ? "is-on" : ""} onClick={() => setFatherSource("measured")}>
            Measured
          </button>
          <button type="button" className={fatherSource === "reported" ? "is-on" : ""} onClick={() => setFatherSource("reported")}>
            Self-reported
          </button>
        </div>
      </div>
      <div className="actions" style={{ marginTop: 20 }}>
        <button className="btn btn-primary" type="submit">
          Save profile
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
      <h2>Consent</h2>
      <p className="note" style={{ marginTop: 12 }}>
        {minor
          ? `Under 18. A guardian grants consent before any recording. ${guardianName ? `Guardian on file: ${guardianName}.` : "Add a guardian name first."}`
          : `${athleteName} can grant consent directly.`}
      </p>
      <p style={{ marginTop: 16 }}>
        <span className={allowed ? "pill pill-good" : revoked ? "pill pill-bad" : "pill pill-warn"}>
          {allowed ? "Capture allowed" : revoked ? "Consent revoked" : "Not granted"}
        </span>
      </p>
      <label className="field">
        <span className="field-label">Consent given by</span>
        <input className="input" value={by} onChange={(event) => setBy(event.target.value)} />
      </label>
      <div style={{ marginTop: 8 }}>
        {(
          [
            ["capture", "Capture video on this device"],
            ["storage", "Store the result on this device"],
            ["analysis", "Analyse the attempt on this device"],
            ["sharing", "Allow a later upload, only if you connect sync"],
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
          Grant consent
        </button>
        <button className="btn btn-ghost" type="button" disabled={!allowed} onClick={onRevoke}>
          Revoke
        </button>
      </div>
    </section>
  );
}
