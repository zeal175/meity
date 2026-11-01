import { routeForRun } from "../app/flow";
import { useApp } from "../app/context";
import { attemptRule, getTest, variantLabel } from "../domain/protocol";
import { Button, Screen } from "../ui/ui";

export function BriefScreen() {
  const { data, route, push, pop } = useApp();
  if (route.name !== "brief") return null;
  const test = getTest(route.testId);
  const self = data.role === "athlete" ? data.athletes.find((athlete) => athlete.id === data.selfAthleteId) : null;
  const variant = self ? variantLabel(test.id, self) : null;

  return (
    <Screen
      kicker={`Test ${String(test.number).padStart(2, "0")}`}
      title={test.name}
      lede={test.objective}
      onBack={pop}
      footer={
        self ? (
          test.twoAthletes ? (
            <Button disabled>Needs two athletes, from the teacher station</Button>
          ) : (
            <Button
              onClick={() =>
                push(
                  routeForRun(data, {
                    testId: test.id,
                    athleteId: self.id,
                  }),
                )
              }
            >
              Start test
            </Button>
          )
        ) : (
          <>
            <Button
              onClick={() =>
                push({ name: "pick", testId: test.id, mode: test.twoAthletes ? "pair" : "one" })
              }
            >
              {test.twoAthletes ? "Choose two athletes" : "Choose athlete"}
            </Button>
            {test.twoAthletes ? null : (
              <Button tone="secondary" onClick={() => push({ name: "pick", testId: test.id, mode: "queue" })}>
                Class queue
              </Button>
            )}
          </>
        )
      }
    >
      {variant ? <p className="banner">{variant}</p> : null}
      <p className="banner">{attemptRule(test)}</p>
      <div className="section">
        <h2>Equipment</h2>
        <ul className="steps">
          {test.equipment.map((item) => (
            <li key={item}>
              <b>+</b>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="section">
        <h2>Procedure</h2>
        <ol className="steps">
          {test.procedure.map((step, index) => (
            <li key={step}>
              <b>{index + 1}</b>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      </div>
      <div className="section">
        <h2>Scoring</h2>
        <p style={{ lineHeight: 1.5 }}>{test.scoring}</p>
      </div>
    </Screen>
  );
}
