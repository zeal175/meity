"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Screen } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { createAthlete } from "@/lib/actions";
import { isMinor } from "@/lib/domain";
import { useT } from "@/lib/i18n";
import { markNavDirection } from "@/lib/navMotion";
import { isAthleteRole, linkSelfAthlete, selfAthleteId } from "@/lib/role";
import { useStore } from "@/lib/store";
import type { HeightSource, Sex } from "@/lib/types";

function parseHeight(raw: string): number | null {
  if (!raw.trim()) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 100 || value > 250) return null;
  return Math.round(value);
}

export default function NewAthletePage() {
  const { db, commit } = useStore();
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [name, setName] = useState("");
  const [dob, setDob] = useState("");
  const [sex, setSex] = useState<Sex>("female");
  const [organisation, setOrganisation] = useState("");
  const [guardianName, setGuardianName] = useState("");
  const [motherHeight, setMotherHeight] = useState("");
  const [fatherHeight, setFatherHeight] = useState("");
  const [motherSource, setMotherSource] = useState<HeightSource>("reported");
  const [fatherSource, setFatherSource] = useState<HeightSource>("reported");
  const [error, setError] = useState("");
  const [createdId, setCreatedId] = useState<string | null>(null);
  const prefilled = useRef(false);

  const athleteMode = isAthleteRole(db?.session);

  useEffect(() => {
    document.title = `${athleteMode ? t("New profile") : t("New athlete")} · ${t("AthleteVision")}`;
    if (db?.session && !prefilled.current) {
      prefilled.current = true;
      setOrganisation(db.session.organisation);
      if (isAthleteRole(db.session)) {
        setName(db.session.name);
      }
    }
  }, [db, t, athleteMode]);

  useEffect(() => {
    if (!db || !athleteMode) return;
    const existing = selfAthleteId(db);
    if (existing) {
      markNavDirection("fade");
      router.replace(`/athletes/detail?id=${encodeURIComponent(existing)}`);
    }
  }, [athleteMode, db, router]);

  useEffect(() => {
    if (createdId && db?.athletes.some((athlete) => athlete.id === createdId)) {
      toast.show(athleteMode ? t("Profile saved on this device.") : t("Athlete saved on this device."), {
        successHaptic: true,
      });
      markNavDirection("push");
      router.push(`/athletes/detail?id=${encodeURIComponent(createdId)}`);
    }
  }, [athleteMode, createdId, db, router, t, toast]);

  const needsGuardian = Boolean(dob) && isMinor(dob);

  useEffect(() => {
    if (dob && !isMinor(dob)) setGuardianName("");
  }, [dob]);

  function save(event: React.FormEvent) {
    event.preventDefault();
    if (!db?.session) return;
    if (athleteMode && selfAthleteId(db)) {
      setError(t("You already have a profile on this device."));
      return;
    }
    if (!name.trim() || !dob || !organisation.trim()) {
      setError(t("Name, date of birth, and organisation are required."));
      return;
    }
    if (dob > new Date().toISOString().slice(0, 10)) {
      setError(t("Date of birth cannot be in the future."));
      return;
    }
    if (isMinor(dob) && !guardianName.trim()) {
      setError(t("Guardian name is required for athletes under 18."));
      return;
    }
    const motherHeightCm = parseHeight(motherHeight);
    const fatherHeightCm = parseHeight(fatherHeight);
    if (motherHeight.trim() && motherHeightCm == null) {
      setError(t("Mother height must be a centimetre value between 100 and 250."));
      return;
    }
    if (fatherHeight.trim() && fatherHeightCm == null) {
      setError(t("Father height must be a centimetre value between 100 and 250."));
      return;
    }
    const id = crypto.randomUUID();
    commit((current) => {
      let next = createAthlete(current, {
        id,
        name,
        dob,
        sex,
        organisation,
        guardianName: isMinor(dob) ? guardianName : "",
        motherHeightCm,
        fatherHeightCm,
        motherHeightSource: motherHeightCm == null ? null : motherSource,
        fatherHeightSource: fatherHeightCm == null ? null : fatherSource,
        actor: current.session?.name || "Coach",
      });
      if (isAthleteRole(next.session)) next = linkSelfAthlete(next, id);
      return next;
    });
    setCreatedId(id);
  }

  return (
    <Screen>
      <div className="profile-page">
        <p className="kicker">{t("Profile")}</p>
        <div className="page-head">
          <div>
            <h1>{athleteMode ? t("New profile") : t("New athlete")}</h1>
            <p className="lede">
              {athleteMode
                ? t("This is your profile on this phone. Age group comes from date of birth. Under 18 needs a guardian before any test.")
                : t("Age group is taken from the date of birth. Under 18 needs a guardian before any test.")}
            </p>
          </div>
        </div>
        <form className="profile-form" onSubmit={save}>
          <label className="field">
            <span className="field-label">{t("Full name")}</span>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" autoFocus />
          </label>
          <label className="field">
            <span className="field-label">{t("Date of birth")}</span>
            <input className="input" type="date" value={dob} onChange={(event) => setDob(event.target.value)} />
          </label>
          <div className="field">
            <span className="field-label">{t("Sex")}</span>
            <div className="segment" role="group" aria-label={t("Sex")}>
              <button type="button" className={sex === "female" ? "is-on" : ""} onClick={() => setSex("female")}>
                {t("Female")}
              </button>
              <button type="button" className={sex === "male" ? "is-on" : ""} onClick={() => setSex("male")}>
                {t("Male")}
              </button>
            </div>
            <span className="field-hint">
              {t("Used for the medicine ball weight and for comparisons with athletes of the same age and sex.")}
            </span>
          </div>
          <label className="field">
            <span className="field-label">{t("School or academy")}</span>
            <input
              className="input"
              value={organisation}
              onChange={(event) => setOrganisation(event.target.value)}
            />
          </label>
          {needsGuardian ? (
            <label className="field">
              <span className="field-label">{t("Guardian name")}</span>
              <input
                className="input"
                value={guardianName}
                onChange={(event) => setGuardianName(event.target.value)}
                required
              />
              <span className="field-hint">{t("Required for athletes under 18. Linked to date of birth.")}</span>
            </label>
          ) : dob ? (
            <p className="field-hint" style={{ marginTop: 12 }}>
              {t("Guardian is not required for adults (18 or over).")}
            </p>
          ) : null}
          <p className="section-label" style={{ marginTop: 24 }}>
            {t("Parental height")}
          </p>
          <p className="field-hint" style={{ marginBottom: 4 }}>
            {t("Optional. Used only for estimated adult height. Not a fitness score.")}
          </p>
          <label className="field">
            <span className="field-label">{t("Mother height (cm)")}</span>
            <input
              className="input"
              inputMode="numeric"
              value={motherHeight}
              onChange={(event) => setMotherHeight(event.target.value)}
            />
          </label>
          <div className="field">
            <span className="field-label">{t("Mother source")}</span>
            <div className="segment" role="group" aria-label={t("Mother height source")}>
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
            <input
              className="input"
              inputMode="numeric"
              value={fatherHeight}
              onChange={(event) => setFatherHeight(event.target.value)}
            />
          </label>
          <div className="field">
            <span className="field-label">{t("Father source")}</span>
            <div className="segment" role="group" aria-label={t("Father height source")}>
              <button type="button" className={fatherSource === "measured" ? "is-on" : ""} onClick={() => setFatherSource("measured")}>
                {t("Measured")}
              </button>
              <button type="button" className={fatherSource === "reported" ? "is-on" : ""} onClick={() => setFatherSource("reported")}>
                {t("Self-reported")}
              </button>
            </div>
          </div>
          {error ? <p className="error">{error}</p> : null}
          <div className="actions">
            <button className="btn btn-primary" type="submit">
              {t("Save profile")}
            </button>
          </div>
        </form>
      </div>
    </Screen>
  );
}
