import { useState } from "react";
import { Text, View } from "react-native";
import { useApp } from "../state";
import { activeConsent, ageBand, ageInYears, bandLabel, consentAllowsAssessment, isMinor, type Athlete, type Sex } from "../shared";
import { uid } from "../storage";
import { colors } from "../theme";
import { Button, Choice, Field, Screen, TextField } from "../ui";

function nextExternalId(athletes: Athlete[]): string {
  const used = athletes.map((athlete) => {
    const match = /^ATH-(\d+)$/.exec(athlete.externalId);
    return match ? Number(match[1]) : 0;
  });
  return `ATH-${String(Math.max(0, ...used) + 1).padStart(3, "0")}`;
}

export function AthleteFormScreen() {
  const { data, route, pop, push, commit, reset } = useApp();
  const page = route.name === "athlete-form" ? route : null;
  const existing = data.athletes.find((athlete) => athlete.id === page?.athleteId);
  const [name, setName] = useState(existing?.name ?? "");
  const [externalId, setExternalId] = useState(existing?.externalId ?? nextExternalId(data.athletes));
  const [dob, setDob] = useState(existing?.dob ?? "");
  const [sex, setSex] = useState<Sex | null>(existing?.sex ?? null);
  const [organisation, setOrganisation] = useState(existing?.organisation ?? "");
  const [guardianName, setGuardianName] = useState(existing?.guardianName ?? "");
  const [confirming, setConfirming] = useState(false);
  if (!page) return null;

  const age = dob ? ageInYears(dob) : null;
  const band = dob ? ageBand(dob) : null;
  const minor = dob ? isMinor(dob) : false;
  const ready = Boolean(name.trim() && externalId.trim() && organisation.trim() && sex && band && age != null && age >= 0 && (!minor || guardianName.trim()));
  const consent = existing ? activeConsent(data.consents, existing.id) : null;

  function save() {
    if (!ready || !sex || !page) return;
    const athlete: Athlete = {
      id: existing?.id ?? uid(),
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
      const assessmentIds = new Set(draft.assessments.filter((row) => row.athleteId === existing.id).map((row) => row.id));
      draft.athletes = draft.athletes.filter((row) => row.id !== existing.id);
      draft.consents = draft.consents.filter((row) => row.athleteId !== existing.id);
      draft.assessments = draft.assessments.filter((row) => row.athleteId !== existing.id);
      draft.attempts = draft.attempts.filter((row) => !assessmentIds.has(row.assessmentId));
      if (draft.selfAthleteId === existing.id) draft.selfAthleteId = null;
    });
    pop();
  }

  return (
    <Screen
      title={existing ? "Edit athlete" : "New athlete"}
      lede="The date of birth sets the age group. Under 18, a guardian has to consent before any test."
      onBack={pop}
      footer={<Button disabled={!ready} onPress={save}>Save athlete</Button>}
    >
      <Field label="Name">
        <TextField value={name} onChangeText={setName} />
      </Field>
      <Field label="Athlete ID">
        <TextField value={externalId} onChangeText={setExternalId} />
      </Field>
      <Field label="Date of birth" hint="Year-month-day, for example 2015-06-01.">
        <TextField value={dob} onChangeText={setDob} placeholder="2015-06-01" />
      </Field>
      {band && age != null ? <Text style={{ marginTop: 8, color: colors.muted }}>{bandLabel(band)} · {age} years{minor ? " · guardian consent required" : ""}</Text> : null}
      <Choice selected={sex === "female"} title="Female" detail="Medicine ball is 1 kg at every age." onPress={() => setSex("female")} />
      <Choice selected={sex === "male"} title="Male" detail="Medicine ball is 1 kg under 12, and 2 kg from 12." onPress={() => setSex("male")} />
      <Field label="School or academy">
        <TextField value={organisation} onChangeText={setOrganisation} />
      </Field>
      {minor ? (
        <Field label="Guardian name" hint="Needed before a test can start.">
          <TextField value={guardianName} onChangeText={setGuardianName} />
        </Field>
      ) : null}
      {existing ? (
        <View style={{ marginTop: 28, gap: 10 }}>
          <Text style={{ fontWeight: "700" }}>{consentAllowsAssessment(consent) ? `Consent granted by ${consent?.grantedBy}.` : "No active consent."}</Text>
          <Button tone="secondary" onPress={() => push({ name: "consent", subjectId: existing.id })}>
            {consentAllowsAssessment(consent) ? "Update consent" : "Record consent"}
          </Button>
          <Button tone="secondary" onPress={() => push({ name: "report", athleteId: existing.id })}>View report</Button>
          {confirming ? (
            <View style={{ gap: 10 }}>
              <Text>Delete {existing.name} and every result stored on this phone?</Text>
              <Button tone="secondary" onPress={() => setConfirming(false)}>Keep</Button>
              <Button onPress={remove}>Delete</Button>
            </View>
          ) : (
            <Button tone="quiet" onPress={() => setConfirming(true)}>Delete athlete</Button>
          )}
        </View>
      ) : null}
    </Screen>
  );
}
