"use client";

import { useEffect, useState } from "react";
import { Req, TextField } from "@/components/Field";
import { ageProblem, isMinor } from "@/lib/domain";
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

type Field = "name" | "dob" | "sex" | "organisation" | "guardian" | "mother" | "father";

function parseHeight(raw: string): number | null {
  const value = Number(raw.trim());
  if (!raw.trim() || !Number.isFinite(value) || value < 100 || value > 250) return null;
  return Math.round(value);
}

/**
 * The athlete profile, for a new profile and for edits. Mandatory fields carry a * and are
 * checked as soon as they are left, and again on save.
 *
 * `fromLogin`: an athlete's own profile. Name and academy come from the login and are shown,
 * not asked again.
 */
export function AthleteProfileForm({
  initial,
  fromLogin = false,
  submitLabel,
  onSave,
  onCancel,
}: {
  initial: Partial<AthleteProfileFields>;
  fromLogin?: boolean;
  submitLabel?: string;
  onSave: (fields: AthleteProfileFields) => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(initial.name ?? "");
  const [dob, setDob] = useState(initial.dob ?? "");
  const [sex, setSex] = useState<Sex | null>(initial.sex ?? null);
  const [organisation, setOrganisation] = useState(initial.organisation ?? "");
  const [guardianName, setGuardianName] = useState(initial.guardianName ?? "");
  const [motherHeight, setMotherHeight] = useState(initial.motherHeightCm?.toString() ?? "");
  const [fatherHeight, setFatherHeight] = useState(initial.fatherHeightCm?.toString() ?? "");
  const [motherMeasured, setMotherMeasured] = useState(initial.motherHeightSource === "measured");
  const [fatherMeasured, setFatherMeasured] = useState(initial.fatherHeightSource === "measured");
  const [touched, setTouched] = useState<Partial<Record<Field, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (fromLogin) {
      setName(initial.name ?? "");
      setOrganisation(initial.organisation ?? "");
    }
  }, [fromLogin, initial.name, initial.organisation]);

  const minor = Boolean(dob) && isMinor(dob);
  const problems: Partial<Record<Field, string>> = {};
  if (!name.trim()) problems.name = t("Enter the full name.");
  if (!dob) problems.dob = t("Enter the date of birth.");
  else {
    const age = ageProblem(dob);
    if (age) problems.dob = t(age.text, age.params);
  }
  if (!sex) problems.sex = t("Choose a gender.");
  if (!organisation.trim()) problems.organisation = t("Enter the school or academy.");
  if (minor && !guardianName.trim()) problems.guardian = t("Under 18: enter a parent or guardian.");
  if (motherHeight.trim() && parseHeight(motherHeight) == null) problems.mother = t("Enter a height between 100 and 250 cm.");
  if (fatherHeight.trim() && parseHeight(fatherHeight) == null) problems.father = t("Enter a height between 100 and 250 cm.");
  const shown = (field: Field) => (submitted || touched[field] ? problems[field] : undefined);
  const leave = (field: Field) => () => setTouched((current) => ({ ...current, [field]: true }));

  return (
    <form
      id="athlete-profile-form"
      className="profile-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setSubmitted(true);
        if (Object.keys(problems).length || !sex) {
          // Bring the first problem into view.
          window.setTimeout(() => document.querySelector(".profile-form .has-error")?.scrollIntoView({ block: "center", behavior: "smooth" }), 30);
          return;
        }
        const motherHeightCm = parseHeight(motherHeight);
        const fatherHeightCm = parseHeight(fatherHeight);
        onSave({
          name: name.trim(),
          dob,
          sex,
          organisation: organisation.trim(),
          guardianName: minor ? guardianName.trim() : "",
          motherHeightCm,
          fatherHeightCm,
          motherHeightSource: motherHeightCm == null ? null : motherMeasured ? "measured" : "reported",
          fatherHeightSource: fatherHeightCm == null ? null : fatherMeasured ? "measured" : "reported",
        });
      }}
    >
      {fromLogin ? (
        <div className="login-facts">
          <p>
            <span>{t("Name")}</span>
            <strong>{name}</strong>
          </p>
          <p>
            <span>{t("School or academy")}</span>
            <strong>{organisation}</strong>
          </p>
        </div>
      ) : (
        <TextField label={t("Full name")} required error={shown("name")}>
          <input className="input" value={name} autoComplete="off" onChange={(event) => setName(event.target.value)} onBlur={leave("name")} />
        </TextField>
      )}
      <TextField label={t("Date of birth")} required error={shown("dob")}>
        <input
          className="input"
          type="date"
          value={dob}
          max={new Date().toISOString().slice(0, 10)}
          onChange={(event) => {
            setDob(event.target.value);
            setTouched((current) => ({ ...current, dob: true }));
          }}
          onBlur={leave("dob")}
        />
      </TextField>
      <div className={shown("sex") ? "field has-error" : "field"}>
        <span className="field-label">
          {t("Gender")}
          <Req />
        </span>
        <div className="segment" role="radiogroup" aria-label={t("Gender")}>
          <button type="button" role="radio" aria-checked={sex === "male"} className={sex === "male" ? "is-on" : ""} onClick={() => setSex("male")}>
            {t("Male")}
          </button>
          <button type="button" role="radio" aria-checked={sex === "female"} className={sex === "female" ? "is-on" : ""} onClick={() => setSex("female")}>
            {t("Female")}
          </button>
        </div>
        {shown("sex") ? <span className="field-error">{shown("sex")}</span> : null}
      </div>
      {fromLogin ? null : (
        <TextField label={t("School or academy")} required error={shown("organisation")}>
          <input className="input" value={organisation} onChange={(event) => setOrganisation(event.target.value)} onBlur={leave("organisation")} />
        </TextField>
      )}
      {minor ? (
        <TextField label={t("Parent or guardian")} required error={shown("guardian")}>
          <input className="input" value={guardianName} onChange={(event) => setGuardianName(event.target.value)} onBlur={leave("guardian")} />
        </TextField>
      ) : null}

      <div className="field-pair">
        <HeightField
          label={t("Mother's height")}
          value={motherHeight}
          measured={motherMeasured}
          error={shown("mother")}
          onChange={setMotherHeight}
          onMeasured={setMotherMeasured}
          onBlur={leave("mother")}
        />
        <HeightField
          label={t("Father's height")}
          value={fatherHeight}
          measured={fatherMeasured}
          error={shown("father")}
          onChange={setFatherHeight}
          onMeasured={setFatherMeasured}
          onBlur={leave("father")}
        />
      </div>

      <p className="form-legend">
        <b className="req">*</b> {t("Required")}
      </p>
      {submitted && Object.keys(problems).length ? (
        <p className="error" role="alert">
          {t("Fill the fields marked in red.")}
        </p>
      ) : null}
      <div className="actions">
        <button className="btn btn-primary" type="submit">
          {submitLabel ?? t("Save profile")}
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

function HeightField({
  label,
  value,
  measured,
  error,
  onChange,
  onMeasured,
  onBlur,
}: {
  label: string;
  value: string;
  measured: boolean;
  error?: string;
  onChange: (value: string) => void;
  onMeasured: (value: boolean) => void;
  onBlur: () => void;
}) {
  const t = useT();
  return (
    <div className={error ? "field has-error" : "field"}>
      <label className="field-label" htmlFor={`h-${label}`}>
        {label} <span className="field-optional">({t("optional")})</span>
      </label>
      <div className="input-unit">
        <input
          id={`h-${label}`}
          className="input"
          inputMode="numeric"
          placeholder="—"
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/[^\d.]/g, ""))}
          onBlur={onBlur}
        />
        <span>{t("cm")}</span>
      </div>
      {value.trim() ? (
        <label className="check check-sm">
          <input type="checkbox" checked={measured} onChange={(event) => onMeasured(event.target.checked)} />
          {t("Measured")}
        </label>
      ) : null}
      {error ? <span className="field-error">{error}</span> : null}
    </div>
  );
}
