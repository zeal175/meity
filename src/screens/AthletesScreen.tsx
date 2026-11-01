import { useApp } from "../app/context";
import { activeConsent, ageBand, ageInYears, bandLabel, consentAllowsAssessment } from "../domain/protocol";
import { ChevronIcon, PlusIcon } from "../ui/icons";
import { Button, Screen } from "../ui/ui";

export function AthletesScreen() {
  const { data, route, push, pop, commit } = useApp();
  if (route.name !== "athletes") return null;
  const purpose = route.purpose;

  return (
    <Screen
      title={purpose === "self" ? "Which athlete are you?" : "Athletes"}
      lede={
        purpose === "self"
          ? "Pick the profile this phone should keep opening. You can add yourself if you are not listed."
          : "Profiles live on this phone. Age group is worked out from the date of birth."
      }
      onBack={pop}
      footer={
        <Button onClick={() => push({ name: "athlete-form", purpose })}>
          <span style={{ display: "inline-flex", gap: 8, alignItems: "center", justifyContent: "center" }}>
            <PlusIcon width={18} height={18} />
            Add athlete
          </span>
        </Button>
      }
    >
      {data.athletes.length === 0 ? <p className="empty">No athletes yet.</p> : null}
      <div className="list">
        {data.athletes.map((athlete) => {
          const band = ageBand(athlete.dob);
          const age = ageInYears(athlete.dob);
          const allowed = consentAllowsAssessment(activeConsent(data.consents, athlete.id));
          return (
            <button
              key={athlete.id}
              type="button"
              className="row"
              onClick={() => {
                if (purpose === "self") {
                  commit((draft) => {
                    draft.selfAthleteId = athlete.id;
                    draft.role = "athlete";
                  });
                  push({ name: "home" });
                  return;
                }
                push({ name: "athlete-form", athleteId: athlete.id, purpose: "manage" });
              }}
            >
              <span className="num">{athlete.externalId.slice(-3)}</span>
              <span className="copy">
                <strong>{athlete.name}</strong>
                <p>
                  {band ? `${bandLabel(band)} · ${age} years` : "Date of birth needed"} · {allowed ? "Consent on" : "Consent needed"}
                </p>
              </span>
              <ChevronIcon />
            </button>
          );
        })}
      </div>
    </Screen>
  );
}
