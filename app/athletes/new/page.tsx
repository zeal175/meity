"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Screen } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { createAthlete } from "@/lib/actions";
import { useT } from "@/lib/i18n";
import { markNavDirection } from "@/lib/navMotion";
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

  useEffect(() => {
    document.title = `${t("New athlete")} · AthleteVision`;
    if (db?.session && !prefilled.current) {
      prefilled.current = true;
      setOrganisation(db.session.organisation);
    }
  }, [db, t]);

  useEffect(() => {
    if (createdId && db?.athletes.some((athlete) => athlete.id === createdId)) {
      toast.show(t("Athlete saved on this device."));
      markNavDirection("push");
      router.push(`/athletes/detail?id=${encodeURIComponent(createdId)}`);
    }
  }, [createdId, db, router, t, toast]);

  function save(event: React.FormEvent) {
    event.preventDefault();
    if (!db?.session) return;
    if (!name.trim() || !dob || !organisation.trim()) {
      setError(t("Name, date of birth, and organisation are required."));
      return;
    }
    if (dob > new Date().toISOString().slice(0, 10)) {
      setError(t("Date of birth cannot be in the future."));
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
    commit((current) =>
      createAthlete(current, {
        id,
        name,
        dob,
        sex,
        organisation,
        guardianName,
        motherHeightCm,
        fatherHeightCm,
        motherHeightSource: motherHeightCm == null ? null : motherSource,
        fatherHeightSource: fatherHeightCm == null ? null : fatherSource,
        actor: current.session?.name || "Coach",
      }),
    );
    setCreatedId(id);
  }

  return (
    <Screen>
      <p className="kicker">{t("Profile")}</p>
      <h1>{t("New athlete")}</h1>
      <p className="lede">{t("Age group is taken from the date of birth. Under 18 needs a guardian before any test.")}</p>
      <form onSubmit={save} style={{ maxWidth: 520 }}>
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
          <div className="segment" role="group" aria-label={t("Sex")}>
            <button type="button" className={sex === "female" ? "is-on" : ""} onClick={() => setSex("female")}>
              {t("Female")}
            </button>
            <button type="button" className={sex === "male" ? "is-on" : ""} onClick={() => setSex("male")}>
              {t("Male")}
            </button>
          </div>
          <span className="field-hint">{t("Used for the medicine ball weight and for comparisons with athletes of the same age and sex.")}</span>
        </div>
        <label className="field">
          <span className="field-label">{t("School or academy")}</span>
          <input
            className="input"
            value={organisation}
            onChange={(event) => setOrganisation(event.target.value)}
          />
        </label>
        <label className="field">
          <span className="field-label">{t("Guardian name")}</span>
          <input
            className="input"
            value={guardianName}
            onChange={(event) => setGuardianName(event.target.value)}
          />
          <span className="field-hint">{t("Required before testing if the athlete is under 18.")}</span>
        </label>
        <p className="section-label" style={{ marginTop: 24 }}>
          {t("Parental height")}
        </p>
        <p className="field-hint" style={{ marginBottom: 12 }}>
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
        <div className="actions" style={{ marginTop: 28 }}>
          <button className="btn btn-primary" type="submit">
            {t("Save profile")}
          </button>
        </div>
      </form>
    </Screen>
  );
}
