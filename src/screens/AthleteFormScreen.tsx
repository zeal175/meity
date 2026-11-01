import { useState } from "react";
import { useApp } from "../app/context";
import { activeConsent, ageBand, ageInYears, bandLabel, consentAllowsAssessment, isMinor } from "../domain/protocol";
import type { Athlete, Sex } from "../domain/types";
import { Button, Field, Screen } from "../ui/ui";

function nextExternalId(athletes: Athlete[]): string {
  const used = athletes.map((athlete) => {
    const match = /^ATH-(\d+)$/.exec(athlete.externalId);
    return match ? Number(match[1]) : 0;
  });
  const next = Math.max(0, ...used) + 1;
  return `ATH-${String(next).padStart(3, "0")}`;
}

export function AthleteFormScreen() {
  const { data, route, pop, push, commit, reset } = useApp();
  if (route.name !== "athlete-form") return null;
  const page = route;
  const existing = data.athletes.find((athlete) => athlete.id === page.athleteId);
  const [name, setName] = useState(existing?.name ?? "");
  const [externalId, setExternalId] = useState(existing?.externalId ?? nextExternalId(data.athletes));
  const [dob, setDob] = useState(existing?.dob ?? "");
  const [sex, setSex] = useState<Sex | null>(existing?.sex ?? null);
  const [organisation, setOrganisation] = useState(existing?.organisation ?? "");
  const [guardianName, setGuardianName] = useState(existing?.guardianName ?? "");
  const [confirming, setConfirming] = useState(false);

  const age = dob ? ageInYears(dob) : null;
  const band = dob ? ageBand(dob) : null;
  const minor = dob ? isMinor(dob) : false;
  const ready = Boolean(name.trim() && externalId.trim() && organisation.trim() && sex && band && age != null && age >= 0 && (!minor || guardianName.trim()));

  function save() {
    if (!ready || !sex || !band) return;
    const athlete: Athlete = {
      id: existing?.id ?? crypto.randomUUID(),
      externalId: externalId.trim(),
      name: name.trim(),
      dob,
      sex,
      organisation: organisation.trim(),
      guardianName: guardianName.trim(),
    };
    commit((draft) => {
      const index = draft.athletes.findIndex((row) => row.id === athlete.id);
      if (index >= 0) draft.athletes[index] = athlete;
      else draft.athletes.push(athlete);
      if (page.purpose === "self") draft.selfAthleteId = athlete.id;
    });
    if (page.purpose === "self") reset({ name: "home" });
    else pop();
  }

  function remove() {
    if (!existing) return;
    commit((draft) => {
      const assessmentIds = new Set(
        draft.assessments.filter((row) => row.athleteId === existing.id).map((row) => row.id),
      );
      draft.athletes = draft.athletes.filter((row) => row.id !== existing.id);
      draft.consents = draft.consents.filter((row) => row.athleteId !== existing.id);
      draft.assessments = draft.assessments.filter((row) => row.athleteId !== existing.id);
      draft.attempts = draft.attempts.filter((row) => !assessmentIds.has(row.assessmentId));
      if (draft.selfAthleteId === existing.id) draft.selfAthleteId = null;
    });
    pop();
  }

  const consent = existing ? activeConsent(data.consents, existing.id) : null;

  return (
    <Screen
      title={existing ? "Edit athlete" : "New athlete"}
      lede="The date of birth sets the age group. Under 18, a guardian has to consent before any test."
      onBack={pop}
      footer={<Button disabled={!ready} onClick={save}>Save athlete</Button>}
    >
      <Field label="Name">
        <input value={name} onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field label="Athlete ID">
        <input value={externalId} onChange={(event) => setExternalId(event.target.value)} />
      </Field>
      <Field label="Date of birth">
        <input type="date" value={dob} onChange={(event) => setDob(event.target.value)} />
      </Field>
      {band && age != null ? (
        <p className="meta">
          {bandLabel(band)} · {age} years{minor ? " · guardian consent required" : ""}
        </p>
      ) : null}
      <div className="choices">
        {(["female", "male"] as const).map((option) => (
          <button key={option} type="button" className="choice" aria-pressed={sex === option} onClick={() => setSex(option)}>
            <span style={{ gridColumn: "1 / -1" }}>
              <strong>{option === "female" ? "Female" : "Male"}</strong>
              <p>{option === "female" ? "Medicine ball is 1 kg at every age." : "Medicine ball is 1 kg under 12, and 2 kg from 12."}</p>
            </span>
          </button>
        ))}
      </div>
      <Field label="School or academy">
        <input value={organisation} onChange={(event) => setOrganisation(event.target.value)} />
      </Field>
      {minor ? (
        <Field label="Guardian name" hint="Needed before a test can start.">
          <input value={guardianName} onChange={(event) => setGuardianName(event.target.value)} />
        </Field>
      ) : null}

      {existing ? (
        <div className="section">
          <h2>Consent</h2>
          <p className="hint">
            {consentAllowsAssessment(consent) ? `Granted by ${consent?.grantedBy}.` : "No active consent."}
          </p>
          <div className="stack">
            <Button tone="secondary" onClick={() => push({ name: "consent", subjectId: existing.id })}>
              {consentAllowsAssessment(consent) ? "Update consent" : "Record consent"}
            </Button>
            <Button tone="secondary" onClick={() => push({ name: "report", athleteId: existing.id })}>
              View report
            </Button>
          </div>
          {confirming ? (
            <div className="confirm">
              <p>Delete {existing.name} and every result stored on this device?</p>
              <div className="actions">
                <Button tone="secondary" onClick={() => setConfirming(false)}>
                  Keep
                </Button>
                <Button onClick={remove}>Delete</Button>
              </div>
            </div>
          ) : (
            <Button tone="quiet" onClick={() => setConfirming(true)}>
              Delete athlete
            </Button>
          )}
        </div>
      ) : null}
    </Screen>
  );
}
