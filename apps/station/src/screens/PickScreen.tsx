import { useState } from "react";
import { useApp } from "../state";
import { activeConsent, ageBand, bandLabel, consentAllowsAssessment, getTest, routeForRun } from "../shared";
import { Button, Row, Screen } from "../ui";

export function PickScreen() {
  const { data, route, pop, push } = useApp();
  const [picked, setPicked] = useState<string[]>([]);
  if (route.name !== "pick") return null;
  const page = route;

  function toggle(id: string) {
    setPicked((current) => {
      if (current.includes(id)) return current.filter((row) => row !== id);
      if (page.mode === "pair" && current.length >= 2) return [current[1], id];
      return [...current, id];
    });
  }

  function start() {
    if (page.mode === "queue") {
      const first = picked[0];
      if (!first) return;
      push(routeForRun(data, { testId: page.testId, athleteId: first, queueIds: picked, queueIndex: 0 }));
      return;
    }
    if (page.mode === "pair" && picked.length === 2) {
      push(routeForRun(data, { testId: page.testId, athleteId: picked[0], partnerId: picked[1] }));
    }
  }

  return (
    <Screen
      title={page.mode === "pair" ? "Two athletes" : page.mode === "queue" ? "Class queue" : "Choose athlete"}
      lede={page.mode === "pair" ? "They start together. Each gets their own time." : page.mode === "queue" ? "They run this test one after another, in the order you tap." : `${getTest(page.testId).name}. Tap an athlete to open consent or the trial.`}
      onBack={pop}
      footer={
        page.mode === "one" ? null : (
          <Button disabled={page.mode === "pair" ? picked.length !== 2 : picked.length === 0} onPress={start}>
            {page.mode === "pair" ? "Start shuttle" : `Start queue (${picked.length})`}
          </Button>
        )
      }
    >
      {data.athletes.map((athlete) => {
        const order = picked.indexOf(athlete.id);
        const allowed = consentAllowsAssessment(activeConsent(data.consents, athlete.id));
        const band = ageBand(athlete.dob);
        return (
          <Row
            key={athlete.id}
            badge={order >= 0 ? String(order + 1) : athlete.name.slice(0, 1)}
            marked={order >= 0}
            title={athlete.name}
            detail={`${band ? bandLabel(band) : "Age needed"} · ${allowed ? "Consent on" : "Consent needed"}`}
            onPress={() => {
              if (page.mode === "one") {
                push(routeForRun(data, { testId: page.testId, athleteId: athlete.id }));
                return;
              }
              toggle(athlete.id);
            }}
          />
        );
      })}
    </Screen>
  );
}
