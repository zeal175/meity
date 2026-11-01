import { useApp } from "../state";
import { activeConsent, ageBand, ageInYears, bandLabel, consentAllowsAssessment } from "../shared";
import { Button, Row, Screen } from "../ui";

export function AthletesScreen() {
  const { data, route, push, pop, commit, reset } = useApp();
  if (route.name !== "athletes") return null;
  const purpose = route.purpose;

  return (
    <Screen
      title={purpose === "self" ? "Which athlete are you?" : "Athletes"}
      lede={purpose === "self" ? "Pick the profile this phone should keep opening." : "Profiles live on this phone. Age group comes from the date of birth."}
      onBack={pop}
      footer={<Button onPress={() => push({ name: "athlete-form", purpose })}>Add athlete</Button>}
    >
      {data.athletes.map((athlete) => {
        const band = ageBand(athlete.dob);
        const age = ageInYears(athlete.dob);
        const allowed = consentAllowsAssessment(activeConsent(data.consents, athlete.id));
        return (
          <Row
            key={athlete.id}
            badge={athlete.name.slice(0, 1)}
            title={athlete.name}
            detail={`${band ? `${bandLabel(band)} · ${age} years` : "Date of birth needed"} · ${allowed ? "Consent on" : "Consent needed"}`}
            onPress={() => {
              if (purpose === "self") {
                commit((draft) => {
                  draft.selfAthleteId = athlete.id;
                  draft.role = "athlete";
                });
                reset({ name: "home" });
                return;
              }
              push({ name: "athlete-form", athleteId: athlete.id, purpose: "manage" });
            }}
          />
        );
      })}
    </Screen>
  );
}
