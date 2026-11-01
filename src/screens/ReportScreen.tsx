import { useApp } from "../app/context";
import { TESTS, bestTrial, formatValue, getTest } from "../domain/protocol";
import { Button, Screen } from "../ui/ui";

export function ReportScreen() {
  const { data, route, pop } = useApp();
  if (route.name !== "report") return null;
  const athlete = data.athletes.find((row) => row.id === route.athleteId);

  if (!athlete) {
    return (
      <Screen title="Report" onBack={pop}>
        <p className="empty">That athlete is not on this device.</p>
      </Screen>
    );
  }

  return (
    <Screen
      kicker={athlete.externalId}
      title={athlete.name}
      lede={`${athlete.organisation} · recorded by ${data.personName || "the station"}`}
      onBack={pop}
      footer={
        <Button tone="secondary" onClick={() => window.print()}>
          Print or save PDF
        </Button>
      }
    >
      {TESTS.map((test) => {
        const sessions = data.assessments
          .filter((row) => row.athleteId === athlete.id && row.testId === test.id)
          .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
        const allAttempts = sessions.flatMap((session) =>
          data.attempts.filter((attempt) => attempt.assessmentId === session.id),
        );
        const best = bestTrial(test, allAttempts);
        return (
          <article key={test.id} className="section">
            <h2>
              {String(test.number).padStart(2, "0")} · {test.name}
            </h2>
            <p className="score">
              <em>{best?.value == null ? "—" : formatValue(test, best.value)}</em>
              <span>{sessions.length === 0 ? "Not assessed" : "Personal best on this device"}</span>
            </p>
            {sessions.map((session) => {
              const attempts = data.attempts
                .filter((attempt) => attempt.assessmentId === session.id)
                .sort((a, b) => a.trial - b.trial);
              const sessionBest = bestTrial(getTest(test.id), attempts);
              const when = new Date(session.capturedAt).toLocaleString(undefined, {
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              });
              return (
                <div key={session.id} className="history">
                  <p>
                    {when}
                    {session.variant ? ` · ${session.variant}` : ""} · {sessionBest?.method ?? "No valid trial"} ·{" "}
                    {sessionBest?.value == null ? "no valid score" : formatValue(test, sessionBest.value)}
                  </p>
                  <p>
                    {attempts
                      .map((attempt) => `T${attempt.trial} ${attempt.value == null ? "foul" : formatValue(test, attempt.value)} ${attempt.method}`)
                      .join(" · ")}
                  </p>
                </div>
              );
            })}
          </article>
        );
      })}
    </Screen>
  );
}
