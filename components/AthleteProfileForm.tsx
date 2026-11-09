"use client";

import { useEffect, useState } from "react";
import { isMinor } from "@/lib/domain";
import { useT } from "@/lib/i18n";
import type { HeightSource, Sex } from "@/lib/types";

export type AthleteProfileFields = {
  name: string;
  dob: string;
  sex: Sex;
  organisation: string;
  guardianName: string;
  motherHeightCm: number | null;
  fatherHeightCm: number | null;
  motherHeightSource: HeightSource | null;
  fatherHeightSource: HeightSource | null;
};

export function AthleteProfileForm({
  initial,
  onSave,
  onCancel,
}: {
  initial: AthleteProfileFields;
  onSave: (fields: AthleteProfileFields) => void;
  onCancel?: () => void;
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
  const needsGuardian = Boolean(dob) && isMinor(dob);

  useEffect(() => {
    if (dob && !isMinor(dob)) setGuardianName("");
  }, [dob]);

  return (
    <form
      id="athlete-profile-form"
      className="profile-form"
      onSubmit={(event) => {
        event.preventDefault();
        const motherHeightCm = motherHeight.trim() ? Math.round(Number(motherHeight)) : null;
        const fatherHeightCm = fatherHeight.trim() ? Math.round(Number(fatherHeight)) : null;
        onSave({
          name,
          dob,
          sex,
          organisation,
          guardianName: isMinor(dob) ? guardianName : "",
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
        <p className="field-hint" style={{ marginBottom: 12 }}>
          {t("Guardian is not required for adults (18 or over).")}
        </p>
      ) : null}
      <p className="section-label" style={{ marginTop: 24 }}>
        {t("Parental height")}
      </p>
      <p className="field-hint" style={{ marginBottom: 12 }}>
        {t("Optional. Used only for estimated adult height. Not a fitness score.")}
      </p>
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
      <div className="actions">
        <button className="btn btn-primary" type="submit">
          {t("Save profile")}
        </button>
        {onCancel ? (
          <button className="btn btn-ghost" type="button" onClick={onCancel}>
            {t("Cancel")}
          </button>
        ) : null}
      </div>
    </form>
  );
}
