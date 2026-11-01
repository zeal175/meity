import { routeForRun } from "../app/flow";
import { useApp } from "../app/context";
import { bestTrial, feedbackLines, formatValue, getTest } from "../domain/protocol";
import { Button, Screen } from "../ui/ui";

export function ReviewScreen() {
  const { data, route, replace, reset } = useApp();
  if (route.name !== "review") return null;
  const page = route;
  const test = getTest(page.testId);
  const more = page.queueIds != null && (page.queueIndex ?? 0) + 1 < page.queueIds.length;

  function nextAthlete() {
    if (!page.queueIds) {
      reset({ name: "home" });
      return;
    }
    const queueIndex = (page.queueIndex ?? 0) + 1;
    if (queueIndex >= page.queueIds.length) {
      reset({ name: "home" });
      return;
    }
    replace(
      routeForRun(data, {
        testId: page.testId,
        athleteId: page.queueIds[queueIndex],
        queueIds: page.queueIds,
        queueIndex,
      }),
    );
  }

  return (
    <Screen
      kicker="Result"
      title={test.name}
      lede="The best valid trial is the score. Fouls stay on the record and do not count."
      onBack={() => reset({ name: "home" })}
      footer={
        <>
          {more ? <Button onClick={nextAthlete}>Next athlete</Button> : <Button onClick={() => reset({ name: "home" })}>Done</Button>}
          <Button
            tone="secondary"
            onClick={() => {
              const first = data.assessments.find((row) => row.id === page.assessmentIds[0]);
              if (first) replace({ name: "report", athleteId: first.athleteId });
            }}
          >
            Open report
          </Button>
        </>
      }
    >
      {page.assessmentIds.map((assessmentId) => {
        const assessment = data.assessments.find((row) => row.id === assessmentId);
        const athlete = data.athletes.find((row) => row.id === assessment?.athleteId);
        const attempts = data.attempts
          .filter((row) => row.assessmentId === assessmentId)
          .sort((a, b) => a.trial - b.trial);
        const best = bestTrial(test, attempts);
        return (
          <article key={assessmentId} className="section">
            <h2>{athlete?.name ?? "Athlete"}</h2>
            <p className="score">
              <em>{best?.value == null ? "—" : formatValue(test, best.value)}</em>
              <span>
                {best ? `Best valid trial · ${best.method}` : "No valid trial"}
                {assessment?.variant ? ` · ${assessment.variant}` : ""}
              </span>
            </p>
            <div className="trial-list">
              {attempts.map((attempt) => (
                <div key={attempt.id} className="trial">
                  <span>
                    Trial {attempt.trial} · {attempt.method}
                    {attempt.validity === "invalid" ? " · not counted" : ""}
                  </span>
                  <b>{attempt.value == null ? "—" : formatValue(test, attempt.value)}</b>
                </div>
              ))}
            </div>
            {attempts.flatMap((attempt) => feedbackLines(attempt.reasons)).map((line) => (
              <p key={line} className="history">
                {line}
              </p>
            ))}
            <p className="meta">Saved on this device. Not uploaded.</p>
          </article>
        );
      })}
    </Screen>
  );
}
