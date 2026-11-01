import { useState } from "react";
import { routeForRun } from "../app/flow";
import { useApp } from "../app/context";
import { activeConsent, ageBand, bandLabel, consentAllowsAssessment, getTest } from "../domain/protocol";
import { Button, Screen } from "../ui/ui";

export function PickScreen() {
  const { data, route, pop, push } = useApp();
  const [picked, setPicked] = useState<string[]>([]);
  if (route.name !== "pick") return null;
  const page = route;
  const test = getTest(page.testId);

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
      push(
        routeForRun(data, {
          testId: test.id,
          athleteId: first,
          queueIds: picked,
          queueIndex: 0,
        }),
      );
      return;
    }
    if (page.mode === "pair") {
      if (picked.length !== 2) return;
      push(routeForRun(data, { testId: test.id, athleteId: picked[0], partnerId: picked[1] }));
      return;
    }
  }

  return (
    <Screen
      title={route.mode === "pair" ? "Two athletes" : route.mode === "queue" ? "Class queue" : "Choose athlete"}
      lede={
        route.mode === "pair"
          ? "They start together. Each gets their own time."
          : route.mode === "queue"
            ? "They run this test one after another, in the order you tap."
            : `${test.name}. Tap an athlete to open consent or the trial.`
      }
      onBack={pop}
      footer={
        route.mode === "one" ? null : (
          <Button
            disabled={route.mode === "pair" ? picked.length !== 2 : picked.length === 0}
            onClick={start}
          >
            {route.mode === "pair" ? "Start shuttle" : `Start queue (${picked.length})`}
          </Button>
        )
      }
    >
      <div className="list">
        {data.athletes.map((athlete) => {
          const order = picked.indexOf(athlete.id);
          const allowed = consentAllowsAssessment(activeConsent(data.consents, athlete.id));
          const band = ageBand(athlete.dob);
          return (
            <button
              key={athlete.id}
              type="button"
              className="row"
              onClick={() => {
                if (page.mode === "one") {
                  push(routeForRun(data, { testId: test.id, athleteId: athlete.id }));
                  return;
                }
                toggle(athlete.id);
              }}
            >
              {order >= 0 ? <span className="order">{order + 1}</span> : <span className="num">{athlete.name.slice(0, 1)}</span>}
              <span className="copy">
                <strong>{athlete.name}</strong>
                <p>
                  {band ? bandLabel(band) : "Age needed"} · {allowed ? "Consent on" : "Consent needed"}
                </p>
              </span>
            </button>
          );
        })}
      </div>
      {data.athletes.length === 0 ? <p className="empty">Add athletes before starting a test.</p> : null}
    </Screen>
  );
}
